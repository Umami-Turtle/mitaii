/**
 * DATA-04, DATA-03 (W74): the places a learner's data can be synced through. All of them only keep files,
 * so there is one protocol (docs/sync-format.md) and the rules live in this browser, not on a server.
 *
 * Nothing here needs two devices to take turns: a device writes only files that carry its own name and
 * never changes one it has written, so two that write at the same moment cannot undo each other.
 */
import { SyncError } from './format.ts';

export interface RemoteFile {
  /** The path inside the place, `ops/…`. */
  name: string;
  size: number;
}

export interface Remote {
  /** The files directly in a folder of the place; none when it is not there yet. */
  list(dir: string): Promise<RemoteFile[]>;
  /** A file's bytes; undefined when it is not there. */
  get(name: string): Promise<Uint8Array | undefined>;
  /** Writes a whole file. With `create`, only when there is none yet: false when there is. */
  put(name: string, bytes: Uint8Array, options?: { create?: boolean }): Promise<boolean>;
  remove(name: string): Promise<void>;
}

const REQUEST_MS = 60_000;

/** One request, with its failures as the reasons the learner is told. */
async function request(url: string, init: RequestInit, doFetch: typeof fetch): Promise<Response> {
  let response: Response;
  try {
    // `omit`: the learner's own session on that site is never used, only what they typed here.
    response = await doFetch(url, { credentials: 'omit', cache: 'no-store', redirect: 'follow', ...init, signal: AbortSignal.timeout(REQUEST_MS) });
  } catch (error) {
    throw new SyncError('offline', error instanceof Error ? error.message : String(error));
  }
  if (response.status === 401 || response.status === 403) throw new SyncError('auth', `${response.status}`);
  if (response.status === 507 || response.status === 413) throw new SyncError('full', `${response.status}`);
  if (response.status >= 500) throw new SyncError('server', `${response.status}`);
  return response;
}

const encodePath = (name: string) => name.split('/').map(encodeURIComponent).join('/');
/** Names and passwords beyond ASCII, as RFC 7617 has them (UTF-8). */
export const basicAuth = (user: string, password: string) => `Basic ${btoa(String.fromCharCode(...new TextEncoder().encode(`${user}:${password}`)))}`;

// ------------------------------------------------------------------ WebDAV

export interface WebDavOptions {
  /** The folder's address; `mitaii-sync` is made inside it. */
  url: string;
  user?: string;
  password?: string;
  fetch?: typeof fetch;
}

/** A folder on a WebDAV server (Nextcloud, a NAS, many mail and storage providers). */
export function webdav(options: WebDavOptions): Remote {
  const doFetch = options.fetch ?? globalThis.fetch.bind(globalThis);
  const root = `${options.url.replace(/\/+$/, '')}/mitaii-sync`;
  const headers: Record<string, string> = options.user || options.password ? { Authorization: basicAuth(options.user ?? '', options.password ?? '') } : {};
  const at = (name: string) => (name ? `${root}/${encodePath(name)}` : root);
  const send = (method: string, url: string, init: RequestInit = {}) => request(url, { ...init, method, headers: { ...headers, ...(init.headers as Record<string, string> | undefined) } }, doFetch);

  /** Makes a folder and the ones above it, down from the address the learner gave. */
  async function mkdir(dir: string): Promise<void> {
    const parts = dir ? dir.split('/') : [];
    for (let n = 0; n <= parts.length; n++) {
      const response = await send('MKCOL', `${at(parts.slice(0, n).join('/'))}/`);
      // 405 (and 301 from some servers): it is there already.
      if (response.ok || response.status === 405 || response.status === 301) continue;
      if (n === 0 && (response.status === 409 || response.status === 404)) throw new SyncError('missing', 'the folder at this address is not there');
      throw new SyncError('server', `MKCOL ${response.status}`);
    }
  }

  return {
    async list(dir) {
      const response = await send('PROPFIND', `${at(dir)}/`, {
        headers: { Depth: '1', 'Content-Type': 'application/xml; charset=utf-8' },
        body: '<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:getcontentlength/><d:resourcetype/></d:prop></d:propfind>',
      });
      if (response.status === 404 || response.status === 409) return [];
      if (response.status !== 207) throw new SyncError('server', `PROPFIND ${response.status}`);
      return parseMultistatus(await response.text())
        .filter((e) => !e.folder)
        .map((e) => ({ name: `${dir}/${e.name}`, size: e.size }));
    },
    async get(name) {
      const response = await send('GET', at(name));
      if (response.status === 404) return undefined;
      if (!response.ok) throw new SyncError('server', `GET ${response.status}`);
      return new Uint8Array(await response.arrayBuffer());
    },
    async put(name, bytes, { create } = {}) {
      const body = () => send('PUT', at(name), { body: bytes as Uint8Array<ArrayBuffer>, headers: { 'Content-Type': 'application/octet-stream', ...(create && { 'If-None-Match': '*' }) } });
      let response = await body();
      // The folder is not there yet: 409 by the standard, 404 from some servers.
      if (response.status === 409 || response.status === 404) {
        await mkdir(name.split('/').slice(0, -1).join('/'));
        response = await body();
      }
      if (create && response.status === 412) return false;
      if (!response.ok) throw new SyncError('server', `PUT ${response.status}`);
      return true;
    },
    async remove(name) {
      const response = await send('DELETE', at(name));
      if (!response.ok && response.status !== 404) throw new SyncError('server', `DELETE ${response.status}`);
    },
  };
}

