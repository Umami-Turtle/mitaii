/**
 * W65 (MANGA-15): the worker that unpacks CBR, CB7 and CBT files (see `unrar.ts`). Started by
 * `open-rar.ts` for one file and ended with it, which gives its memory back.
 */
import create from 'libarchive.js/src/webworker/wasm-gen/libarchive.js';
import wasmUrl from 'libarchive.js/src/webworker/wasm-gen/libarchive.wasm?url';
import type { RarReply, RarRequest } from './open-rar.ts';
import { RarError, RarFile } from './unrar.ts';

let rar: RarFile | undefined;

self.addEventListener('message', (event: MessageEvent<RarRequest>) => {
  const request = event.data;
  const reply = (message: RarReply, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(message, transfer);
  void (async () => {
    if (request.type === 'open') {
      rar = await RarFile.open(request.file, create, wasmUrl);
      return reply({ id: request.id, entries: rar.entries });
    }
    const bytes = rar!.read(request.order);
    reply({ id: request.id, bytes }, [bytes.buffer]);
  })().catch((error: unknown) => {
    const known = error instanceof RarError;
    // Out of memory shows as a range or runtime error of the decoder.
    const memory = error instanceof RangeError || /memory|Aborted/i.test(String(error));
    reply({ id: request.id, problem: known ? error.reason : memory ? 'tooBig' : 'broken', detail: known ? error.detail : error instanceof Error ? error.message : String(error) });
  });
});
