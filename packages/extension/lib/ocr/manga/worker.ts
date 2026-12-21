/**
 * The manga page's worker that reads pages (MANGA-02): ONNX Runtime Web and the PaddleOCR models run
 * here, never on the page's main thread. Started by `index.ts` on the first read and closed after a
 * minute without one. Imports are static only: Vite builds workers as one classic script.
 *
 * Threads: several when the page is cross-origin isolated (SharedArrayBuffer), else one. WebGPU is not
 * used: the hidden test browsers have no GPU to measure it on, and the small models read a page in a
 * few seconds on one thread (docs/manga-ocr.md).
 */
import * as ortWasm from 'onnxruntime-web/wasm';
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import { parseCharacterDict, type OrtLike } from '../paddle.ts';
import { readOcrFile } from '../store.ts';
import type { RgbaImage } from '../types.ts';
import { MangaNotInstalledError, MangaWorkerHost, type MangaWorkerRequest } from './protocol.ts';
import { MangaOcrRecogniser, parseVocab, type MocrOrt } from './mocr.ts';
import { MangaPageReader } from './reader.ts';

function ort(): OrtLike {
  const env = ortWasm.env;
  env.wasm.numThreads = self.crossOriginIsolated ? Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1)) : 1;
  env.wasm.proxy = false;
  env.wasm.wasmPaths = { wasm: wasmUrl };
  env.logLevel = 'error';
  return ortWasm as unknown as OrtLike;
}

async function load(modelId: string, mocrId?: string) {
  const [det, rec, config] = await Promise.all([readOcrFile(modelId, 'det'), readOcrFile(modelId, 'rec'), readOcrFile(modelId, 'recConfig')]);
  if (!det || !rec || !config) throw new MangaNotInstalledError(`${modelId} is not downloaded`);
  const reader = await MangaPageReader.load(ort(), { det, rec, dict: parseCharacterDict(new TextDecoder().decode(config)) });
  // W59 (MANGA-18): manga-ocr reads Japanese blocks when it is downloaded; when its files went
  // missing, pages are read without it.
  if (mocrId) {
    const [encoder, decoder, vocab] = await Promise.all([readOcrFile(mocrId, 'encoder'), readOcrFile(mocrId, 'decoder'), readOcrFile(mocrId, 'vocab')]);
    if (encoder && decoder && vocab) reader.mocr = await MangaOcrRecogniser.load(ortWasm as unknown as MocrOrt, { encoder, decoder, vocab: parseVocab(new TextDecoder().decode(vocab)) });
  }
  return reader;
}

async function decode(image: ImageBitmap | Blob | RgbaImage): Promise<RgbaImage> {
  if (!(image instanceof Blob) && !(image instanceof ImageBitmap)) return image;
  const bitmap = image instanceof Blob ? await createImageBitmap(image) : image;
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('no canvas');
    context.drawImage(bitmap, 0, 0);
    const data = context.getImageData(0, 0, canvas.width, canvas.height);
    return { width: data.width, height: data.height, data: data.data };
  } finally {
    bitmap.close();
  }
}

const host = new MangaWorkerHost({ load, decode }, (reply) => self.postMessage(reply));
self.onmessage = (event: MessageEvent<MangaWorkerRequest>) => host.handle(event.data);
