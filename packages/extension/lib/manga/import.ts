/**
 * Importing the learner's own manga into the library (MANGA-01) and Mokuro's text with it (MANGA-14).
 *
 * What can come in, alone or mixed (a file choice, a folder, a drop):
 * - CBZ or ZIP files: one volume each, pictures in natural order (a `.mokuro` file inside is read too);
 * - a folder of pictures: the chosen folder is one volume when it holds pictures itself (chapters in
 *   sub-folders are read in order), otherwise each folder inside it is a volume (a series folder);
 *   loose pictures chosen together are one volume;
 * - EPUB comics: pictures in spine order; PDF files: each page drawn to a picture (pdf.js);
 * - Mokuro output: `<volume>.mokuro` (or the older `<volume>.html`) next to the volume's folder or zip,
 *   matched by name, and `_ocr/<volume>/<page>.json` page files; a `.mokuro` file chosen alone adds its
 *   text to a volume already in the library with that name;
 * - CBR (RAR) is refused with a plain explanation: no RAR reader small and openly licensed enough was
 *   found (see docs/architecture.md), so the learner is asked to convert it to CBZ.
 *
 * Volumes are imported one page at a time (pictures cut straight out of the file, see zip.ts), with
 * progress after every page and a cancel that stops between pages and leaves nothing half-imported.
 */
import { imageSize, type Size } from './image-size.ts';
import { type MangaVolume, type VolumeSource } from './library.ts';
import { matchMokuroPages, mokuroPage, parseMokuro, parseMokuroHtml, type MokuroPage, type MokuroVolume } from './mokuro.ts';
import { baseName, cleanTitle, extensionOf, guessName, imageType, isJunk, naturalSortPaths, stripExtension } from './names.ts';
import { readEpubComic } from './epub-comic.ts';
import { dropOrphans, getPage, getVolume, listSeries, listVolumes, newMangaId, pageSizes, putPage, putText, putVolume, seriesFor, updateVolume } from './store.ts';
import type { MangaPageText } from './types.ts';
import { readZipDirectory, readZipEntry, readZipText, ZipError, type ZipEntry } from './zip.ts';

export interface ImportFile {
  file: Blob & { name?: string };
  /** The path inside what was chosen ("Vol 1/001.jpg"), or the file name. */
  path: string;
}

export type ImportProblemReason = 'cbr' | 'archive' | 'notZip' | 'noPictures' | 'mokuroAlone' | 'mokuroBroken' | 'pdf' | 'storage' | 'other';

export interface ImportProblem {
  name: string;
  reason: ImportProblemReason;
  detail?: string;
}

export interface ImportProgress {
  /** Volume being imported (1-based) and how many there are. */
  volume: number;
  volumes: number;
  title: string;
  /** Pages written of this volume, and its pages. */
  page: number;
  pages: number;
}

export interface ImportOptions {
  /** The learned language: the language of the volumes imported. */
  lang: string;
  /**
   * W59 (MANGA-16): the language the learner chose for what is imported, over the book's own and
   * Mokuro's Japanese. Undefined: as before (the book's own, Japanese for Mokuro text, else `lang`).
   */
  chosenLang?: string;
  /** W59 (READ-24): the files are scanned books, not comics (their pages are read as book pages). */
  document?: boolean;
  /** W59: each volume as soon as it is stored (pages are read as they are imported from here). */
  onVolume?: (volume: MangaVolume) => void;
  signal?: AbortSignal;
  onProgress?: (progress: ImportProgress) => void;
  /** PDF pages (injectable for tests; pdf.js by default). */
  openPdf?: (file: Blob) => Promise<{ count: number; page(index: number): Promise<{ blob: Blob; size: Size }>; close(): Promise<void> }>;
}

export interface ImportResult {
  volumes: MangaVolume[];
  /** Volumes already in the library that got Mokuro text. */
  textAdded: MangaVolume[];
  problems: ImportProblem[];
  cancelled: boolean;
}

/** One volume to import, found in what was chosen. */
export interface PlannedVolume {
  kind: VolumeSource | 'cbr';
  /** The folder or file name the volume is named after. */
  name: string;
  /** The folder above it, for a volume folder named only by its number ("Yotsuba/03"). */
  parent?: string;
  /** The archive, EPUB or PDF file. */
  file?: Blob;
  /** Loose pictures, with their paths inside the volume. */
  pictures?: ImportFile[];
  mokuro?: ImportFile;
  /** Mokuro page files (`_ocr/<volume>/<page>.json`). */
  pageFiles?: ImportFile[];
}

