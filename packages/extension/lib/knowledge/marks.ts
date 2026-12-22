/**
 * Extra marks on a word, shared by the subtitle overlay, the reader and the manga page (W54).
 *
 * - **Expressions as items (KNOW-16).** A multi-word expression ("auf jeden Fall") is its own item
 *   with its own state. Its words get a bracket under the whole span: `expr-start` on the first,
 *   `expr-end` on the last, and `expr-<state>` on each, so the bracket is drawn in the expression's
 *   own colour, and not at all once the expression is known (plain text means "you know this").
 * - **Due words (SRS-15).** A word whose flashcard is due today gets `due`: a small dot over it.
 * - **Grammar patterns (KNOW-17, W73).** With the grammar lens on, the words of a pattern not known yet
 *   get `gram`: a dotted line above (grammar/lens.ts).
 *
 * Framework-free and without the engine: it runs inside every video page.
 */
import type { KnowledgeState, Token } from '@mitaii/engine/view';
import { inGrammar } from './grammar/lens.ts'; // W73

/** The extra classes of the word token at `index` of a line. */
export function wordMarks(tokens: readonly Token[], index: number, stateOf: (key: string) => KnowledgeState | undefined, due?: ReadonlySet<string>): string[] {
  const token = tokens[index];
  if (!token) return [];
  const out: string[] = [];
  const e = token.expression;
  if (e) {
    out.push(`expr-${stateOf(e.itemKey) ?? 'new'}`);
    if (token.isWord) {
      // The first and last words inside the span (an expression may start or end with punctuation).
      const inside = (t: Token) => t.isWord && t.expression?.start === e.start && t.expression.end === e.end;
      if (!tokens.slice(0, index).some(inside)) out.push('expr-start');
      if (!tokens.slice(index + 1).some(inside)) out.push('expr-end');
    }
  }
  if (due && token.isWord && token.itemKey && due.has(token.itemKey)) out.push('due');
  if (token.isWord && inGrammar(tokens, index)) out.push('gram'); // W73 (KNOW-17)
  return out;
}

/** The state class of the expression a gap between words belongs to ("auf_jeden"), for the bracket. */
export function gapMarks(tokens: readonly Token[], index: number, stateOf: (key: string) => KnowledgeState | undefined): string[] {
  const e = tokens[index - 1]?.expression;
  return e ? [`expr-${stateOf(e.itemKey) ?? 'new'}`] : [];
}

/** The item keys of a line's expressions, to ask their states for (the analysis gives the words'). */
export function expressionKeys(tokens: readonly Token[]): string[] {
  const keys = new Set<string>();
  for (const t of tokens) if (t.expression?.itemKey) keys.add(t.expression.itemKey);
  return [...keys];
}

/**
 * The bracket and the dot (`marks.css`): a thin line under the span with short upturned ends, in the
 * colour of the expression's state, none once it is known; the overlay adds it to its shadow root,
 * the reader and manga pages import the file. `--expr-plain`, `--expr-unknown`, `--expr-learning`
 * and `--due-dot` may be set by the page.
 */
export { default as MARKS_CSS } from './marks.css?inline';
