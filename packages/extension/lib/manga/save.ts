/**
 * W65 (MANGA-20, MANGA-17): the library as files of the learner's own. Each volume is a CBZ with its
 * pictures as they are, and a `.mokuro` file with everything mitaii knows about it: the text, the
 * learner's corrections, the furigana, the volume's settings and how far it was read. Any manga reader
 * opens the CBZ, any reader of Mokuro's format the text; what Mokuro has no field for is written beside
 * its fields, which other programs pass over, and read back by the import (import.ts).
 *
 * A CBZ is put together as a Blob of small headers and the pictures' own Blobs, which stay on the disk
 * where the browser keeps them: a library of any size is saved without being held in memory. Each
 * picture is read once, alone, for its checksum. Pictures are stored, not compressed again.
 */
import { emptyMangaReading, type MangaReading, type MangaSeries, type MangaVolume, type VolumeSource } from './library.ts';
import { baseName, imageType, naturalSortPaths } from './names.ts';
import { getPage, getSeries, listSeries, listVolumes, loadMangaReading, pageFacts, textsOf } from './store.ts';
import type { MangaPageText } from './types.ts';

// ------------------------------------------------------------------ a zip of stored files

const TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = TABLE[(c ^ bytes[i]!) & 255]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const encoder = new TextEncoder();
/** The zip format's limit without its 64-bit extension, which many comic readers do not know. */
const ZIP_LIMIT = 0xffffffff;
export const TOO_BIG = 'tooBig';

/** The size a zip of these stored files will have. */
export function zipSize(files: readonly { name: string; size: number }[]): number {
  return files.reduce((n, f) => n + f.size + 76 + 2 * encoder.encode(f.name).length, 22);
}

/** Puts stored files into a zip, asking for them one after the other. */
export async function storedZip(files: readonly { name: string; size: number; blob: () => Promise<Blob> }[], at: Date, onFile?: (done: number) => void, signal?: AbortSignal): Promise<Blob> {
  if (zipSize(files) > ZIP_LIMIT || files.length > 0xffff) throw new Error(TOO_BIG);
  const time = (at.getHours() << 11) | (at.getMinutes() << 5) | (at.getSeconds() >> 1);
  const date = ((Math.max(1980, at.getFullYear()) - 1980) << 9) | ((at.getMonth() + 1) << 5) | at.getDate();
  const parts: BlobPart[] = [];
  const directory: BlobPart[] = [];
  let offset = 0;
  let listed = 0;
  for (const [i, file] of files.entries()) {
    if (signal?.aborted) throw new DOMException('Saving was cancelled', 'AbortError');
    const blob = await file.blob();
    const crc = crc32(new Uint8Array(await blob.arrayBuffer()));
    const name = encoder.encode(file.name);
    // (the fields both headers have: version, UTF-8 names, stored, time, checksum, sizes, name length)
    const common = new DataView(new ArrayBuffer(26));
    [20, 0x0800, 0, time, date].forEach((v, k) => common.setUint16(k * 2, v, true));
    [crc, blob.size, blob.size].forEach((v, k) => common.setUint32(10 + k * 4, v, true));
    common.setUint16(22, name.length, true);
    const fields = new Uint8Array(common.buffer);
    parts.push(Uint8Array.of(0x50, 0x4b, 3, 4), fields, name, blob);
    const rest = new DataView(new ArrayBuffer(14));
    rest.setUint32(10, offset, true);
    directory.push(Uint8Array.of(0x50, 0x4b, 1, 2, 20, 0), fields, new Uint8Array(rest.buffer), name);
    offset += 30 + name.length + blob.size;
    listed += 46 + name.length;
    onFile?.(i + 1);
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, listed, true);
  end.setUint32(16, offset, true);
  return new Blob([...parts, ...directory, new Uint8Array(end.buffer)], { type: 'application/vnd.comicbook+zip' });
}

// ------------------------------------------------------------------ names