const ARCHIVE = new Set(['cbz', 'zip']);
const RAR = new Set(['cbr', 'rar']);
const OTHER_ARCHIVE = new Set(['cb7', '7z', 'cbt', 'tar']);

export const MANGA_ACCEPT = ['.cbz', '.zip', '.cbr', '.rar', '.epub', '.pdf', '.mokuro', '.html', '.htm', '.json', 'image/*', '.jpg', '.jpeg', '.png', '.webp', '.avif', '.gif'];

const isMokuroHtml = (path: string) => /\.html?$/i.test(path);

/** Sorts what was chosen into volumes, Mokuro files matched to them by name. */
export function planImport(files: readonly ImportFile[]): { plans: PlannedVolume[]; mokuroAlone: ImportFile[]; problems: ImportProblem[] } {
  const plans: PlannedVolume[] = [];
  const problems: ImportProblem[] = [];
  const mokuros: ImportFile[] = [];
  const pageFiles: ImportFile[] = [];
  const loose: ImportFile[] = [];
  const folders = new Map<string, ImportFile[]>();
  for (const f of files) {
    const path = f.path.replace(/\\/g, '/').replace(/^\/+/, '');
    if (isJunk(path)) continue;
    const ext = extensionOf(path);
    const parts = path.split('/');
    if (parts.includes('_ocr') && ext === 'json') {
      pageFiles.push({ ...f, path });
      continue;
    }
    if (ext === 'mokuro' || isMokuroHtml(path)) {
      mokuros.push({ ...f, path });
      continue;
    }
    const name = baseName(path);
    if (ARCHIVE.has(ext)) plans.push({ kind: 'cbz', name, parent: parts.at(-2), file: f.file });
    else if (ext === 'epub') plans.push({ kind: 'epub', name, parent: parts.at(-2), file: f.file });
    else if (ext === 'pdf') plans.push({ kind: 'pdf', name, parent: parts.at(-2), file: f.file });
    else if (RAR.has(ext)) problems.push({ name, reason: 'cbr' });
    else if (OTHER_ARCHIVE.has(ext)) problems.push({ name, reason: 'archive' });
    else if (imageType(path)) {
      if (parts.length === 1) loose.push({ ...f, path });
      else {
        const root = parts[0]!;
        folders.set(root, [...(folders.get(root) ?? []), { ...f, path }]);
      }
    }
  }
  // A chosen folder is a volume when pictures sit in it directly; otherwise each folder inside is one.
  for (const [root, pics] of folders) {
    const direct = pics.some((p) => p.path.split('/').length === 2);
    if (direct) {
      plans.push({ kind: 'folder', name: root, pictures: pics.map((p) => ({ ...p, path: p.path.slice(root.length + 1) })) });
      continue;
    }
    const byChild = new Map<string, ImportFile[]>();
    for (const p of pics) {
      const child = p.path.split('/')[1]!;
      byChild.set(child, [...(byChild.get(child) ?? []), { ...p, path: p.path.split('/').slice(2).join('/') }]);
    }
    for (const [child, list] of byChild) plans.push({ kind: 'folder', name: child, parent: root, pictures: list });
  }
  if (loose.length) plans.push({ kind: 'images', name: commonName(loose.map((l) => l.path)), pictures: loose });

  // Mokuro text: by name ("vol1.mokuro" ↔ "vol1/" or "vol1.cbz"), else the only volume with the only file.
  const key = (name: string) => stripExtension(baseName(name)).trim().toLowerCase();
  const alone: ImportFile[] = [];
  for (const m of mokuros) {
    const plan = plans.find((p) => !p.mokuro && key(p.name) === key(m.path)) ?? (plans.length === 1 && mokuros.length === 1 && !plans[0]!.mokuro ? plans[0] : undefined);
    if (plan) plan.mokuro = m;
    else alone.push(m);
  }
  for (const pf of pageFiles) {
    const parts = pf.path.split('/');
    const vol = parts[parts.indexOf('_ocr') + 1] ?? '';
    const plan = plans.find((p) => key(p.name) === vol.toLowerCase()) ?? (plans.length === 1 ? plans[0] : undefined);
    if (plan) (plan.pageFiles ??= []).push({ ...pf, path: parts.slice(parts.indexOf('_ocr') + 2).join('/').replace(/\.json$/i, '') });
  }
  return { plans, mokuroAlone: alone, problems };
}

