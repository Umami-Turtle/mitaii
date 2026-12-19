/**
 * Plain text and Markdown into HTML for the reader (READ-03). Small on purpose: the HTML it writes is
 * passed through the sanitiser (sanitize.ts) like any other, so it only has to be well formed, not safe.
 *
 * Markdown: ATX headings, paragraphs, block quotes, lists (one level, plus nesting by indentation as
 * flat items), fenced code, rules, emphasis, strong, strike, code spans, links (kept as text),
 * pictures, hard breaks; inline HTML tags such as `<ruby>` pass through to the sanitiser.
 *
 * Both understand the furigana marks of Japanese web novels and Aozora Bunko: `｜漢字《かんじ》` and
 * `漢字《かんじ》` (the kanji just before the reading), written as `<ruby>` (READ-18).
 */

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
export const escapeHtml = (text: string) => text.replace(/[&<>"]/g, (c) => ESCAPES[c]!);

/** Characters of scripts written without spaces: lines of such text join without one. */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}　-〿＀-￯]/u;

/** Joins wrapped lines of one paragraph: with a space, or none between Japanese or Chinese characters. */
export function joinLines(lines: string[]): string {
  let out = '';
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (!out) out = line;
    else out += UNSPACED.test(out.at(-1)!) && UNSPACED.test(line[0]!) ? line : ` ${line}`;
  }
  return out;
}

/**
 * Aozora-style furigana in already escaped text: `｜base《reading》` (or `|base《reading》`), and
 * `漢字《かんじ》` where the base is the run of kanji just before the reading.
 */
export function aozoraRuby(escaped: string): string {
  return escaped
    .replace(/[｜|]([^｜|《》\n]{1,30})《([^《》\n]{1,30})》/g, (_, base: string, reading: string) => `<ruby>${base}<rt>${reading}</rt></ruby>`)
    .replace(/([\p{Script=Han}々〆ヶ]{1,20})《([^《》\n]{1,30})》/gu, (_, base: string, reading: string) => `<ruby>${base}<rt>${reading}</rt></ruby>`);
}

/**
 * Plain text into paragraphs. Text with blank lines between paragraphs (most pasted prose, hard-wrapped
 * books) keeps them and joins the lines inside; text without blank lines (one paragraph per line, as
 * Japanese and Chinese novels are often written) makes each line a paragraph.
 */
export function textToHtml(text: string): string {
  const normalized = text.replace(/\r\n?/g, '\n').replace(/^﻿/, '');
  const blocks = normalized.split(/\n[ \t　]*\n+/);
  const paragraphs = blocks.length > 1 ? blocks.map((b) => joinLines(b.split('\n'))) : normalized.split('\n').map((l) => l.trim());
  return paragraphs
    .filter((p) => p.length > 0)
    .map((p) => `<p>${aozoraRuby(escapeHtml(p))}</p>`)
    .join('\n');
}

// ------------------------------------------------------------------ Markdown

