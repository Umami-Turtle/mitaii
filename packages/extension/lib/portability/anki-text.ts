/**
 * Turning Anki field HTML into plain text, and back.
 *
 * Fields are HTML with Anki's own markup inside: `[sound:x.mp3]`, `<img src="x.jpg">`, cloze
 * deletions `{{c1::answer::hint}}` and furigana written as `漢字[かんじ]`. Bold, italic or
 * underlined parts of a sentence usually mark the word the card is about, so they are kept as marks.
 */

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
    if (name[0] === '#') {
      const code = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : whole;
    }
    return ENTITIES[name.toLowerCase()] ?? whole;
  });
}

export function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const CJK = /[㐀-䶿一-鿿豈-﫿]/;

/** Furigana as Anki writes it: ` 漢字[かんじ]`. Only bracketed text after Chinese characters counts. */
const FURIGANA = / ?([^\s[\]<>]+?)\[([^\]]*)\]/g;

export interface FieldText {
  text: string;
  /** Ranges (UTF-16, end exclusive) that were bold, italic, underlined or a cloze answer. */
  marks: [number, number][];
}

/** Plain text of a field, with its emphasised ranges. */
export function fieldText(html: string): FieldText {
  let source = html
    .replace(/\[sound:[^\]]*\]/g, ' ')
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<img[^>]*>/gi, ' ')
    .replace(/<br\s*\/?>|<\/(div|p|li)>/gi, '\n');
  // Cloze deletions become emphasised answers.
  source = source.replace(/\{\{c\d+::([\s\S]*?)(::[\s\S]*?)?\}\}/g, '<b>$1</b>');
  source = source.replace(FURIGANA, (whole, base: string) => (CJK.test(base) ? base : whole));

  let text = '';
  const marks: [number, number][] = [];
  let depth = 0;
  let start = 0;
  for (const part of source.split(/(<[^>]*>)/)) {
    if (part.startsWith('<') && part.endsWith('>')) {
      const tag = /^<\s*(\/)?\s*(b|strong|i|em|u|mark)\b/i.exec(part);
      if (tag && !tag[1]) {
        if (depth++ === 0) start = text.length;
      } else if (tag && tag[1] && depth > 0) {
        if (--depth === 0 && text.length > start) marks.push([start, text.length]);
      }
      continue;
    }
    text += decodeEntities(part);
  }
  // Tidy white space, moving the marks with the text.
  let out = '';
  const map: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    const space = /\s/.test(ch);
    if (space && (out === '' || out.endsWith(' '))) {
      map.push(out.length);
      continue;
    }
    map.push(out.length);
    out += space ? ' ' : ch;
  }
  map.push(out.length);
  const trimmedEnd = out.trimEnd().length;
  out = out.slice(0, trimmedEnd);
  const moved = marks
    .map(([a, b]): [number, number] => [Math.min(map[a]!, trimmedEnd), Math.min(map[b]!, trimmedEnd)])
    .map(([a, b]): [number, number] => {
      while (a < b && out[a] === ' ') a++;
      while (b > a && out[b - 1] === ' ') b--;
      return [a, b];
    })
    .filter(([a, b]) => b > a);
  return { text: out, marks: moved };
}

/** Plain text of a field. */
export const plainText = (html: string): string => fieldText(html).text;

/** The reading written as furigana in a field (`勉強[べんきょう]` → `べんきょう`), if any. */
export function furiganaReading(html: string): string | undefined {
  const parts: string[] = [];
  let found = false;
  const text = html.replace(/<[^>]*>/g, '');
  let last = 0;
  for (const m of text.matchAll(FURIGANA)) {
    if (!CJK.test(m[1]!)) continue;
    parts.push(text.slice(last, m.index).trim(), m[2]!);
    last = m.index! + m[0].length;
    found = true;
  }
  if (!found) return undefined;
  parts.push(text.slice(last).trim());
  return parts.join('').replace(/\s+/g, '') || undefined;
}

/** Media files a field refers to: images and sounds. */
export function fieldMedia(html: string): { images: string[]; sounds: string[] } {
  const images = [...html.matchAll(/<img[^>]*?src\s*=\s*["']?([^"'>\s]+)/gi)].map((m) => decodeEntities(m[1]!));
  const sounds = [...html.matchAll(/\[sound:([^\]]+)\]/g)].map((m) => m[1]!);
  return { images, sounds };
}

/** Where a word appears in a sentence, when it was not emphasised. */
export function findMarks(sentence: string, word: string): [number, number][] {
  if (!word) return [];
  const at = sentence.indexOf(word);
  if (at >= 0) return [[at, at + word.length]];
  const lower = sentence.toLowerCase().indexOf(word.toLowerCase());
  return lower >= 0 ? [[lower, lower + word.length]] : [];
}

const MIME: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  svg: 'image/svg+xml',
  bmp: 'image/bmp',
  mp3: 'audio/mpeg',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  opus: 'audio/ogg',
  wav: 'audio/wav',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  flac: 'audio/flac',
  webm: 'audio/webm',
};

export function mimeOf(name: string): string {
  return MIME[name.split('.').pop()?.toLowerCase() ?? ''] ?? 'application/octet-stream';
}

export function extensionOf(mime: string): string {
  const base = mime.split(';')[0]!.trim();
  if (base === 'image/jpeg') return 'jpg';
  if (base === 'audio/mpeg') return 'mp3';
  if (base === 'image/svg+xml') return 'svg';
  if (base === 'audio/mp4') return 'm4a';
  return base.split('/')[1] ?? 'bin';
}

export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

export function dataUrl(bytes: Uint8Array, mime: string): string {
  return `data:${mime};base64,${toBase64(bytes)}`;
}

/** The bytes and type of a `data:` URL. */
export function fromDataUrl(url: string): { bytes: Uint8Array; mime: string } | undefined {
  const m = /^data:([^;,]*)((?:;[^;,]*)*?)(;base64)?,(.*)$/s.exec(url);
  if (!m) return undefined;
  const mime = m[1] || 'application/octet-stream';
  if (!m[3]) return { bytes: new TextEncoder().encode(decodeURIComponent(m[4]!)), mime };
  const binary = atob(m[4]!);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return { bytes, mime };
}