/** A name for loose pictures chosen together: their common beginning, else the first one's name. */
function commonName(paths: readonly string[]): string {
  const sorted = naturalSortPaths(paths, (p) => p);
  const a = sorted[0] ?? '';
  const b = sorted.at(-1) ?? '';
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  const common = a.slice(0, i).replace(/[\s\-_.\d]+$/, '');
  return common.length >= 3 ? common : stripExtension(a);
}

function abortError(): Error {
  return new DOMException('The import was cancelled', 'AbortError');
}

/** A source of pages: names in reading order, and each page's picture when asked for. */
interface PageSource {
  names: string[];
  title?: string;
  lang?: string;
  direction?: 'ltr' | 'rtl';
  mokuro?: MokuroVolume;
  picture(index: number): Promise<{ blob: Blob; size?: Size }>;
  close?(): Promise<void>;
}

async function readMokuroFile(f: ImportFile): Promise<MokuroVolume> {
  const text = await f.file.text();
  if (isMokuroHtml(f.path)) {
    const parsed = parseMokuroHtml(text);
    if (!parsed) throw new Error('mokuroBroken');
    return parsed;
  }
  return parseMokuro(text);
}

async function pageFilesVolume(files: readonly ImportFile[]): Promise<MokuroPage[]> {
  const out: MokuroPage[] = [];
  for (const f of files) {
    try {
      const page = mokuroPage(JSON.parse(await f.file.text()));
      if (page) out.push({ ...page, path: page.path || f.path });
    } catch {
      // A broken page file is skipped.
    }
  }
  return out;
}

async function sourceOf(plan: PlannedVolume, options: ImportOptions): Promise<PageSource> {
  if (plan.kind === 'cbz' || plan.kind === 'epub') {
    const file = plan.file!;
    let entries: ZipEntry[];
    try {
      entries = await readZipDirectory(file);
    } catch {
      throw new Error('notZip');
    }
    const byName = new Map(entries.map((e) => [e.name, e]));
    let names: string[];
    let meta: Pick<PageSource, 'title' | 'lang' | 'direction'> = {};
    if (plan.kind === 'epub') {
      const comic = await readEpubComic(file, entries);
      names = comic.pages;
      meta = { title: comic.title, lang: comic.lang, direction: comic.direction };
    } else {
      names = naturalSortPaths(entries.filter((e) => !e.name.endsWith('/') && !isJunk(e.name) && imageType(e.name)).map((e) => e.name), (n) => n);
    }
    // A `.mokuro` file inside the archive.
    let mokuro: MokuroVolume | undefined;
    const inner = entries.find((e) => extensionOf(e.name) === 'mokuro');
    if (inner) mokuro = parseMokuro(await readZipText(file, inner));
    // Pictures sit in one folder inside the zip: names are kept relative to it, for Mokuro's img_path.
    return {
      names,
      ...meta,
      mokuro,
      async picture(index) {
        const name = names[index]!;
        return { blob: await readZipEntry(file, byName.get(name)!, imageType(name) ?? '') };
      },
    };
  }
  if (plan.kind === 'pdf') {
    const open = options.openPdf ?? (await import('./pdf.ts')).openPdf;
    let pdf: Awaited<ReturnType<NonNullable<ImportOptions['openPdf']>>>;
    try {
      pdf = await open(plan.file!);
    } catch (error) {
      throw new Error(`pdf:${error instanceof Error ? error.message : String(error)}`);
    }
    return {
      names: Array.from({ length: pdf.count }, (_, i) => `page-${String(i + 1).padStart(4, '0')}.jpg`),
      picture: (index) => pdf.page(index),
      close: () => pdf.close(),
    };
  }
  const pictures = naturalSortPaths(plan.pictures ?? [], (p) => p.path);
  return {
    names: pictures.map((p) => p.path),
    async picture(index) {
      const p = pictures[index]!;
      return { blob: p.file.slice(0, p.file.size, imageType(p.path) ?? p.file.type) };
    },
  };
}

