/**
 * How synced files look (documented for others in docs/sync-format.md): names, the container every file
 * is in, its checksum or encryption, and the hashes parts are compared by.
 *
 * Every file but `mitaii-sync.json` is `MTS1`, one byte of flags (1: the content is gzipped, 2: encrypted),
 * then either a SHA-256 and the content, or a random 12-byte IV and AES-256-GCM's output. The hash covers the
 * file's name, the flags and the content; with encryption, name and flags are the associated data. So a file cut short by a lost connection, or one put in another's place, is
 * noticed and never read as data.
 */
import type { Batch } from './merge.ts';

export const VAULT_FILE = 'mitaii-sync.json';
export const FORMAT = 'mitaii-sync';
export const FORMAT_VERSION = 1;

/** Why sync stopped, for a sentence the learner understands (`sync.error.<kind>`). */
export type SyncErrorKind =
  | 'offline' // the place cannot be reached
  | 'auth' // it refuses the name and password
  | 'permission' // the browser has no access to it (any more)
  | 'missing' // the folder or address is not there
  | 'full' // no space left there
  | 'app' // W84: the app on this computer is not there, or not switched on
  | 'server' // it answers with something else
  | 'passphrase' // wrong, or needed and not given
  | 'newer' // written by a newer mitaii
  | 'other' // it holds another set of data than the one this browser joined
  | 'damaged'; // a file there cannot be read

export class SyncError extends Error {
  constructor(
    readonly kind: SyncErrorKind,
    message: string = kind,
  ) {
    super(message);
    this.name = 'SyncError';
  }
}

// ------------------------------------------------------------------ hashes

/** JSON with every object's keys in order, so the same value always gives the same text. */
export function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map((v) => canonical(v === undefined ? null : v)).join(',')}]`;
  const o = value as Record<string, unknown>;
  return `{${Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`)
    .join(',')}}`;
}

/** cyrb53 (public domain): 53 bits, quick and even enough to tell versions of an item apart. */
function cyrb53(text: string, seed: number): number {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

export const hashText = (text: string): string => cyrb53(text, 0).toString(36) + cyrb53(text, 0x9e3779b9).toString(36).padStart(11, '0');
/** The hash a part's value is known by. */
export const hashOf = (value: unknown): string => hashText(canonical(value));

export const hex = (bytes: Uint8Array): string => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
const digest = async (bytes: Uint8Array) => new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>));

/** A device's name in files: eight letters and digits, new for each time a browser joins. */
export function newDeviceId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => 'abcdefghijkmnpqrstuvwxyz23456789'[b & 31]).join('');
}

// ------------------------------------------------------------------ names

const pad = (n: number) => String(n).padStart(8, '0');
export const opsName = (device: string, from: number, to: number) => `ops/${device}-${pad(from)}-${pad(to)}.mts`;
export const deviceName = (device: string) => `devices/${device}.mts`;

export interface OpsFile {
  name: string;
  device: string;
  from: number;
  to: number;
  size: number;
}

/** An ops file by its name; undefined for anything else in the folder (a cloud drive's "conflicted copy"). */
export function parseOps(name: string, size = 0): OpsFile | undefined {
  const m = /^(?:ops\/)?([a-z0-9]{8})-(\d{8})-(\d{8})\.mts$/.exec(name);
  if (!m) return undefined;
  const [from, to] = [Number(m[2]), Number(m[3])];
  return from >= 1 && to >= from ? { name: `ops/${m[0]!.replace(/^ops\//, '')}`, device: m[1]!, from, to, size } : undefined;
}

/**
 * Which of a device's files to read next after `read`: files in order, a merged one instead of its parts.
 * Stops at a gap (a cloud drive may bring file 7 before file 6).
 */
export function filesToRead(files: readonly OpsFile[], read: number): OpsFile[] {
  const out: OpsFile[] = [];
  let at = read;
  for (;;) {
    const next = files.filter((f) => f.from <= at + 1 && f.to > at).sort((a, b) => b.to - a.to)[0];
    if (!next) return out;
    out.push(next);
    at = next.to;
  }
}

// ------------------------------------------------------------------ keys

/** The keys of an encrypted place: one for contents, one for the names of media files. */
export interface VaultKeys {
  data: CryptoKey;
  names: CryptoKey;
}

export interface VaultInfo {
  format: typeof FORMAT;
  version: number;
  /** A random id: a browser that joined one place never mixes it with another. */
  id: string;
  created: number;
  encryption?: { kdf: 'PBKDF2-SHA-256'; iterations: number; salt: string; /** IV and AES-256-GCM of the 64 key bytes. */ key: string };
}

/** OWASP's recommendation for PBKDF2 with SHA-256 (**Documented**: Password Storage Cheat Sheet, 600,000). */
export const KDF_ITERATIONS = 600_000;
export const MIN_PASSPHRASE = 8;

const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const unb64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
const utf8 = new TextEncoder();

async function passphraseKey(passphrase: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', utf8.encode(passphrase.normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: salt as Uint8Array<ArrayBuffer>, iterations }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

async function importKeys(raw: Uint8Array): Promise<VaultKeys> {
  const [data, names] = await Promise.all([
    crypto.subtle.importKey('raw', raw.slice(0, 32), 'AES-GCM', false, ['encrypt', 'decrypt']),
    crypto.subtle.importKey('raw', raw.slice(32, 64), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']),
  ]);
  return { data, names };
}

/** A new place's description, encrypted when a passphrase is given. */
export async function newVault(passphrase: string | undefined, now = Date.now(), iterations = KDF_ITERATIONS): Promise<{ info: VaultInfo; keys?: VaultKeys }> {
  const info: VaultInfo = { format: FORMAT, version: FORMAT_VERSION, id: hex(crypto.getRandomValues(new Uint8Array(12))), created: now };
  if (!passphrase) return { info };
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const raw = crypto.getRandomValues(new Uint8Array(64));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: utf8.encode(info.id) }, await passphraseKey(passphrase, salt, iterations), raw));
  info.encryption = { kdf: 'PBKDF2-SHA-256', iterations, salt: b64(salt), key: b64(new Uint8Array([...iv, ...sealed])) };
  return { info, keys: await importKeys(raw) };
}

