import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { digest, fields, official, Registry, type Fields } from '../lib/registry.mts';
import { prepare, submit, type Github } from '../lib/proposal.mts';
import { available, execute, rpc } from '../lib/tools.mts';
import { generate, init, validate, verify } from '../lib/workspace.mts';

const id = '@helms-ai/community-example@1';
const target = 'Helms-AI/harness-spi-community';
const policy = {protocolVersion:'1.0', namespace:'@helms-ai/community-', acceptedArtifacts:['contract','tck'],
  methods:[{type:'git-pull-request',repository:'https://github.com/' + target,branch:'main'}]};
const approved = new Registry(official, async () => Response.json({spiVersion:'0.2',contributions:policy}));
const cli = resolve('scripts/registry.mts');
function workspace(t: test.TestContext): void {
  const cwd = process.cwd();
  const root = mkdtempSync(join(tmpdir(),'registry-test-'));
  process.chdir(root);
  t.after(() => { process.chdir(cwd); rmSync(root,{recursive:true,force:true}); });
}

test('read mode is default and RPC cannot elevate permissions, change registries or approve a write', async () => {
  const settings = {registry:approved,mode:'read'};
  assert.deepEqual(['read','develop','contribute'].map(mode=>available(mode).length),[6,11,14]);
  assert.throws(()=>available('admin'));
  await assert.rejects(execute('submit',{dir:'example'},settings), /unavailable/);
  await assert.rejects(execute('submit',{dir:'example',approve:'yes'},{...settings,mode:'contribute'}), /Unexpected/);
  await assert.rejects(execute('discover',{registry:'https://other.example'},settings),/Unexpected/);
  const result = await rpc({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'registry_discover'}},settings);
  assert.equal(fields(result?.result?.structuredContent).registry, official);
  assert.equal(await rpc({jsonrpc:'2.0',method:'notifications/initialized'},settings),null);
  assert.throws(()=>new Registry('http://external.example'));
  assert.throws(()=>new Registry('https://token@external.example'));
});

test('portable MCP launchers negotiate tools and do not require the workspace to be the plugin root', t => {
  const root = process.cwd();
  workspace(t);
  const input = ['initialize','tools/list','ping'].map((method,i)=>JSON.stringify({jsonrpc:'2.0',id:i,method})).join('\n')+'\n';
  for (const name of ['.mcp.json','mcp_config.json']) {
    const cfg = fields(JSON.parse(readFileSync(join(root,name),'utf8')));
    const args = fields(fields(cfg.mcpServers)['harness-spi-registry']).args;
    assert.ok(Array.isArray(args));
    const output = execFileSync(process.execPath,args.map(arg => String(arg).replace("${PLUGIN_ROOT}", root)),{input,encoding:'utf8',env:{...process.env,HARNESS_SPI_REGISTRY_ROOT:root,HARNESS_SPI_REGISTRY_MODE:'read'}});
    const replies = output.trim().split('\n').map(line => fields(fields(JSON.parse(line)).result));
    const server = fields(replies[0]?.serverInfo);
    assert.equal(server.name,'harness-spi-registry');
    assert.equal(server.version,fields(JSON.parse(readFileSync(join(root,'package.json'),'utf8'))).version);
    const tools = replies[1]?.tools;
    assert.ok(Array.isArray(tools) && tools.length===6);
    assert.deepEqual(replies[2],{});
  }
});

test('scaffold, canonical validation, export and symlink and traversal protections', async t => {
  workspace(t);
  init(id,'draft');
  const pair = validate('draft');
  assert.equal(pair.version,'1.0.0');
  assert.throws(()=>init(id,'draft'),/new output/);
  const settings = {mode:'develop',registry:approved};
  await execute('export',{dir:'draft',out:'exported'},settings);
  const path = 'exported/contracts/@helms-ai__community-example@1/1.0.0';
  assert.equal(validate(path).id,id);
  assert.equal(existsSync(path+'/README.md'),false);
  assert.equal((await execute('diff',{before:path,dir:'draft'},settings)).requiredBump,'none');
  assert.throws(()=>validate('../draft'));
  symlinkSync('draft','alias','dir');
  assert.throws(()=>validate('alias'));
  writeFileSync('draft/tck.json',pair.tck.raw.replace('1.0.0','1.0.1'));
  assert.throws(()=>validate('draft'),/matching/);
});

