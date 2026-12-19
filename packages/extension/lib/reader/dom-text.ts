/**
 * The reader's text as paragraphs ("blocks"): which elements are read as one line by the analyser,
 * their text without ruby readings, and where each character of that text is in the page.
 * Works on any DOM (the page, or jsdom in tests).
 */

/** Elements laid out as blocks. A block with no block inside it is one paragraph for the analyser. */
export const BLOCK_TAGS = new Set([
  'P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'PRE', 'FIGURE', 'FIGCAPTION', 'HR', 'TABLE', 'THEAD', 'TBODY',
  'TFOOT', 'TR', 'TD', 'TH', 'CAPTION', 'DIV', 'SECTION', 'ARTICLE', 'HEADER', 'FOOTER', 'ASIDE', 'MAIN', 'DL', 'DT', 'DD',
]);
/** Text that is not part of the running text: ruby readings, and the description of a picture not shown. */
const SKIP_TAGS = new Set(['RT', 'RP']);

export const isBlock = (node: Node): node is Element => node.nodeType === 1 && BLOCK_TAGS.has((node as Element).tagName.toUpperCase());

function skipped(node: Node, stop: Node): boolean {
  for (let el = node.parentElement; el && el !== stop; el = el.parentElement) {
    if (SKIP_TAGS.has(el.tagName.toUpperCase()) || el.hasAttribute('data-missing-picture')) return true;
  }
  return false;
}

/**
 * Wraps text and inline elements that sit next to blocks into paragraphs of their own, so every piece
 * of text belongs to exactly one block ("text <p>more</p>" in a `<div>` becomes two paragraphs).
 */
export function normalizeBlocks(root: Element): void {
  const doc = root.ownerDocument;
  const visit = (el: Element) => {
    const children = [...el.childNodes];
    const hasBlock = children.some(isBlock);
    if (hasBlock || el === root) {
      let run: Node[] = [];
      const flush = (before: Node | null) => {
        if (run.some((n) => (n.nodeType === 3 ? (n as Text).data.trim() : n.nodeType === 1))) {
          const p = doc.createElement('p');
          el.insertBefore(p, before);
          p.append(...run);
        }
        run = [];
      };
      for (const child of children) {
        if (isBlock(child)) {
          flush(child);
          visit(child);
        } else if (child.nodeType === 3 || child.nodeType === 1) run.push(child);
      }
      flush(null);
    }
  };
  visit(root);
}

/** The paragraphs of a tree in reading order: blocks with no block inside, holding text or a picture. */
export function leafBlocks(root: Element): HTMLElement[] {
  const out: HTMLElement[] = [];
  const visit = (el: Element) => {
    let inner = false;
    for (const child of el.children) {
      if (isBlock(child)) {
        inner = true;
        visit(child);
      }
    }
    if (!inner && el !== root && ((el.textContent ?? '').trim() || el.getElementsByTagName('img').length)) out.push(el as HTMLElement);
  };
  visit(root);
  return out;
}

export interface Segment {
  node: Text;
  /** Offset of the node's first character in the block's text. */
  start: number;
}

export interface BlockText {
  text: string;
  segments: Segment[];
}

/** A block's running text (without ruby readings) and the text nodes it is made of. */
export function blockText(block: Element): BlockText {
  const segments: Segment[] = [];
  let text = '';
  // Text and line breaks: a <br> reads as a line break, so the words on either side stay apart.
  const walker = block.ownerDocument.createTreeWalker(block, 1 | 4 /* NodeFilter.SHOW_ELEMENT | SHOW_TEXT */);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n.nodeType === 1) {
      if ((n as Element).tagName.toUpperCase() === 'BR' && !skipped(n, block)) text += '\n';
      continue;
    }
    if (skipped(n, block)) continue;
    segments.push({ node: n as Text, start: text.length });
    text += (n as Text).data;
  }
  return { text, segments };
}

/** Characters that count as read: letters, digits and punctuation, not spaces. */
export function countChars(text: string): number {
  let n = 0;
  for (const ch of text) if (!/\s/.test(ch)) n++;
  return n;
}

/** Words in a text: runs of letters for spaced scripts; each Han or kana character counts as one for others. */
export function countWords(text: string, lang: string): number {
  if (/^(ja|zh|yue|th|lo|km|my)(-|$)/i.test(lang)) return countChars(text.replace(/[\p{P}\p{S}]/gu, ''));
  return (text.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) ?? []).length;
}

export interface RubySpan {
  /** Offsets of the base text in the block's text. */
  start: number;
  end: number;
  /** The reading written over it. */
  reading: string;
}

/** Furigana in a block (READ-18): each `<ruby>`'s base text, by offset, with its reading. */
export function rubySpans(block: Element, text: BlockText = blockText(block)): RubySpan[] {
  const out: RubySpan[] = [];
  for (const ruby of block.getElementsByTagName('ruby')) {
    // Readings mitaii itself writes over new words are not the text's own furigana.
    if (ruby.hasAttribute('data-gen')) continue;
    const reading = [...ruby.getElementsByTagName('rt')].map((rt) => rt.textContent ?? '').join('').trim();
    if (!reading) continue;
    const inside = text.segments.filter((s) => ruby.contains(s.node));
    if (!inside.length) continue;
    const first = inside[0]!;
    const last = inside.at(-1)!;
    out.push({ start: first.start, end: last.start + last.node.data.length, reading });
  }
  return out;
}
