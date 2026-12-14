/**
 * eSpeak NG (GPL-3.0-or-later), compiled to WebAssembly, as a phonemiser for the Piper voices that
 * read eSpeak's IPA. The loader and the cut-down data file are vendored in `vendor/` (see
 * `vendor/make-espeak.mjs`); the data file is handed to the loader instead of letting it fetch one.
 */
import type { Espeak } from './runtime.ts';

interface EspeakModule {
  eSpeakNGWorker: new () => { set_voice(voice: string): unknown; text_to_phonemes(text: string, ipa: boolean): unknown };
  getPointer(pointer: unknown): number;
  HEAPU8?: Uint8Array;
  HEAP16: Int16Array;
}

type CreateModule = (options: { getPreloadedPackage: (name: string, size: number) => ArrayBuffer; print?: (s: string) => void; printErr?: (s: string) => void }) => Promise<EspeakModule>;

/** Starts eSpeak NG with its data file's bytes. `create` is the vendored loader's default export. */
export async function startEspeak(create: CreateModule, data: ArrayBuffer): Promise<Espeak> {
  const module = await create({ getPreloadedPackage: () => data, print: () => {}, printErr: () => {} });
  const worker = new module.eSpeakNGWorker();
  let current = '';
  const decoder = new TextDecoder();
  return {
    phonemize(text: string, voice: string): string {
      if (voice !== current) {
        worker.set_voice(voice);
        current = voice;
      }
      const at = module.getPointer(worker.text_to_phonemes(text, true));
      const heap = module.HEAPU8 ?? new Uint8Array(module.HEAP16.buffer);
      let end = at;
      while (heap[end]) end++;
      return decoder.decode(heap.subarray(at, end));
    },
  };
}