export function parseVault(bytes: Uint8Array): VaultInfo {
  let info: Partial<VaultInfo>;
  try {
    info = JSON.parse(new TextDecoder().decode(bytes)) as Partial<VaultInfo>;
  } catch {
    throw new SyncError('damaged', `${VAULT_FILE} cannot be read`);
  }
  if (info?.format !== FORMAT || typeof info.id !== 'string' || typeof info.version !== 'number') throw new SyncError('damaged', `${VAULT_FILE} is not mitaii's`);
  if (info.version > FORMAT_VERSION) throw new SyncError('newer');
  return info as VaultInfo;
}

/** The keys of a place from its passphrase; throws `passphrase` when it is wrong or missing. */
export async function openVault(info: VaultInfo, passphrase: string | undefined): Promise<VaultKeys | undefined> {
  const e = info.encryption;
  if (!e) return undefined;
  if (!passphrase) throw new SyncError('passphrase', 'a passphrase is needed');
  if (e.kdf !== 'PBKDF2-SHA-256' || !(e.iterations >= 1) || e.iterations > 10_000_000) throw new SyncError('newer');
  const sealed = unb64(e.key);
  try {
    const raw = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: sealed.slice(0, 12), additionalData: utf8.encode(info.id) }, await passphraseKey(passphrase, unb64(e.salt), e.iterations), sealed.slice(12));
    return importKeys(new Uint8Array(raw));
  } catch {
    throw new SyncError('passphrase', 'the passphrase is wrong');
  }
}

// ------------------------------------------------------------------ the container

const MAGIC = [0x4d, 0x54, 0x53, 0x31]; // MTS1
const GZIP = 1;
const ENCRYPTED = 2;

async function pipe(bytes: Uint8Array, through: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const stream = new Blob([bytes as Uint8Array<ArrayBuffer>]).stream().pipeThrough(through as unknown as ReadableWritablePair<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

const concat = (...parts: (Uint8Array | number[])[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

/** What a file's content is bound to: its name and its flags. */
const bound = (name: string, flags: number) => utf8.encode(`${name}\u0000${flags}`);

/** A file's bytes for a place. */
export async function seal(name: string, content: Uint8Array, keys: VaultKeys | undefined, gzip = true): Promise<Uint8Array> {
  const body = gzip ? await pipe(content, new CompressionStream('gzip')) : content;
  const flags = (gzip ? GZIP : 0) | (keys ? ENCRYPTED : 0);
  if (!keys) return concat(MAGIC, [flags], await digest(concat(bound(name, flags), body)), body);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: bound(name, flags) }, keys.data, body as Uint8Array<ArrayBuffer>));
  return concat(MAGIC, [flags], iv, sealed);
}

/** What `seal` was given; throws `damaged` for a file that is cut short, changed or not mitaii's. */
export async function unseal(name: string, bytes: Uint8Array, keys: VaultKeys | undefined): Promise<Uint8Array> {
  const flags = bytes[4] ?? 0;
  if (bytes.length < 5 || MAGIC.some((b, i) => bytes[i] !== b)) throw new SyncError('damaged', `${name} is not a sync file`);
  let body: Uint8Array;
  if (flags & ENCRYPTED) {
    if (!keys) throw new SyncError('passphrase', 'a passphrase is needed');
    try {
      body = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(5, 17), additionalData: bound(name, flags) }, keys.data, bytes.slice(17)));
    } catch {
      throw new SyncError('damaged', `${name} is damaged`);
    }
  } else {
    // In an encrypted place nothing is read that is not encrypted: anyone could have put it there.
    if (keys) throw new SyncError('damaged', `${name} is not encrypted`);
    body = bytes.slice(37);
    if (hex(await digest(concat(bound(name, flags), body))) !== hex(bytes.slice(5, 37))) throw new SyncError('damaged', `${name} is damaged`);
  }
  return flags & GZIP ? pipe(body, new DecompressionStream('gzip')) : body;
}

export const sealJson = (name: string, value: unknown, keys: VaultKeys | undefined) => seal(name, utf8.encode(JSON.stringify(value)), keys);

export async function unsealJson<T>(name: string, bytes: Uint8Array, keys: VaultKeys | undefined): Promise<T> {
  const text = new TextDecoder().decode(await unseal(name, bytes, keys));
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new SyncError('damaged', `${name} is damaged`);
  }
}

/** A batch read from a file, with anything that is not one left out. */
export function asBatch(value: unknown): Batch {
  const b = value as Partial<Batch> | null;
  const items = (Array.isArray(b?.items) ? b.items : []).filter((i) => i && typeof i.c === 'string' && typeof i.i === 'string' && i.p && typeof i.p === 'object');
  return { items, seen: b?.seen && typeof b.seen === 'object' ? b.seen : {} };
}

/** Where a media file is kept: by its content's hash, or in an encrypted place by a keyed hash of it. */
export async function mediaName(sha: string, keys: VaultKeys | undefined): Promise<string> {
  const name = keys ? hex(new Uint8Array(await crypto.subtle.sign('HMAC', keys.names, utf8.encode(sha)))) : sha;
  return `media/${name.slice(0, 2)}/${name}`;
}
