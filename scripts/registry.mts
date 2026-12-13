#!/usr/bin/env node
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';
import { fields, official, Registry, type Fields } from '../lib/registry.mts';
import { available, execute, rpc, type Settings } from '../lib/tools.mts';

async function main(): Promise<void> {
  const {positionals,values} = parseArgs({args:process.argv.slice(2),allowPositionals:true,options:{
    registry: { type: 'string' },
    mode: { type: 'string' },
    approve: { type: 'string' },
    repository: { type: 'string' },
    'pinned-kid': { type: 'string' },
    'require-signature': { type: 'boolean' },
    id: { type: 'string' },
    version: { type: 'string' },
    query: { type: 'string' },
    trust: { type: 'string' },
    cardinality: { type: 'string' },
    status: { type: 'string' },
    dir: { type: 'string' },
    before: { type: 'string' },
    lang: { type: 'string' },
    out: { type: 'string' },
    number: { type: 'string' },
  }});
  const {registry,mode,approve,repository,'pinned-kid':pinnedKid,'require-signature':requireSignature,...args} = values;
  const action = positionals[0] ?? 'help';
  if (positionals.length > 1) throw Error('Use one action followed by named flags');
  const settings: Settings = {
    registry:new Registry(String(registry ?? process.env.HARNESS_SPI_REGISTRY_URL ?? official), fetch, {
      requireSignature: requireSignature === true || process.env.HARNESS_SPI_REGISTRY_REQUIRE_SIGNATURE === '1',
      pinnedKeyId: typeof pinnedKid === 'string' ? pinnedKid : process.env.HARNESS_SPI_REGISTRY_PINNED_KID,
    }),
    mode:String(mode ?? process.env.HARNESS_SPI_REGISTRY_MODE ?? 'read'),
    trusted:typeof repository === 'string' ? repository : process.env.HARNESS_SPI_REGISTRY_REPOSITORY,
    approval:typeof approve === 'string' ? approve : process.env.HARNESS_SPI_REGISTRY_APPROVAL,
  };
  const actions = available(settings.mode);
  if (action === 'help') {
    console.log(JSON.stringify({usage:'node scripts/registry.mts <action> [--registry URL] [--mode read|develop|contribute] [--require-signature] [--pinned-kid KID] [--repository URL] [--approve SHA256] [--field value]',actions},null,2));
    return;
  }
  if (action === 'mcp') {
    for await (const line of createInterface({input:process.stdin,crlfDelay:Infinity})) {
      if (!line.trim()) continue;
      let request:Fields;
      try { request = fields(JSON.parse(line)); }
      catch { console.log(JSON.stringify({jsonrpc:'2.0',id:null,error:{code:-32700,message:'Parse error'}})); continue; }
      const reply = await rpc(request,settings);
      if (reply) console.log(JSON.stringify(reply));
    }
    return;
  }
  console.log(JSON.stringify({ok:true,...await execute(action, fields(args), settings)},null,2));
}
main().catch((error:unknown) => {
  console.error(JSON.stringify({ok:false,error:error instanceof Error ? error.message : 'Registry request failed'}));
  process.exitCode=1;
});
