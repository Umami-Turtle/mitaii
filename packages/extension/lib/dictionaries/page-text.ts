/**
 * Finding the text under the pointer on an ordinary web page, for page lookup (DICT-14).
 *
 * The caret APIs give the text node and offset nearest the pointer; we check the pointer is really on
 * a character (they also answer for blank space past the end of a line). The word is then analysed in
 * its surroundings, not alone: German needs the clause for separable verbs, Japanese and Chinese need
 * the neighbouring characters to split words at all. Those surroundings are the text of the nearest
 * block (paragraph, list item, cell), across inline elements such as links and bold, without ruby
 * readings (furigana would otherwise run into the words).
 */

const INLINE = new Set([
  'A', 'ABBR', 'B', 'BDI', 'BDO', 'CITE', 'CODE', 'DATA', 'DFN', 'EM', 'FONT', 'I', 'INS', 'DEL', 'KBD', 'LABEL', 'MARK', 'Q',
  'RUBY', 'RB', 'S', 'SAMP', 'SMALL', 'SPAN', 'STRONG', 'SUB', 'SUP', 'TIME', 'U', 'VAR', 'WBR', 'BR',
]);
/** Text that is not part of the running text. */
const SKIP = new Set(['RT', 'RP', 'SCRIPT', 'STYLE', 'NOSCRIPT', 'TEXTAREA', 'INPUT', 'SELECT', 'OPTION', 'TEMPLATE']);

export interface Caret {
  node: Text;
  offset: number;
}

export interface TextWindow {
  /** The text to analyse. */
  text: string;
  /** Where the pointer is in `text`, in UTF-16 code units. */
  offset: number;
  /** The page range showing `text.slice(start, end)`, for highlighting and placing the popup. */
  range(start: number, end: number): Range | null;
  /** The text node and offset the window was built around, to tell whether the pointer moved to another word. */
  caret: Caret;
}

type CaretDocument = Document & {
  caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
  caretRangeFromPoint?: (x: number, y: number) => Range | null;
};

function skipped(node: Node, stop: Node | null): boolean {
  for (let el = node.parentElement; el && el !== stop; el = el.parentElement) if (SKIP.has(el.tagName)) return true;
  return false;
}

/** True when the pointer at (x, y) is over the character at `offset` of `node` (or the one before it). */
function onCharacter(node: Text, offset: number, x: number, y: number): number | undefined {
  const range = node.ownerDocument.createRange();
  for (const at of [offset, offset - 1]) {
    if (at < 0 || at >= node.data.length) continue;
    range.setStart(node, at);
    range.setEnd(node, at + 1);
    for (const r of range.getClientRects()) {
      if (x >= r.left - 1 && x <= r.right + 1 && y >= r.top - 1 && y <= r.bottom + 1) return at;
    }
  }
  return undefined;
}

/** The text node and character under the pointer, or null over anything else. */
export function caretAt(doc: Document, x: number, y: number): Caret | null {
  const d = doc as CaretDocument;
  let node: Node | undefined;
  let offset = 0;
  if (d.caretPositionFromPoint) {
    const p = d.caretPositionFromPoint(x, y);
    if (p) ({ offsetNode: node, offset } = p);
  } else if (d.caretRangeFromPoint) {
    const r = d.caretRangeFromPoint(x, y);
    if (r) ({ startContainer: node, startOffset: offset } = r);
  }
  if (!node || node.nodeType !== Node.TEXT_NODE || skipped(node, null)) return null;
  const at = onCharacter(node as Text, offset, x, y);
  if (at === undefined || /\s/.test((node as Text).data[at]!)) return null;
  return { node: node as Text, offset: at };
}

/** The nearest ancestor that is not an inline element: the paragraph the text runs in. */
function blockOf(node: Node): Node {
  let el = node.parentElement;
  while (el && INLINE.has(el.tagName) && el.parentElement) el = el.parentElement;
  return el ?? node;
}

/**
 * The text around a caret, at most `max` characters, with the caret's position in it.
 * Text nodes of the same block are joined; ruby readings and scripts are left out.
 */
export function textAround(caret: Caret, max = 600): TextWindow {
  const block = blockOf(caret.node);
  const doc = caret.node.ownerDocument;
  const segments: { node: Text; start: number }[] = [];
  let total = 0;
  let caretAbs = -1;
  const walker = doc.createTreeWalker(block, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
    if (n !== caret.node && skipped(n, block)) continue;
    if (n === caret.node) caretAbs = total + caret.offset;
    segments.push({ node: n, start: total });
    total += n.data.length;
    // A huge block (a whole page in one element): enough once well past the caret.
    if (caretAbs >= 0 && total > caretAbs + max) break;
  }
  if (caretAbs < 0) {
    segments.length = 0;
    segments.push({ node: caret.node, start: 0 });
    total = caret.node.data.length;
    caretAbs = caret.offset;
  }
  const full = segments.map((s) => s.node.data).join('');
  let from = Math.max(0, caretAbs - Math.floor(max / 2));
  const to = Math.min(full.length, from + max);
  from = Math.max(0, Math.min(from, to - max));
  // Start at a sentence or line start when there is one close by, so the analyser sees whole clauses.
  const head = full.slice(from, caretAbs);
  const cut = Math.max(head.lastIndexOf('. '), head.lastIndexOf('。'), head.lastIndexOf('\n'), head.lastIndexOf('! '), head.lastIndexOf('? '));
  if (from > 0 && cut > 0) from += cut + 1;

  const locate = (abs: number, end: boolean): { node: Text; offset: number } | null => {
    for (let i = segments.length - 1; i >= 0; i--) {
      const s = segments[i]!;
      if (abs > s.start || (abs === s.start && !end) || (abs === s.start && i === 0)) {
        return { node: s.node, offset: Math.min(abs - s.start, s.node.data.length) };
      }
    }
    return null;
  };
  return {
    text: full.slice(from, to),
    offset: caretAbs - from,
    caret,
    range(start, end) {
      const a = locate(from + start, false);
      const b = locate(from + end, true);
      if (!a || !b) return null;
      const range = doc.createRange();
      range.setStart(a.node, a.offset);
      range.setEnd(b.node, b.offset);
      return range;
    },
  };
}

/** True for places where pointing at text must not look anything up: form fields, editable text. */
export function isEditable(target: EventTarget | null): boolean {
  const el = target instanceof Element ? target : target instanceof Node ? target.parentElement : null;
  if (!el) return false;
  return Boolean(el.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]'));
}
