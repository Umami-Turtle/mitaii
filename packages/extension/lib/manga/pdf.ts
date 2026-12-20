/**
 * PDF volumes (MANGA-01): each page drawn to a picture with pdf.js (Mozilla, Apache-2.0), loaded only
 * on the manga page and only when a PDF is imported. Pages are drawn at the size of the scan they hold
 * (a page of a scanned manga is one picture), at most 2400 pixels on the longer side, and kept as JPEG.
 * Scripts in PDFs are never run (`isEvalSupported: false`, no scripting).
 */
import type { Size } from './image-size.ts';

/** Longest side of a drawn page, in pixels. */
const MAX_SIDE = 2400;
/** At least this long on the longer side (pages of vector art are drawn sharp enough to read). */
const MIN_SIDE = 1600;

export interface PdfPages {
  count: number;
  /** Draws page `index` (0-based) to a JPEG picture. */
  page(index: number): Promise<{ blob: Blob; size: Size }>;
  close(): Promise<void>;
}

async function pdfjs() {
  const [lib, worker] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]);
  lib.GlobalWorkerOptions.workerSrc = worker.default;
  return lib;
}

/** Opens a PDF for drawing its pages one at a time. */
export async function openPdf(file: Blob): Promise<PdfPages> {
  const lib = await pdfjs();
  const data = new Uint8Array(await file.arrayBuffer());
  // pdf.js 5+ never evaluates code from the file; forms and system fonts are not needed for pictures.
  const task = lib.getDocument({ data, enableXfa: false, useSystemFonts: false });
  const doc = await task.promise;
  return {
    count: doc.numPages,
    async page(index) {
      const page = await doc.getPage(index + 1);
      try {
        const base = page.getViewport({ scale: 1 });
        const longer = Math.max(base.width, base.height);
        // A scanned page: draw it at its scan's size when the page holds one large picture.
        let scale = MIN_SIDE / longer;
        try {
          const ops = await page.getOperatorList();
          const paint = new Set([lib.OPS.paintImageXObject, lib.OPS.paintInlineImageXObject, lib.OPS.paintImageXObjectRepeat].filter((x): x is number => typeof x === 'number'));
          const images = ops.fnArray.filter((fn) => paint.has(fn)).length;
          if (images === 1) {
            const i = ops.fnArray.findIndex((fn) => paint.has(fn));
            const arg = ops.argsArray[i] as unknown[];
            const w = Number(arg?.[1]);
            const h = Number(arg?.[2]);
            if (w > 0 && h > 0) scale = Math.max(w, h) / longer;
          }
        } catch {
          // Drawn at the default size.
        }
        scale = Math.min(MAX_SIDE / longer, Math.max(scale, 600 / longer));
        const viewport = page.getViewport({ scale });
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(viewport.width);
        canvas.height = Math.round(viewport.height);
        await page.render({ canvas, viewport, background: 'white' }).promise;
        const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('the page could not be drawn'))), 'image/jpeg', 0.9));
        canvas.width = canvas.height = 0;
        return { blob, size: { width: Math.round(viewport.width), height: Math.round(viewport.height) } };
      } finally {
        page.cleanup();
      }
    },
    async close() {
      await task.destroy();
    },
  };
}