/**
 * A WebDAV listing. Read with patterns, not a parser: service workers have no `DOMParser`, and what is
 * needed is little. Any namespace prefix is taken; names come percent-encoded in full or as paths.
 */
export function parseMultistatus(xml: string): { name: string; size: number; folder: boolean }[] {
  const out: { name: string; size: number; folder: boolean }[] = [];
  const text = (s: string) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'").replace(/&amp;/g, '&').trim();
  for (const [, body] of xml.matchAll(/<(?:[\w.-]+:)?response(?:\s[^>]*)?>([\s\S]*?)<\/(?:[\w.-]+:)?response\s*>/gi)) {
    const href = /<(?:[\w.-]+:)?href(?:\s[^>]*)?>([\s\S]*?)<\/(?:[\w.-]+:)?href\s*>/i.exec(body!)?.[1];
    if (!href) continue;
    const path = text(href).replace(/[?#].*$/, '');
    const folder = path.endsWith('/') || /<(?:[\w.-]+:)?collection[\s/>]/i.test(body!);
    let name = path.replace(/\/+$/, '').split('/').pop() ?? '';
    try {
      name = decodeURIComponent(name);
    } catch {
      // A server that does not encode names: taken as it is.
    }
    const size = Number(/<(?:[\w.-]+:)?getcontentlength(?:\s[^>]*)?>\s*(\d+)/i.exec(body!)?.[1] ?? 0);
    if (name) out.push({ name, size, folder });
  }
  return out;
}

// ------------------------------------------------------------------ mitaii's own server

export interface ServerOptions {
  url: string;
  token: string;
  fetch?: typeof fetch;
}

/** The small server in `crates/mitaii-sync`. */
export function syncServer(options: ServerOptions): Remote {
  const doFetch = options.fetch ?? globalThis.fetch.bind(globalThis);
  const root = `${options.url.replace(/\/+$/, '')}/v1`;
  const send = (method: string, path: string, init: RequestInit = {}) => request(`${root}/${path}`, { ...init, method, headers: { Authorization: `Bearer ${options.token}`, ...(init.headers as Record<string, string> | undefined) } }, doFetch);
  return {
    async list(dir) {
      const response = await send('GET', `list/${encodePath(dir)}`);
      if (response.status === 404) throw new SyncError('missing', 'there is no mitaii-sync server at this address');
      if (!response.ok) throw new SyncError('server', `${response.status}`);
      const files = (await response.json().catch(() => undefined)) as { files?: { name?: unknown; size?: unknown }[] } | undefined;
      if (!Array.isArray(files?.files)) throw new SyncError('missing', 'there is no mitaii-sync server at this address');
      return files.files.flatMap((f) => (typeof f.name === 'string' ? [{ name: f.name, size: Number(f.size) || 0 }] : []));
    },
    async get(name) {
      const response = await send('GET', `file/${encodePath(name)}`);
      if (response.status === 404) return undefined;
      if (!response.ok) throw new SyncError('server', `${response.status}`);
      return new Uint8Array(await response.arrayBuffer());
    },
    async put(name, bytes, { create } = {}) {
      const response = await send('PUT', `file/${encodePath(name)}`, { body: bytes as Uint8Array<ArrayBuffer>, headers: { 'Content-Type': 'application/octet-stream', ...(create && { 'If-None-Match': '*' }) } });
      if (create && response.status === 412) return false;
      if (!response.ok) throw new SyncError('server', `${response.status}`);
      return true;
    },
    async remove(name) {
      const response = await send('DELETE', `file/${encodePath(name)}`);
      if (!response.ok && response.status !== 404) throw new SyncError('server', `${response.status}`);
    },
  };
}

// ------------------------------------------------------------------ a folder on this computer

/**
 * A folder the learner picked (Chromium's File System Access API): one that a cloud drive or Syncthing
 * carries to the other computers. A file is written to one side and put in place when it is complete
 * (**Documented**: `FileSystemWritableFileStream` writes to a temporary file until `close()`).
 */
export function folder(root: FileSystemDirectoryHandle): Remote {
  const guard = async <T>(work: () => Promise<T>): Promise<T> => {
    try {
      return await work();
    } catch (error) {
      const name = (error as DOMException | undefined)?.name;
      if (name === 'NotAllowedError' || name === 'SecurityError') throw new SyncError('permission', 'the browser no longer has access to the folder');
      if (name === 'QuotaExceededError') throw new SyncError('full');
      if (error instanceof SyncError) throw error;
      if (name === 'NotFoundError') throw new SyncError('missing', 'the folder is not there');
      throw new SyncError('server', error instanceof Error ? error.message : String(error));
    }
  };
  const none = (error: unknown) => (error as DOMException | undefined)?.name === 'NotFoundError';
  /** The folder of a path, made when `create`; undefined when it is not there. */
  async function dirOf(path: string[], create: boolean): Promise<FileSystemDirectoryHandle | undefined> {
    let dir = root;
    for (const part of ['mitaii-sync', ...path]) {
      try {
        dir = await dir.getDirectoryHandle(part, { create });
      } catch (error) {
        if (!create && none(error)) return undefined;
        throw error;
      }
    }
    return dir;
  }
  const split = (name: string) => ({ path: name.split('/').slice(0, -1), file: name.split('/').pop()! });
  return {
    list: (name) =>
      guard(async () => {
        const dir = await dirOf(name.split('/'), false);
        const out: RemoteFile[] = [];
        if (!dir) return out;
        for await (const entry of (dir as unknown as { values(): AsyncIterable<FileSystemHandle> }).values()) {
          if (entry.kind !== 'file') continue;
          // A file that goes while the folder is read is simply not in the list.
          const file = await (entry as FileSystemFileHandle).getFile().catch(() => undefined);
          if (file) out.push({ name: `${name}/${entry.name}`, size: file.size });
        }
        return out;
      }),
    get: (name) =>
      guard(async () => {
        const { path, file } = split(name);
        const dir = await dirOf(path, false);
        if (!dir) return undefined;
        try {
          return new Uint8Array(await (await (await dir.getFileHandle(file)).getFile()).arrayBuffer());
        } catch (error) {
          if (none(error)) return undefined;
          throw error;
        }
      }),
    put: (name, bytes, { create } = {}) =>
      guard(async () => {
        const { path, file } = split(name);
        const dir = (await dirOf(path, true))!;
        if (create) {
          const there = await dir.getFileHandle(file).then((h) => h.getFile(), (error) => (none(error) ? undefined : Promise.reject(error)));
          if (there?.size) return false;
        }
        const writable = await (await dir.getFileHandle(file, { create: true })).createWritable();
        await writable.write(bytes as Uint8Array<ArrayBuffer>);
        await writable.close();
        return true;
      }),
    remove: (name) =>
      guard(async () => {
        const { path, file } = split(name);
        const dir = await dirOf(path, false);
        await dir?.removeEntry(file).catch((error) => (none(error) ? undefined : Promise.reject(error)));
      }),
  };
}
