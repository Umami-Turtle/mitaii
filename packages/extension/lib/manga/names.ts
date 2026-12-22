/**
 * File names in a manga library (MANGA-01): the natural order of pages ("2" before "10"), which files
 * are pictures, and the series title and volume number guessed from a file or folder name
 * ("[Group] Yotsuba&! v03 (2004) [Digital].cbz" → "Yotsuba&!", 3). The learner can change both.
 */

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

/** Natural order: digits compare as numbers, case is ignored ("page2" < "Page10"). */
export function naturalCompare(a: string, b: string): number {
  return collator.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0);
}

/** Paths in natural order, folder by folder ("ch2/10.jpg" after "ch2/9.jpg", before "ch10/1.jpg"). */
export function naturalSortPaths<T>(items: readonly T[], path: (item: T) => string): T[] {
  return [...items].sort((x, y) => {
    const a = path(x).split('/');
    const b = path(y).split('/');
    for (let i = 0; i < Math.min(a.length, b.length); i++) {
      // A file before a folder at the same level (cover.jpg before chapter1/…) only when both differ in kind.
      const aFile = i === a.length - 1;
      const bFile = i === b.length - 1;
      if (aFile !== bFile && a[i] !== b[i]) return aFile ? -1 : 1;
      const c = naturalCompare(a[i]!, b[i]!);
      if (c) return c;
    }
    return a.length - b.length;
  });
}

const IMAGE_EXT: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', jfif: 'image/jpeg', png: 'image/png', webp: 'image/webp', avif: 'image/avif', gif: 'image/gif', bmp: 'image/bmp' };

export function extensionOf(name: string): string {
  const base = name.split('/').pop() ?? name;
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
}

/** The picture type a file name says, or undefined for anything that is not a page. */
export function imageType(name: string): string | undefined {
  return IMAGE_EXT[extensionOf(name)];
}

/** Files that are never pages: system leftovers, hidden files, thumbnails folders. */
export function isJunk(path: string): boolean {
  return path.split('/').some((part) => part.startsWith('.') || part === '__MACOSX' || part === 'Thumbs.db' || part === 'desktop.ini');
}

export function baseName(path: string): string {
  return path.replace(/\/+$/, '').split('/').pop() ?? path;
}

export function stripExtension(name: string): string {
  return name.replace(/\.(cbz|cbr|zip|rar|cb7|7z|cbt|tar|epub|pdf|mokuro|html?|json)$/i, '');
}

/** The volume number written in a name, with the text before it. */
const VOLUME_PATTERNS: RegExp[] = [
  // 第3巻, 3巻, 第03卷, 03册
  /^(.*?)\s*第?\s*(\d{1,4})\s*[巻卷册冊]/u,
  // v03, v.3, vol 3, vol. 03, volume 3, Band 3, Bd. 3, tome 3, t03, #3
  /^(.*?)[\s_.\-([]*(?:v|vol|volume|band|bd|tome|t|book|#)\.?\s*(\d{1,4}(?:\.\d)?)(?![\p{L}\d])/iu,
];

/** A tidy title: no [group] or (year) tags, no extension, underscores as spaces. */
export function cleanTitle(name: string): string {
  return stripExtension(baseName(name))
    .replace(/_/g, ' ')
    .replace(/\[[^\]]*\]|\([^)]*\)|\{[^}]*\}|【[^】]*】/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/[\s\-–—_.,:]+$/u, '')
    .replace(/^[\s\-–—_.,:]+/u, '')
    .trim();
}

export interface GuessedName {
  /** The series title. */
  title: string;
  /** The volume number, when the name holds one. */
  volume?: number;
}

/**
 * Title and volume number from a file or folder name. A name with only a number ("03.cbz") gives the
 * number and an empty title; the caller then uses the folder above it, or the file name as it is.
 */
export function guessName(name: string): GuessedName {
  const cleaned = cleanTitle(name);
  // Look inside the brackets too: "Title (Vol. 2)" keeps its number.
  const raw = stripExtension(baseName(name)).replace(/_/g, ' ');
  for (const source of [cleaned, raw]) {
    for (const pattern of VOLUME_PATTERNS) {
      const m = pattern.exec(source);
      if (m && m[2]) {
        const title = cleanTitle(m[1] ?? '');
        return { title: title || (source === cleaned ? '' : cleaned.replace(/\s*\d+\s*$/, '')), volume: Number(m[2]) };
      }
    }
  }
  // A number at the end ("Yotsuba 03"), but not a year.
  const end = /^(.*?)[\s\-_]+(\d{1,3})$/.exec(cleaned);
  if (end) return { title: end[1]!.trim(), volume: Number(end[2]) };
  if (/^\d{1,3}$/.test(cleaned)) return { title: '', volume: Number(cleaned) };
  return { title: cleaned };
}