/** The series title and volume number for a plan, from Mokuro's names first, then the file names. */
export function nameOf(plan: Pick<PlannedVolume, 'name' | 'parent' | 'kind'>, mokuro?: Pick<MokuroVolume, 'title' | 'volume'>, bookTitle?: string): { series: string; title: string; number?: number } {
  const own = guessName(mokuro?.volume || plan.name);
  const parent = plan.parent ? cleanTitle(plan.parent) : '';
  const series = (mokuro?.title && cleanTitle(mokuro.title)) || own.title || (bookTitle ? guessName(bookTitle).title || cleanTitle(bookTitle) : '') || parent || cleanTitle(plan.name) || plan.name;
  const title = cleanTitle(plan.name) || plan.name;
  return { series, title, number: own.volume ?? (bookTitle ? guessName(bookTitle).volume : undefined) };
}

/** Imports one planned volume; throws on a problem (the message is an ImportProblemReason). */
async function importOne(plan: PlannedVolume, options: ImportOptions, report: (page: number, pages: number, title: string) => void): Promise<MangaVolume> {
  if (plan.kind === 'cbr') throw new Error('cbr');
  const source = await sourceOf(plan, options);
  try {
    if (!source.names.length) throw new Error('noPictures');
    let mokuro = source.mokuro;
    if (plan.mokuro) {
      try {
        mokuro = await readMokuroFile(plan.mokuro);
      } catch {
        throw new Error('mokuroBroken');
      }
    }
    if (plan.pageFiles?.length) {
      const pages = await pageFilesVolume(plan.pageFiles);
      mokuro = { ...mokuro, pages: [...(mokuro?.pages ?? []), ...pages] };
    }
    const texts = mokuro ? matchMokuroPages(source.names, mokuro.pages) : new Map<number, MangaPageText>();
    const names = nameOf(plan, mokuro, source.title);
    // The book's own language (EPUB), Japanese for Mokuro's text (it reads only Japanese), else the learner's.
    const lang = options.chosenLang || source.lang || (mokuro ? 'ja' : options.lang);
    const series = await seriesFor(names.series);
    // A volume restored from a backup without its pictures takes them back instead of a second copy.
    const existing = (await listVolumes()).find((v) => v.series === series.id && v.title === names.title && v.pages === source.names.length);
    const reuse = existing && !(await getPage(existing.id, 0)) ? existing : undefined;
    const id = reuse?.id ?? newMangaId();
    let bytes = 0;
    report(0, source.names.length, names.title);
    for (let i = 0; i < source.names.length; i++) {
      if (options.signal?.aborted) throw abortError();
      const { blob, size } = await source.picture(i);
      let dims = size;
      if (!dims) {
        try {
          dims = await imageSize(blob);
        } catch {
          dims = { width: 1000, height: 1500 };
        }
      }
      try {
        await putPage({ volume: id, index: i, name: source.names[i]!, blob, width: dims.width, height: dims.height }, reuse ? undefined : texts.get(i));
        if (reuse && texts.get(i)) await putText(id, i, texts.get(i)!);
      } catch (error) {
        throw new Error(`storage:${error instanceof Error ? error.message : String(error)}`);
      }
      bytes += blob.size;
      report(i + 1, source.names.length, names.title);
    }
    const now = Date.now();
    const volume: MangaVolume = {
      ...reuse,
      id,
      series: series.id,
      title: names.title,
      ...(names.number !== undefined && { number: names.number }),
      lang,
      direction: source.direction ?? reuse?.direction ?? (/^ja(-|$)/i.test(lang) ? 'rtl' : 'ltr'),
      source: plan.kind,
      pages: source.names.length,
      bytes,
      textPages: reuse ? Math.max(reuse.textPages, texts.size) : texts.size,
      created: reuse?.created ?? now,
      opened: reuse?.opened ?? now,
      ...(mokuro && { mokuro: mokuro.volume || stripExtension(baseName(plan.mokuro?.path ?? plan.name)) }),
      ...(options.document && { document: true }),
    };
    delete volume.missing;
    await putVolume(volume);
    options.onVolume?.(volume);
    return volume;
  } finally {
    await source.close?.().catch(() => {});
  }
}