/** Escapes text but lets HTML tags through (the sanitiser decides what stays). */
function escapeKeepingTags(text: string): string {
  return text.replace(/&(?![a-zA-Z]+;|#\d+;|#x[0-9a-fA-F]+;)/g, '&amp;').replace(/<(?!\/?[a-zA-Z][^<>]*>)/g, '&lt;');
}

/** Inline Markdown in one paragraph's text. */
export function inline(source: string): string {
  const codes: string[] = [];
  // Code spans first, so nothing inside them is touched.
  let text = source.replace(/(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)/g, (_, _ticks: string, code: string) => {
    codes.push(`<code>${escapeHtml(code.trim())}</code>`);
    return `\u0000${codes.length - 1}\u0000`;
  });
  text = escapeKeepingTags(text);
  text = text
    .replace(/!\[([^\]]*)\]\(\s*([^)\s]+)(?:\s+"[^"]*")?\s*\)/g, (_, alt: string, src: string) => `<img alt="${alt.replace(/"/g, '&quot;')}" src="${src.replace(/"/g, '%22')}">`)
    .replace(/\[([^\]]+)\]\(\s*([^)\s]+)(?:\s+"[^"]*")?\s*\)/g, (_, label: string, href: string) => `<a href="${href.replace(/"/g, '%22')}">${label}</a>`)
    .replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, '<strong>$2</strong>')
    .replace(/(^|[^\p{L}\p{N}_*])\*(?=\S)([^*]*?\S)\*/gu, '$1<em>$2</em>')
    .replace(/(^|[^\p{L}\p{N}_])_(?=\S)([^_]*?\S)_(?![\p{L}\p{N}])/gu, '$1<em>$2</em>')
    .replace(/~~(?=\S)([\s\S]*?\S)~~/g, '<del>$1</del>')
    .replace(/(?: {2,}|\\)\n/g, '<br>\n');
  text = aozoraRuby(text);
  return text.replace(/\u0000(\d+)\u0000/g, (_, i: string) => codes[Number(i)]!);
}

const HEADING = /^(#{1,6})[ \t]+(.*?)[ \t]*#*[ \t]*$/;
const RULE = /^[ \t]{0,3}([-*_])([ \t]*\1){2,}[ \t]*$/;
const FENCE = /^[ \t]{0,3}(```|~~~)/;
const QUOTE = /^[ \t]{0,3}>[ \t]?/;
const BULLET = /^([ \t]*)([-*+])[ \t]+(.*)$/;
const NUMBERED = /^([ \t]*)(\d{1,9})[.)][ \t]+(.*)$/;

/** Markdown into HTML. */
export function markdownToHtml(source: string): string {
  const lines = source.replace(/\r\n?/g, '\n').replace(/^﻿/, '').split('\n');
  const out: string[] = [];
  let paragraph: string[] = [];
  const flush = () => {
    if (paragraph.length) out.push(`<p>${inline(joinParagraph(paragraph))}</p>`);
    paragraph = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (!line.trim()) {
      flush();
      continue;
    }
    const fence = FENCE.exec(line);
    if (fence) {
      flush();
      const code: string[] = [];
      for (i++; i < lines.length && !lines[i]!.trimStart().startsWith(fence[1]!); i++) code.push(lines[i]!);
      out.push(`<pre><code>${escapeHtml(code.join('\n'))}</code></pre>`);
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      flush();
      out.push(`<h${heading[1]!.length}>${inline(heading[2]!)}</h${heading[1]!.length}>`);
      continue;
    }
    // Setext headings: a line of = or - under a paragraph line.
    if (paragraph.length === 1 && /^[ \t]*(=+|-+)[ \t]*$/.test(line)) {
      const level = line.trim()[0] === '=' ? 1 : 2;
      out.push(`<h${level}>${inline(paragraph[0]!)}</h${level}>`);
      paragraph = [];
      continue;
    }
    if (RULE.test(line)) {
      flush();
      out.push('<hr>');
      continue;
    }
    if (QUOTE.test(line)) {
      flush();
      const quoted: string[] = [];
      for (; i < lines.length && QUOTE.test(lines[i]!); i++) quoted.push(lines[i]!.replace(QUOTE, ''));
      i--;
      out.push(`<blockquote>${markdownToHtml(quoted.join('\n'))}</blockquote>`);
      continue;
    }
    const bullet = BULLET.exec(line);
    const numbered = NUMBERED.exec(line);
    if (bullet || numbered) {
      flush();
      const ordered = Boolean(numbered && !bullet);
      const items: string[][] = [];
      for (; i < lines.length; i++) {
        const l = lines[i]!;
        const item = ordered ? NUMBERED.exec(l) : BULLET.exec(l);
        if (item) items.push([item[3]!]);
        else if (l.trim() && /^[ \t]+/.test(l) && items.length) items.at(-1)!.push(l.replace(BULLET, '$3').replace(NUMBERED, '$3'));
        else break;
      }
      i--;
      const tag = ordered ? 'ol' : 'ul';
      out.push(`<${tag}>${items.map((it) => `<li>${inline(joinParagraph(it))}</li>`).join('')}</${tag}>`);
      continue;
    }
    paragraph.push(line);
  }
  flush();
  return out.join('\n');
}

/** A paragraph's lines joined, keeping hard breaks (two trailing spaces or a backslash). */
function joinParagraph(lines: string[]): string {
  let out = '';
  for (let k = 0; k < lines.length; k++) {
    const line = lines[k]!;
    const hard = / {2,}$/.test(line) || /\\$/.test(line);
    const body = line.replace(/\\$/, '').trim();
    if (!out) out = body;
    else if (out.endsWith('\n')) out += body;
    else out = joinLines([out, body]);
    if (hard && k < lines.length - 1) out += '  \n';
  }
  return out;
}