/** A name any system takes for a file or folder. */
export function safeName(name: string): string {
  // eslint-disable-next-line no-control-regex
  const tidy = [...name.replace(/[\\/:*?"<>|\x00-\x1f]+/g, '_').trim()].slice(0, 100).join('').replace(/[. ]+$/, '');
  return tidy && !/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(tidy) ? tidy : `_${tidy}`;
}

const ENDINGS: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/avif': 'avif', 'image/gif': 'gif', 'image/bmp': 'bmp' };

/** The pages' names in the CBZ: their own when they sort in reading order, else numbered. */
export function pageNames(pages: readonly { name: string; type: string }[]): string[] {
  const own = pages.map((p) => p.name.replace(/\\/g, '/').replace(/^(\.{0,2}\/)+/, ''));
  const plain = own.every((n) => n && imageType(n) && !n.split('/').some((part) => part === '..' || part !== safeName(part))) && new Set(own.map((n) => n.toLowerCase())).size === own.length;
  if (plain && naturalSortPaths(own, (n) => n).every((n, i) => n === own[i])) return own;
  return pages.map((p, i) => `${String(i + 1).padStart(4, '0')}.${ENDINGS[p.type] ?? /\.(\w{2,5})$/.exec(baseName(p.name))?.[1]?.toLowerCase() ?? 'jpg'}`);
}

// ------------------------------------------------------------------ the text file

/** What the `.mokuro` file says about the volume beyond its text. */
export interface SavedVolume {
  format: 1;
  id: string;
  series: string;
  title: string;
  number?: number;
  lang: string;
  direction: 'ltr' | 'rtl';
  source: VolumeSource;
  created: number;
  opened: number;
  mokuro?: string;
  document?: boolean;
  screenshots?: boolean;
  /** Page view, place and progress; the word list and jobs are made anew. */
  reading?: Omit<MangaReading, 'id'>;
}

/** The version of Mokuro's file format this follows (mokuro.ts), which its readers look at. */
const MOKURO_FORMAT = '0.2.5';

export function mokuroFile(series: Pick<MangaSeries, 'id' | 'title'>, volume: MangaVolume, pages: readonly { width: number; height: number; as: string }[], texts: ReadonlyMap<number, MangaPageText>, reading?: MangaReading): string {
  const { id, title, number, lang, direction, source, created, opened, mokuro, document, screenshots } = volume;
  const { id: _id, ...place } = reading ?? emptyMangaReading(id);
  const mitaii: SavedVolume = { format: 1, id, series: series.title, title, ...(number !== undefined && { number }), lang, direction, source, created, opened, ...(mokuro && { mokuro }), ...(document && { document }), ...(screenshots && { screenshots }), ...(reading && { reading: place }) };
  return JSON.stringify({
    version: MOKURO_FORMAT,
    title: series.title,
    title_uuid: series.id,
    volume: title,
    volume_uuid: id,
    pages: pages.map((page, i) => {
      const text = texts.get(i);
      return {
        version: MOKURO_FORMAT,
        img_width: text?.width || page.width,
        img_height: text?.height || page.height,
        // (a page without text is no page read and found empty: the import must know which)
        ...(text ? { source: text.source, engine: text.engine, at: text.at, sideText: text.sideText } : { unread: true }),
        blocks: (text?.blocks ?? []).map((b) => ({ box: b.box, vertical: b.vertical, font_size: b.fontSize, lines_coords: b.linesCoords, lines: b.lines, ruby: b.ruby, corrected: b.corrected, confidence: b.confidence, side: b.side })),
        img_path: page.as,
      };
    }),
    mitaii,
  });
}

const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const oneOf = <T extends string>(v: unknown, all: readonly T[], or: T): T => (all.includes(v as T) ? (v as T) : or);

/** The volume's own data out of a `.mokuro` file mitaii wrote; undefined for Mokuro's own files. */
export function savedVolume(raw: unknown, pages: number): SavedVolume | undefined {
  const v = raw as Partial<SavedVolume> | undefined;
  if (!v || typeof v !== 'object' || v.format !== 1 || typeof v.id !== 'string' || !/^[\w-]{4,64}$/.test(v.id) || typeof v.title !== 'string' || typeof v.series !== 'string' || !/^[a-z]{2,3}(-\w+)*$/i.test(String(v.lang))) return undefined;
  const numbers = (list: unknown) => (Array.isArray(list) ? [...new Set(list.filter((n) => Number.isInteger(n) && n >= 0 && n < pages))] : []);
  const r = v.reading as Partial<MangaReading> | undefined;
  return {
    format: 1,
    id: v.id,
    series: v.series.slice(0, 300) || v.title,
    title: v.title.slice(0, 300),
    ...(isNumber(v.number) && { number: v.number }),
    lang: v.lang!,
    direction: oneOf(v.direction, ['ltr', 'rtl'], 'ltr'),
    source: oneOf(v.source, ['cbz', 'cbr', 'folder', 'images', 'epub', 'pdf'], 'cbz'),
    created: isNumber(v.created) ? v.created : Date.now(),
    opened: isNumber(v.opened) ? v.opened : Date.now(),
    ...(typeof v.mokuro === 'string' && { mokuro: v.mokuro.slice(0, 300) }),
    ...(v.document === true && { document: true }),
    ...(v.screenshots === true && { screenshots: true }),
    ...(r && typeof r === 'object' && {
      reading: {
        page: Number.isInteger(r.page) ? Math.min(Math.max(0, r.page!), Math.max(0, pages - 1)) : 0,
        view: oneOf(r.view, ['single', 'spread', 'scroll'], 'single'),
        fit: oneOf(r.fit, ['width', 'height', 'original'], 'height'),
        coverAlone: r.coverAlone !== false,
        read: numbers(r.read),
        readChars: isNumber(r.readChars) ? Math.max(0, r.readChars) : 0,
        marked: numbers(r.marked),
        markedWords: isNumber(r.markedWords) ? Math.max(0, r.markedWords) : 0,
      },
    }),
  };
}

// ------------------------------------------------------------------ saving

export interface SavePlan {
  volume: MangaVolume;
  series: MangaSeries;
  /** The folder of the series and the file's name in it, without its ending. */
  folder: string;
  name: string;
}

/** Every volume that has its pictures, with the folder and name it is saved under (no two alike). */
export async function planSave(): Promise<SavePlan[]> {
  const series = new Map((await listSeries()).map((s) => [s.id, s]));
  const taken = new Set<string>();
  const unique = (path: (n: string) => string, name: string): string => {
    for (let n = 1; ; n++) {
      const as = n === 1 ? name : `${name} (${n})`;
      const key = path(as).toLowerCase();
      if (taken.has(key)) continue;
      taken.add(key);
      return as;
    }
  };
  const folders = new Map<string, string>();
  const out: SavePlan[] = [];
  const volumes = (await listVolumes()).filter((v) => !v.missing && series.has(v.series)).sort((a, b) => a.created - b.created || (a.id < b.id ? -1 : 1));
  for (const volume of volumes) {
    const of = series.get(volume.series)!;
    let folder = folders.get(of.id);
    if (!folder) folders.set(of.id, (folder = unique((n) => n, safeName(of.title))));
    out.push({ volume, series: of, folder, name: unique((n) => `${folder}/${n}`, safeName(volume.title)) });
  }
  return out;
}

export interface SavedFiles {
  /** The CBZ, made only when asked for: its size is known before. */
  cbz: () => Promise<Blob>;
  size: number;
  mokuro: string;
}

/** The two files of one volume. `inside`: the text file is put into the CBZ as well (one download). */
export async function volumeFiles(plan: Pick<SavePlan, 'volume' | 'series' | 'name'>, { inside = false, onPage, signal }: { inside?: boolean; onPage?: (done: number) => void; signal?: AbortSignal } = {}): Promise<SavedFiles> {
  const { volume } = plan;
  const pages = await pageFacts(volume.id);
  const names = pageNames(pages);
  const mokuro = mokuroFile(plan.series, volume, pages.map((p, i) => ({ ...p, as: names[i]! })), await textsOf(volume.id), await loadMangaReading(volume.id));
  const text = inside ? new Blob([mokuro]) : undefined;
  const files = [
    ...(text ? [{ name: `${plan.name}.mokuro`, size: text.size, blob: async () => text }] : []),
    ...pages.map((p, i) => ({
      name: names[i]!,
      size: p.size,
      blob: async () => {
        const page = await getPage(volume.id, p.index);
        if (!page) throw new Error(`page ${p.index + 1} is gone`);
        return page.blob;
      },
    })),
  ];
  return { size: zipSize(files), mokuro, cbz: () => storedZip(files, new Date(volume.created), onPage, signal) };
}

export interface SaveProgress {
  /** The volume being saved (1-based), of how many. */
  volume: number;
  volumes: number;
  title: string;
  page: number;
  pages: number;
}

export interface SaveResult {
  saved: number;
  /** Volumes whose CBZ was there already: only the text beside it was written again. */
  same: number;
  problems: { title: string; detail: string }[];
  cancelled: boolean;
}

interface SaveOptions {
  signal?: AbortSignal;
  onProgress?: (progress: SaveProgress) => void;
}

async function each(plans: readonly SavePlan[], { signal, onProgress }: SaveOptions, save: (plan: SavePlan, onPage: (page: number) => void) => Promise<'saved' | 'same'>): Promise<SaveResult> {
  const out: SaveResult = { saved: 0, same: 0, problems: [], cancelled: false };
  for (const [i, plan] of plans.entries()) {
    if (signal?.aborted) return { ...out, cancelled: true };
    const report = (page: number) => onProgress?.({ volume: i + 1, volumes: plans.length, title: plan.volume.title, page, pages: plan.volume.pages });
    report(0);
    try {
      out[await save(plan, report)]++;
    } catch (error) {
      if (signal?.aborted) return { ...out, cancelled: true };
      out.problems.push({ title: plan.volume.title, detail: error instanceof Error ? error.message : String(error) });
    }
  }
  return out;
}

/** Writes a file so that a stop or a full disk never leaves half of one (the old one stays until it is closed). */
async function write(folder: FileSystemDirectoryHandle, name: string, content: Blob, signal?: AbortSignal): Promise<void> {
  const handle = await folder.getFileHandle(name, { create: true });
  const out = await handle.createWritable();
  await content.stream().pipeTo(out, { signal });
}

/** Saves the library into a folder the learner picked: `<series>/<volume>.cbz` and `.mokuro`. */
export async function saveToFolder(root: FileSystemDirectoryHandle, options: SaveOptions = {}): Promise<SaveResult> {
  return each(await planSave(), options, async (plan, onPage) => {
    const files = await volumeFiles(plan, { onPage, signal: options.signal });
    const folder = await root.getDirectoryHandle(plan.folder, { create: true });
    const there = await folder.getFileHandle(`${plan.name}.cbz`).then((h) => h.getFile()).then((f) => f.size, () => -1);
    // (saved before: a volume's pictures do not change, only what is known about them)
    if (there !== files.size) await write(folder, `${plan.name}.cbz`, await files.cbz(), options.signal);
    await write(folder, `${plan.name}.mokuro`, new Blob([files.mokuro], { type: 'application/json' }), options.signal);
    return there === files.size ? 'same' : 'saved';
  });
}

/** Saves volumes as downloads, one CBZ each with its text file inside (browsers without a folder picker). */
export async function saveAsDownloads(plans: readonly SavePlan[], download: (blob: Blob, name: string) => Promise<void>, options: SaveOptions = {}): Promise<SaveResult> {
  return each(plans, options, async (plan, onPage) => {
    const files = await volumeFiles(plan, { inside: true, onPage, signal: options.signal });
    await download(await files.cbz(), `${plan.folder === plan.name ? '' : `${plan.folder} - `}${plan.name}.cbz`);
    return 'saved';
  });
}

/** One volume's plan, for its own "Save as a file". */
export async function planOf(volume: MangaVolume): Promise<SavePlan | undefined> {
  const series = await getSeries(volume.series);
  return series && { volume, series, folder: safeName(series.title), name: safeName(volume.title) };
}
