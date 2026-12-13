import { createHash } from 'node:crypto';
import type { RegistryLockEntry, RegistryLockfile } from '../runtime/lib/types.mts';
import { contributionPolicy, type ContributionPolicy } from '../runtime/lib/contributions.mts';
import { verifyPayloadSignature, type ManifestSignature, type PublicJwk, type PublicJwks } from '../runtime/lib/signing.mts';

export const official = 'https://harness-spi.helms.ai';
export type Json = string | number | boolean | null | Json[] | Fields;
export interface Fields { [key: string]: Json }
export interface Artifact { readonly data: Fields; readonly raw: string; readonly digest: string }
export interface RegistryOptions {
  readonly requireSignature?: boolean;
  readonly pinnedKeyId?: string;
}
export interface SearchFilters {
  readonly trust?: string;
  readonly cardinality?: string;
  readonly status?: string;
}
export interface Snapshot {
  readonly contract: Artifact;
  readonly tck: Artifact | null;
  readonly entry: RegistryLockEntry;
  readonly trust: string;
  readonly status: string;
  readonly signatureVerified: boolean;
  readonly signingKeyId: string | null;
}
export interface Discovery {
  readonly registry: string;
  readonly manifest: Fields;
  readonly policy: ContributionPolicy | null;
  readonly signed: boolean;
  readonly searchEndpoint: string | null;
}
export function digest(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}
export function fields(input: unknown): Fields {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw Error('Expected a JSON object');
  // This boundary only receives JSON parsed from disk, stdin or the wire.
  return input as Fields;
}
export function string(input: unknown): string {
  if (typeof input !== 'string' || !input.trim()) throw Error('Expected a nonempty string');
  return input;
}
export function channel(input: unknown): string {
  const id = string(input);
  if (!/^(?:(?:@[a-z0-9][a-z0-9-]{0,38}|[a-z0-9-]+(?:\.[a-z0-9-]+)+)\/)?[a-z][a-z0-9-]{1,62}@(?:[1-9]\d*|0\.(?:0|[1-9]\d*))$/.test(id)) {
    throw Error('Expected a Harness SPI contract ID with channel');
  }
  return id;
}
export function revision(input: unknown): string {
  const v = string(input);
  if (v.length > 100 || !/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*)?$/.test(v)) throw Error('Invalid revision');
  return v;
}
export function artifact(raw: string): Artifact {
  return { data: fields(JSON.parse(raw)), raw, digest: digest(raw) };
}
function safeRelativeEndpoint(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.includes('..') || /[\s?#\\]/.test(trimmed)) {
    return null;
  }
  return trimmed;
}
function parsePublicJwks(raw: unknown): PublicJwks | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Fields;
  if (!Array.isArray(obj.keys) || obj.keys.length === 0) return null;
  const keys: PublicJwk[] = [];
  for (const entry of obj.keys) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const jwk = entry as Fields;
    if (jwk.kty === 'OKP' && jwk.crv === 'Ed25519' && typeof jwk.x === 'string' && typeof jwk.kid === 'string') {
      keys.push({ kty: 'OKP', crv: 'Ed25519', x: jwk.x, kid: jwk.kid, use: 'sig', alg: 'EdDSA' });
    }
  }
  return keys.length > 0 ? { keys } : null;
}
function parseManifestSignature(raw: Fields): ManifestSignature {
  const kid = string(raw.kid);
  const alg = raw.alg === 'EdDSA' ? 'EdDSA' : null;
  const signature = string(raw.signature);
  if (!alg) throw Error('Unsupported signature algorithm');
  return {
    spiVersion: '0.2',
    kid,
    alg,
    target: typeof raw.target === 'string' ? raw.target : '/v0.1/integrity.json',
    payloadSha256: typeof raw.payloadSha256 === 'string' ? raw.payloadSha256 : '',
    signature,
    signedAt: typeof raw.signedAt === 'string' ? raw.signedAt : '',
  };
}
function matchesFilter(item: unknown, filters: SearchFilters): boolean {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return false;
  const rec = item as Fields;
  const facets = rec.facets && typeof rec.facets === 'object' && !Array.isArray(rec.facets) ? (rec.facets as Fields) : null;
  if (filters.trust) {
    const val = String(rec.trust ?? facets?.trust ?? '').toLowerCase();
    if (val !== filters.trust.toLowerCase()) return false;
  }
  if (filters.cardinality) {
    const val = String(rec.cardinality ?? facets?.cardinality ?? '').toLowerCase();
    if (val !== filters.cardinality.toLowerCase()) return false;
  }
  if (filters.status) {
    const val = String(rec.status ?? facets?.status ?? '').toLowerCase();
    if (val !== filters.status.toLowerCase()) return false;
  }
  return true;
}
async function read(response: Response): Promise<Artifact> {
  if (!response.ok || !response.body) throw Error('Registry returned HTTP ' + response.status);
  const bytes: Uint8Array[] = [];
  let total = 0;
  for await (const block of response.body) {
    total += block.byteLength;
    if (total > 8_388_608) throw Error('Registry response exceeds 8 MiB');
    bytes.push(block);
  }
  return artifact(new TextDecoder('utf-8', {fatal:true}).decode(Buffer.concat(bytes)));
}
export class Registry {
  readonly url: string;
  private readonly send: typeof fetch;
  private readonly requireSignature: boolean;
  private readonly pinnedKeyId: string | undefined;
  constructor(endpoint: string, send: typeof fetch = fetch, options: RegistryOptions = {}) {
    const url = new URL(endpoint);
    if (url.username || url.password || url.search || url.hash ||
        (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(url.hostname)))) {
      throw Error('Use HTTPS or a loopback development registry without embedded credentials');
    }
    this.url = url.href.replace(/\/+$/, '');
    this.send = send;
    this.requireSignature = options.requireSignature === true;
    this.pinnedKeyId = options.pinnedKeyId?.trim() || undefined;
  }
  private async rawGet(path: string): Promise<Response> {
    return this.send(this.url + path, {
      redirect: 'error',
      credentials: 'omit',
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(15000),
    });
  }
  private async get(path: string): Promise<Artifact> {
    return read(await this.rawGet(path));
  }
  async discover(): Promise<Discovery> {
    const manifest = (await this.get('/.well-known/harness-spi.json')).data;
    string(manifest.spiVersion);
    let policy: ContributionPolicy | null = null;
    if (manifest.contributions !== undefined) {
      try { policy = contributionPolicy(manifest.contributions); } catch { /* unsupported proposal format, reads still work */ }
    }
    const jwks = parsePublicJwks(manifest.jwks);
    const endpoints = manifest.endpoints && typeof manifest.endpoints === 'object' && !Array.isArray(manifest.endpoints)
      ? (manifest.endpoints as Fields)
      : null;
    const searchEndpoint = safeRelativeEndpoint(endpoints?.search);
    return { registry: this.url, manifest, policy, signed: jwks !== null, searchEndpoint };
  }
  async search(query: string, providers = false, filters: SearchFilters = {}): Promise<Fields> {
    const trimmed = query.trim();
    if (!providers) {
      let searchPath: string | null = null;
      try {
        searchPath = (await this.discover()).searchEndpoint;
      } catch {
        searchPath = null;
      }
      if (searchPath) {
        const params = new URLSearchParams({ kind: 'contract', limit: '100' });
        if (trimmed) params.set('q', trimmed);
        if (filters.trust) params.set('trust', filters.trust);
        if (filters.cardinality) params.set('cardinality', filters.cardinality);
        if (filters.status) params.set('status', filters.status);
        const resp = await this.rawGet(searchPath + '?' + params.toString());
        if (resp.ok && resp.body) {
          const payload = (await read(resp)).data;
          const results = payload.results ?? payload.items;
          if (Array.isArray(results)) {
            const filtered = results.filter(item => matchesFilter(item, filters));
            return { registry: this.url, mode: 'server', count: filtered.length, items: filtered.slice(0, 100) };
          }
        } else if (![404, 405, 501].includes(resp.status)) {
          throw Error('Registry search returned HTTP ' + resp.status);
        }
      }
    }
    const data = (await this.get('/v0.1/' + (providers ? 'providers' : 'contracts') + '/index.json')).data;
    const entries = data.items ?? data.providers;
    if (!Array.isArray(entries)) throw Error('Missing catalog entries');
    const terms = trimmed ? trimmed.toLowerCase().split(/\s+/) : [];
    const matches = entries.filter(item => {
      if (!matchesFilter(item, filters)) return false;
      if (!terms.length) return true;
      const source = JSON.stringify(item).toLowerCase();
      return terms.every(term => source.includes(term));
    });
    return { registry: this.url, mode: 'index', count: matches.length, items: matches.slice(0, 100) };
  }
  async versions(id: string): Promise<Fields> {
    const result = (await this.get('/v0.1/contracts/' + channel(id).replace('/', '__') + '/versions.json')).data;
    if (result.contract !== id || !Array.isArray(result.versions)) throw Error('Invalid channel manifest');
    return result;
  }
  private async verifyIntegritySignature(
    manifest: Fields,
    integrityRaw: string,
  ): Promise<{ readonly verified: boolean; readonly kid: string | null }> {
    const jwks = parsePublicJwks(manifest.jwks);
    if (!jwks) {
      if (this.requireSignature || this.pinnedKeyId) {
        throw Error('Registry does not advertise Ed25519 JWKS keys for integrity signature verification');
      }
      return { verified: false, kid: null };
    }
    const integrityMeta =
      manifest.integrity && typeof manifest.integrity === 'object' && !Array.isArray(manifest.integrity)
        ? (manifest.integrity as Fields)
        : null;
    const sigUrl = safeRelativeEndpoint(integrityMeta?.signatureUrl) ?? '/v0.1/integrity.sig.json';
    const sigArtifact = await this.get(sigUrl);
    const sig = parseManifestSignature(sigArtifact.data);
    if (this.pinnedKeyId && sig.kid !== this.pinnedKeyId) {
      throw Error('Signature key ID mismatch (expected ' + this.pinnedKeyId + ', got ' + sig.kid + ')');
    }
    const verified = verifyPayloadSignature(integrityRaw, sig, jwks);
    if (!verified.ok) {
      throw Error('Integrity manifest Ed25519 signature verification failed: ' + (verified.error ?? 'invalid signature'));
    }
    return { verified: true, kid: verified.kid ?? sig.kid };
  }
  async inspect(id: string, version?: string): Promise<Snapshot> {
    const discovery = await this.discover();
    const versions = await this.versions(id);
    const v = revision(version ?? versions.latestStable ?? versions.latest);
    const row = fields(Array.isArray(versions.versions) && versions.versions.find(item => fields(item).version === v));
    const prefix = '/v0.1/contracts/' + id.replace('/', '__') + '/' + v + '/';
    const integrityArtifact = await this.get('/v0.1/integrity.json');
    const sigCheck = await this.verifyIntegritySignature(discovery.manifest, integrityArtifact.raw);
    const integrity = fields(integrityArtifact.data.files);
    const fetchFile = async (name: 'contract' | 'tck'): Promise<Artifact> => {
      const path = prefix + name + '.json';
      const file = await this.get(path);
      if (file.digest !== row[name + 'Sha256'] || file.digest !== integrity[path]) throw Error('SHA-256 mismatch for ' + path);
      if (file.data[name === 'contract' ? 'id' : 'contract'] !== id || file.data.version !== v) throw Error('Artifact identity mismatch');
      return file;
    };
    const contract = await fetchFile('contract');
    const tck = row.tckSha256 || row.tckUrl ? await fetchFile('tck') : null;
    const entry: RegistryLockEntry = { contract: id, resolvedVersion: v, resolvedUri: this.url + prefix + 'contract.json',
      contractSha256: contract.digest, tckUrl: tck ? this.url + prefix + 'tck.json' : null, tckSha256: tck?.digest ?? null };
    return {
      contract,
      tck,
      entry,
      trust: string(row.trust ?? 'unknown'),
      status: string(row.status ?? 'unknown'),
      signatureVerified: sigCheck.verified,
      signingKeyId: sigCheck.kid,
    };
  }
}
export function lock(snapshot: Snapshot): RegistryLockfile {
  return { spiVersion: '0.2', generatedAt: new Date().toISOString(), contracts: { [snapshot.entry.contract]: snapshot.entry } };
}
