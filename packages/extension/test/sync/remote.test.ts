/** DATA-04 (W74): WebDAV answers as different servers give them, and a folder of the File System Access API (remote.ts). */
import { describe, expect, it } from 'vitest';
import { folder, parseMultistatus, syncServer, webdav } from '../../lib/sync/remote.ts';

type Call = { method: string; url: string; headers: Record<string, string> };
function server(answer: (call: Call) => Response) {
  const calls: Call[] = [];
  const fetch = (async (url: string, init: RequestInit) => {
    const call = { method: init.method!, url: String(url), headers: init.headers as Record<string, string> };
    calls.push(call);
    return answer(call);
  }) as typeof globalThis.fetch;
  return { calls, fetch };
}

describe('WebDAV listings', () => {
  it('of Nextcloud, Apache and IIS', () => {
    const nextcloud = `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns"><d:response><d:href>/remote.php/dav/files/me/mitaii-sync/ops/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response><d:response><d:href>/remote.php/dav/files/me/mitaii-sync/ops/a%20b.mts</d:href><d:propstat><d:prop><d:getcontentlength>12</d:getcontentlength><d:resourcetype/></d:prop></d:propstat></d:response></d:multistatus>`;
    expect(parseMultistatus(nextcloud)).toEqual([{ name: 'ops', size: 0, folder: true }, { name: 'a b.mts', size: 12, folder: false }]);
    const apache = `<D:multistatus xmlns:D="DAV:"><D:response xmlns:lp1="DAV:"><D:href>http://nas.test/dav/ops</D:href><D:propstat><D:prop><lp1:resourcetype><D:collection/></lp1:resourcetype></D:prop></D:propstat></D:response><D:response xmlns:lp1="DAV:"><D:href>http://nas.test/dav/ops/x&amp;y.mts</D:href><D:propstat><D:prop><lp1:resourcetype/><lp1:getcontentlength>7</lp1:getcontentlength></D:prop></D:propstat></D:response></D:multistatus>`;
    expect(parseMultistatus(apache)).toEqual([{ name: 'ops', size: 0, folder: true }, { name: 'x&y.mts', size: 7, folder: false }]);
    const plain = '<multistatus xmlns="DAV:"><response><href>/a.mts</href><propstat><prop><getcontentlength>3</getcontentlength></prop></propstat></response></multistatus>';
    expect(parseMultistatus(plain)).toEqual([{ name: 'a.mts', size: 3, folder: false }]);
  });
});

describe('WebDAV', () => {
  it('makes its folders when they are not there, and says who it is only to that server', async () => {
    const made = new Set<string>();
    const s = server(({ method, url }) => {
      if (method === 'MKCOL') return new Response(null, { status: made.has(url) ? 405 : (made.add(url), 201) });
      if (method === 'PUT') return new Response(null, { status: made.has('https://dav.test/x/mitaii-sync/ops/') ? 201 : 409 });
      return new Response(null, { status: 404 });
    });
    const dav = webdav({ url: 'https://dav.test/x/', user: 'jürgen', password: 'geheim', fetch: s.fetch });
    expect(await dav.put('ops/a.mts', new Uint8Array([1]), { create: true })).toBe(true);
    expect([...made]).toEqual(['https://dav.test/x/mitaii-sync/', 'https://dav.test/x/mitaii-sync/ops/']);
    expect(s.calls[0]!.headers).toMatchObject({ 'If-None-Match': '*', Authorization: `Basic ${Buffer.from('jürgen:geheim').toString('base64')}` });
    expect(await dav.list('devices')).toEqual([]);
    expect(await dav.get('mitaii-sync.json')).toBeUndefined();
    await dav.remove('ops/gone.mts');
  });
  it('tells the reasons apart', async () => {
    const kind = async (status: number, work: 'list' | 'put' = 'list') => {
      const dav = webdav({ url: 'https://dav.test', fetch: server(() => new Response(null, { status })).fetch });
      return (work === 'list' ? dav.list('ops') : dav.put('a', new Uint8Array())).then(() => 'fine', (e: { kind: string }) => e.kind);
    };
    expect(await kind(401)).toBe('auth');
    expect(await kind(403)).toBe('auth');
    expect(await kind(507, 'put')).toBe('full');
    expect(await kind(503)).toBe('server');
    expect(await kind(200)).toBe('server');
    expect(await kind(409, 'put')).toBe('missing');
    const offline = webdav({ url: 'https://dav.test', fetch: (async () => Promise.reject(new TypeError('NetworkError'))) as never });
    await expect(offline.list('ops')).rejects.toMatchObject({ kind: 'offline' });
    const exists = webdav({ url: 'https://dav.test', fetch: server(() => new Response(null, { status: 412 })).fetch });
    expect(await exists.put('a', new Uint8Array(), { create: true })).toBe(false);
  });
});

it('a page that is not mitaii’s server is not taken for one', async () => {
  const s = syncServer({ url: 'http://127.0.0.1:1', token: 't', fetch: server(() => new Response('<html>')).fetch });
  await expect(s.list('ops')).rejects.toMatchObject({ kind: 'missing' });
});

/** The parts of the File System Access API that are used, in memory. */
class Dir {
  readonly kind = 'directory';
  entries = new Map<string, Dir | FakeFile>();
  constructor(readonly name = '') {}
  private entry<T extends Dir | FakeFile>(name: string, create: boolean | undefined, make: () => T): T {
    const there = this.entries.get(name);
    if (there) return there as T;
    if (!create) throw new DOMException('not there', 'NotFoundError');
    const made = make();
    this.entries.set(name, made);
    return made;
  }
  getDirectoryHandle = async (name: string, o?: { create?: boolean }) => this.entry(name, o?.create, () => new Dir(name));
  getFileHandle = async (name: string, o?: { create?: boolean }) => this.entry(name, o?.create, () => new FakeFile(name));
  removeEntry = async (name: string) => {
    if (!this.entries.delete(name)) throw new DOMException('not there', 'NotFoundError');
  };
  async *values() {
    yield* this.entries.values();
  }
}
class FakeFile {
  readonly kind = 'file';
  bytes = new Uint8Array();
  constructor(readonly name: string) {}
  getFile = async () => new File([this.bytes], this.name);
  createWritable = async () => {
    let next = new Uint8Array();
    return { write: async (b: Uint8Array) => void (next = b.slice() as Uint8Array<ArrayBuffer>), close: async () => void (this.bytes = next as Uint8Array<ArrayBuffer>) };
  };
}

it('a folder: writes, lists, never over a file that is there, and says when access is gone', async () => {
  const root = new Dir();
  const f = folder(root as unknown as FileSystemDirectoryHandle);
  expect(await f.list('ops')).toEqual([]);
  expect(await f.get('mitaii-sync.json')).toBeUndefined();
  expect(await f.put('ops/a.mts', new Uint8Array([1, 2]), { create: true })).toBe(true);
  expect(await f.put('ops/a.mts', new Uint8Array([3]), { create: true })).toBe(false);
  expect(await f.get('ops/a.mts')).toEqual(new Uint8Array([1, 2]));
  expect(await f.list('ops')).toEqual([{ name: 'ops/a.mts', size: 2 }]);
  expect([...root.entries.keys()]).toEqual(['mitaii-sync']);
  await f.remove('ops/a.mts');
  await f.remove('ops/a.mts');
  expect(await f.list('ops')).toEqual([]);
  root.getDirectoryHandle = async () => {
    throw new DOMException('no', 'NotAllowedError');
  };
  await expect(f.list('ops')).rejects.toMatchObject({ kind: 'permission' });
});