/** Adds a `.mokuro` file's text to the library volume of that name (its pictures already imported). */
async function addMokuroText(file: ImportFile): Promise<MangaVolume | undefined> {
  const mokuro = await readMokuroFile(file);
  const want = [mokuro.volume, stripExtension(baseName(file.path))].filter(Boolean).map((s) => cleanTitle(s!).toLowerCase());
  const series = new Map((await listSeries()).map((s) => [s.id, s.title.toLowerCase()]));
  const volume = (await listVolumes()).find((v) => want.includes(v.title.toLowerCase()) || (v.mokuro && want.includes(cleanTitle(v.mokuro).toLowerCase())) || (mokuro.title && series.get(v.series) === cleanTitle(mokuro.title).toLowerCase() && want.includes(v.title.toLowerCase())));
  if (!volume) return undefined;
  const names = (await pageSizes(volume.id)).sort((a, b) => a.index - b.index).map((p) => p.name);
  const texts = matchMokuroPages(names, mokuro.pages);
  for (const [index, text] of texts) await putText(volume.id, index, text);
  // Mokuro reads only Japanese: a volume that had no text yet becomes a Japanese, right-to-left one.
  const first = !volume.textPages && !/^ja(-|$)/i.test(volume.lang);
  await updateVolume(volume.id, (v) => ({ ...v, mokuro: mokuro.volume || v.mokuro, ...(first && { lang: 'ja', direction: 'rtl' as const }) }));
  return getVolume(volume.id);
}

const reasonOf = (error: unknown): ImportProblem['reason'] => {
  const message = error instanceof Error ? error.message : String(error);
  const head = message.split(':')[0]!;
  if (error instanceof ZipError) return 'notZip';
  if (['cbr', 'archive', 'notZip', 'noPictures', 'mokuroBroken', 'storage'].includes(head)) return head as ImportProblem['reason'];
  if (head === 'pdf') return 'pdf';
  if (/EPUB comic: noPictures/.test(message)) return 'noPictures';
  if (/EPUB comic/.test(message) || /Mokuro/.test(message)) return message.includes('Mokuro') ? 'mokuroBroken' : 'notZip';
  return 'other';
};

/** Imports everything chosen. Problems with one volume do not stop the others. */
export async function importManga(files: readonly ImportFile[], options: ImportOptions): Promise<ImportResult> {
  const { plans, mokuroAlone, problems } = planImport(files);
  const out: ImportResult = { volumes: [], textAdded: [], problems: [...problems], cancelled: false };
  for (const [i, plan] of plans.entries()) {
    if (options.signal?.aborted) {
      out.cancelled = true;
      break;
    }
    try {
      out.volumes.push(await importOne(plan, options, (page, pages, title) => options.onProgress?.({ volume: i + 1, volumes: plans.length, title, page, pages })));
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        out.cancelled = true;
        break;
      }
      const message = error instanceof Error ? error.message : String(error);
      out.problems.push({ name: plan.name, reason: reasonOf(error), detail: message.includes(':') ? message.slice(message.indexOf(':') + 1) : undefined });
    }
  }
  // Pages of a volume that was stopped halfway or failed are removed.
  await dropOrphans().catch(() => 0);
  for (const m of mokuroAlone) {
    try {
      const volume = await addMokuroText(m);
      if (volume) out.textAdded.push(volume);
      else out.problems.push({ name: baseName(m.path), reason: 'mokuroAlone' });
    } catch {
      out.problems.push({ name: baseName(m.path), reason: 'mokuroBroken' });
    }
  }
  return out;
}

/** The files of a folder picked with the directory picker (Chromium), with their paths. */
export async function filesOfDirectory(handle: FileSystemDirectoryHandle, prefix = handle.name, limit = 5000): Promise<ImportFile[]> {
  const out: ImportFile[] = [];
  const walk = async (dir: FileSystemDirectoryHandle, path: string) => {
    for await (const entry of (dir as unknown as { values(): AsyncIterable<FileSystemHandle> }).values()) {
      if (out.length >= limit) return;
      if (entry.kind === 'file') out.push({ file: await (entry as FileSystemFileHandle).getFile(), path: `${path}/${entry.name}` });
      else if (!entry.name.startsWith('.')) await walk(entry as FileSystemDirectoryHandle, `${path}/${entry.name}`);
    }
  };
  await walk(handle, prefix);
  return out;
}