test('custom registry discovery, search, exact integrity, generation, no overwrite, lock drift and transfer protection', async t => {
  workspace(t);
  init(id,'draft');
  const pair = validate('draft');
  const prefix = '/v0.1/contracts/@helms-ai__community-example@1/';
  const contract = prefix+'1.0.0/contract.json';
  const tck = prefix+'1.0.0/tck.json';
  const url = 'http://127.0.0.1:4173/registry';
  const files = new Map([
    ['/.well-known/harness-spi.json',JSON.stringify({spiVersion:'0.2',contributions:{evil:true}})],
    ['/v0.1/contracts/index.json',JSON.stringify({items:[{id}]})],
    [prefix+'versions.json',JSON.stringify({contract:id,latest:'1.0.0',versions:[{version:'1.0.0',trust:'community',status:'stable',
      contractSha256:pair.contract.digest,tckSha256:pair.tck.digest,contractUrl:'https://other.example'}]})],
    ['/v0.1/integrity.json',JSON.stringify({files:{[contract]:pair.contract.digest,[tck]:pair.tck.digest}})],
    [contract,pair.contract.raw],[tck,pair.tck.raw],
  ]);
  const reg = new Registry(url, async (input,opts)=>{
    assert.ok(String(input).startsWith(url+'/'));
    assert.equal(opts?.redirect,'error');
    assert.equal(opts?.credentials,'omit');
    const text = files.get(String(input).slice(url.length));
    assert.ok(text);
    return new Response(text);
  });
  assert.equal((await reg.discover()).policy,null);
  assert.equal((await reg.search('example')).count,1);
  const snap = await reg.inspect(id);
  assert.equal(snap.trust,'community');
  for (const lang of ['ts','go','py']) generate(snap,lang,'client-'+lang);
  assert.deepEqual((await verify(reg,'client-ts')).verified,[id]);
  assert.throws(()=>generate(snap,'ts','client-ts'),/new output/);
  writeFileSync('client-ts/harness-spi.lock.json', JSON.stringify({contracts:{[id]:{...snap.entry,resolvedUri:'https://elsewhere.example'}}}));
  await assert.rejects(verify(reg,'client-ts'), /mismatch/);
  files.set(tck,pair.tck.raw+' ');
  await assert.rejects(reg.inspect(id),/SHA-256/);
  files.set(contract,pair.contract.raw+' ');
  await assert.rejects(reg.inspect(id),/SHA-256/);
});

test('CLI and MCP read the same profile, approval binds exact data, only two blobs go to a verified fork', async t => {
  workspace(t);
  init(id,'draft');
  const plan = await prepare(approved,'draft');
  const preview = await execute('prepare',{dir:'draft'},{mode:'contribute',registry:approved});
  assert.equal(preview.approval,plan.approval);
  const raw = execFileSync(process.execPath,[cli,'validate','--mode','develop','--dir','draft'],{encoding:'utf8'});
  assert.equal(fields(JSON.parse(raw)).contractSha256,plan.pair.contract.digest);
  const posted: string[] = [];
  const sha = digest('fixture').slice(0,40);
  const api: Github = { request(path,body): Fields {
    if (body) posted.push(path);
    if (path === 'user') return {login:'tester'};
    if (path === 'repos/'+target) return {full_name:target,private:false,archived:false};
    if (path.endsWith('/commits/main')) return {sha,commit:{tree:{sha}}};
    if (path.endsWith('recursive=1')) return {truncated:false,tree:[]};
    if (path.endsWith('/forks')) return {full_name:'tester/harness-spi-community'};
    if (path === 'repos/tester/harness-spi-community') return {full_name:'tester/harness-spi-community', fork:true,parent:{full_name:target}};
    if (path.endsWith('/git/trees')) {
      assert.ok(Array.isArray(body?.tree));
      assert.deepEqual(body.tree.map(item=>fields(item).content),[plan.pair.contract.raw,plan.pair.tck.raw]);
    }
    if (path.endsWith('/pulls')) {
      assert.equal(body?.draft,true);
      assert.equal(body?.base,'main');
      return {html_url:'https://github.com/'+target+'/pull/42',number:42};
    }
    return {sha};
  }};
  assert.throws(()=>submit(plan,undefined,undefined,api), /approval/);
  assert.throws(()=>submit({...plan,registry:'https://other.example'},plan.approval,undefined,api), /Unapproved/);
  writeFileSync('draft/contract.json',plan.pair.contract.raw.replace('Community Example','Revised Example'));
  assert.throws(()=>submit({ ...plan,approval:'different' },plan.approval,undefined,api),/approval/);
  const changed = await prepare(approved,'draft');
  assert.throws(()=>submit(changed,plan.approval,undefined,api), /approval/);
  assert.equal(posted.length,0);
  assert.equal(submit(plan,plan.approval,undefined,api).number,42);
  assert.deepEqual(posted,['repos/'+target+'/forks',...['trees','commits','refs'].map(x=>'repos/tester/harness-spi-community/git/'+x),'repos/'+target+'/pulls']);
});
