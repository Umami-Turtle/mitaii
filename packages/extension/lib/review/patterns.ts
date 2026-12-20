/**
 * SRS-27: grammar-pattern cards. From a real line the learner marks a span as a pattern
 * (～てしまう, "es gibt", 把…); the card shows the line with the pattern highlighted and asks what
 * it means or does. Later lines with the same pattern join the card as more scenes, so it rotates
 * through them like a word (SRS-08).
 *
 * Patterns are found by the engine's analysis, not by text: each word, and each piece of a
 * conjugated word (食べて = 食べ + the て form), is a unit keyed by its dictionary form, or by what it
 * does when it is an ending ("te-form", "past"). A pattern is the units of the marked span, without
 * endings after its last word (marking てしまった keeps "て form + しまう", not the past). A line has
 * the pattern when those units appear in order with at most `MAX_GAP` other words between two of
 * them, so "es gibt" is found in "Es gab nichts" and てしまう in 忘れてしまう.
 *
 * Pure functions over the engine's tokens, so they are tested without WebAssembly.
 */
import type { Token } from '@mitaii/engine';

/** Words allowed between two units of a pattern. */
export const MAX_GAP = 2;

export interface GrammarPattern {
  /** The pattern as the learner marked it, for showing ("てしまった" or what they named it). */
  text: string;
  /** The units to find, in order: a dictionary form, or `#label` for an ending. */
  units: string[];
}

interface Unit {
  key: string;
  /** UTF-16 offsets into the line. */
  start: number;
  end: number;
  /** An ending (te-form, past…) rather than a word. */
  ending: boolean;
}

const fold = (text: string) => text.normalize('NFKC').toLowerCase();

/** The line as units: words, and the pieces of conjugated words. */
export function units(tokens: readonly Token[]): Unit[] {
  const out: Unit[] = [];
  for (const token of tokens) {
    if (!token.isWord) continue;
    if (token.parts?.length && token.parts.map((p) => p.text).join('') === token.text) {
      let at = token.start;
      for (const part of token.parts) {
        const end = at + part.text.length;
        const ending = !part.lemma && Boolean(part.label);
        out.push({ key: ending ? `#${part.label}` : fold(part.lemma ?? part.text), start: at, end, ending });
        at = end;
      }
      continue;
    }
    out.push({ key: fold(token.lemma ?? token.text), start: token.start, end: token.end, ending: false });
  }
  return out;
}

/** The pattern the learner marked: the units inside `[start, end)` of the analysed line. */
export function patternFrom(tokens: readonly Token[], line: string, start: number, end: number): GrammarPattern | undefined {
  const inside = units(tokens).filter((u) => u.end > start && u.start < end);
  while (inside.length > 1 && inside.at(-1)!.ending) inside.pop();
  if (!inside.length || inside.every((u) => u.ending)) return undefined;
  return { text: line.slice(start, end).trim(), units: inside.map((u) => u.key) };
}

/** Where the pattern is in an analysed line, as marks (one range from its first to its last unit), or undefined. */
export function findPattern(pattern: Pick<GrammarPattern, 'units'>, tokens: readonly Token[]): [number, number][] | undefined {
  if (!pattern.units.length) return undefined;
  const line = units(tokens);
  for (let first = 0; first < line.length; first++) {
    if (line[first]!.key !== pattern.units[0]) continue;
    const hits = [line[first]!];
    let at = first;
    for (const key of pattern.units.slice(1)) {
      let found = -1;
      for (let next = at + 1; next < line.length && next <= at + 1 + MAX_GAP; next++) {
        if (line[next]!.key === key) {
          found = next;
          break;
        }
      }
      if (found < 0) break;
      hits.push(line[found]!);
      at = found;
    }
    if (hits.length === pattern.units.length) return hits.map((u) => [u.start, u.end] as [number, number]).reduce<[number, number][]>(merge, []);
  }
  return undefined;
}

/** Adjacent ranges joined, so "てしまう" is one mark and "es … gibt" two. */
function merge(out: [number, number][], range: [number, number]): [number, number][] {
  const last = out.at(-1);
  if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]);
  else out.push([...range]);
  return out;
}

/** A pattern card's id: one card per pattern and language. */
export function patternCardId(lang: string, pattern: Pick<GrammarPattern, 'units'>): string {
  return `p:${lang}:${pattern.units.join(' ')}`;
}
