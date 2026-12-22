/**
 * `fetch` for addresses outside the app. An extension may read sites it has permission for whatever
 * their CORS headers say; a page in a window may not. So requests to other sites are made by the
 * native side (src-tauri/src/net.rs), which has no such rule but one of its own about private
 * addresses. mitaii's own files, `blob:` and `data:` stay with the browser engine.
 *
 * The answer is a real `Response` whose body arrives piece by piece, so downloads show progress.
 */
import { Channel, invoke } from '@tauri-apps/api/core';

export interface NetRequest {
  id: string;
  url: string;
  method: string;
  headers: [string, string][];
  redirect: RequestRedirect;
}
export interface NetHead {
  status: number;
  statusText: string;
  headers: [string, string][];
  /** The address the answer came from, after redirects. */
  url: string;
  redirected: boolean;
}

/** What the native side sends: the head, pieces of the body, then the end or what went wrong. */
export type NetPart = { head: NetHead } | { end: true } | { error: string } | ArrayBuffer;

export interface Net {
  /** Starts a request; resolves when it is on its way. Parts arrive in order. */
  start(request: NetRequest, body: Uint8Array | undefined, onPart: (part: NetPart) => void): Promise<void>;
  stop(id: string): void;
}

export const nativeNet: Net = {
  async start(request, body, onPart) {
    const channel = new Channel<NetPart>();
    channel.onmessage = onPart;
    // The body travels as bytes, so the request itself goes in a header, which is ASCII only.
    await invoke('net_fetch', body ?? new Uint8Array(), { headers: { 'mitaii-request': encodeURIComponent(JSON.stringify({ ...request, channel: channel.toJSON() })) } });
  },
  stop: (id) => void invoke('net_stop', { id }).catch(() => {}),
};

const NO_BODY = new Set([101, 103, 204, 205, 304]);

/** Whether an address is another site's. */
export const isRemote = (url: string, base: string) => /^https?:/i.test(url) && url !== base && !url.startsWith(`${base}/`);

/** The headers as the caller wrote them: `Request` drops names a page may not set, such as `User-Agent`. */
function headersOf(init: RequestInit | undefined, request: Request): [string, string][] {
  const all = new Map<string, string>(request.headers);
  const given = init?.headers;
  const pairs = !given ? [] : given instanceof Headers ? [...given] : Array.isArray(given) ? given : Object.entries(given);
  for (const [name, value] of pairs) all.set(name!.toLowerCase(), String(value));
  return [...all];
}

export function remoteFetch(net: Net, plain: typeof fetch, base: string): typeof fetch {
  return async (input, init) => {
    const address = input instanceof Request ? input.url : new URL(String(input), `${base}/`).href;
    if (!isRemote(address, base)) return plain(input, init);

    const request = new Request(input instanceof Request ? input : address, init);
    const signal = init?.signal ?? request.signal;
    signal.throwIfAborted();
    const body = request.method === 'GET' || request.method === 'HEAD' ? undefined : new Uint8Array(await request.arrayBuffer());
    signal.throwIfAborted();
    const id = crypto.randomUUID();

    return new Promise<Response>((resolve, reject) => {
      let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
      let over = false;
      const end = () => {
        over = true;
        signal.removeEventListener('abort', onAbort);
      };
      const fail = (error: unknown) => {
        if (over) return;
        end();
        reject(error);
        controller?.error(error);
      };
      function onAbort(): void {
        if (over) return;
        net.stop(id);
        fail(signal.reason);
      }
      signal.addEventListener('abort', onAbort);

      const onPart = (part: NetPart) => {
        if (over) return;
        if (part instanceof ArrayBuffer) return controller?.enqueue(new Uint8Array(part));
        // As a browser says it: no more than that the request failed.
        if ('error' in part) return fail(new TypeError(`Failed to fetch (${part.error})`));
        if ('end' in part) {
          end();
          controller?.close();
          return;
        }
        const { status, statusText, headers, url, redirected } = part.head;
        const stream = new ReadableStream<Uint8Array>({
          start: (c) => void (controller = c),
          cancel: () => {
            end();
            net.stop(id);
          },
        });
        const response = new Response(NO_BODY.has(status) || request.method === 'HEAD' ? null : stream, { status, statusText, headers });
        Object.defineProperties(response, { url: { value: url }, redirected: { value: redirected } });
        resolve(response);
      };
      net.start({ id, url: address, method: request.method, headers: headersOf(init, request), redirect: init?.redirect ?? request.redirect }, body, onPart).catch((error) => fail(new TypeError(`Failed to fetch (${String(error)})`)));
    });
  };
}
