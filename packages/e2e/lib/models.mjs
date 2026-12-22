// A local server for the page reader's models (PP-OCRv6 from target/w27/models), so a check downloads
// nothing from Hugging Face: `await useLocalModels(h, '/manga.html')` on a page of the test build that
// has the page reader, then `await installReader(h, page, 'ja')`.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inPage } from '../manga-ocr/in-page.mjs';

const MODELS = fileURLToPath(new URL('../../../target/w27/models', import.meta.url));

/** Serves the models next to this lane's site; returns the address, or undefined when there are none. */
export async function serveModels(offset = 120) {
  if (!fs.existsSync(MODELS)) return undefined;
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1').searchParams.get('u') ?? '';
    const folder = ['PP-OCRv6_tiny_det_onnx', 'PP-OCRv6_small_rec_onnx'].find((f) => url.includes(f));
    const file = folder && path.join(MODELS, folder, path.basename(url));
    if (!file || !fs.existsSync(file)) return void res.writeHead(404).end();
    const size = fs.statSync(file).size;
    const range = /bytes=(\d+)-(\d+)/.exec(req.headers.range ?? '');
    const [start, end] = range ? [Number(range[1]), Math.min(Number(range[2]), size - 1)] : [0, size - 1];
    res.writeHead(range ? 206 : 200, { 'content-type': 'application/octet-stream', 'content-length': end - start + 1, ...(range && { 'content-range': `bytes ${start}-${end}/${size}` }) });
    fs.createReadStream(file, { start, end }).pipe(res);
  });
  const port = (process.env.E2E_SITE_PORT ? Number(process.env.E2E_SITE_PORT) : 8770) + offset;
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  server.unref();
  return `http://127.0.0.1:${port}`;
}

export async function installReader(h, page, host, lang) {
  await h.until(() => h.evaluate(page, () => typeof globalThis.mitaiiMangaOcrHost === 'function' || null), 'the page did not expose the page reader (test build only)');
  await h.evaluate(page, (base) => (globalThis.mitaiiMangaOcrHost(base), 1), host);
  const out = await inPage(h, page, 'reader', async (lang) => {
    await globalThis.mitaiiMangaOcr().prepare(lang);
    return (await globalThis.mitaiiMangaOcr().status(lang)).ready;
  }, lang, 300);
  if (out.error || !out.value) throw new Error(`the page reader did not install: ${out.error}`);
}
