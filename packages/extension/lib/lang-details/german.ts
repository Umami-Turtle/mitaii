/**
 * W60: the word panel's lines about German words. Framework-free: the panel is drawn inside video pages.
 *
 * - KNOW-15: other words written the same (*die Bank*, *der See* and *die See*), and a plain note when the
 *   line does not show which is meant;
 * - LANG-26, LANG-39: the ordinary writing of an old, Swiss or spoken form (*daß*, *aufm*);
 * - DICT-22: the phrase a noun and a verb of the line make together, and words often said with the word;
 * - KNOW-21: a clear cognate, or a warning about a word that only looks English;
 * - DICT-23: words it is easily confused with, behind one button.
 */
import type { Entry, Token } from '@mitaii/engine/view';
import { nounGrammar } from '../dictionaries/render.ts';
import { splitUsage } from '../dictionaries/usage-tags.ts';
import { h, type Child } from '../dom.ts';
import { getLocale, t } from '../i18n/core.ts';
import { callModule } from '../modules/types.ts';
import type { GermanFacts } from './german-facts.ts';

export type { GermanFacts } from './german-facts.ts';

export const loadGermanFacts = (lang: string, key: string) => callModule<GermanFacts>({ type: 'german:facts', lang, key });

const inGerman = () => getLocale().startsWith('de');

/** Text of the learned language inside the learner's own sentence. */
function de(text: string, className?: string): HTMLElement {
  const el = h('span', className, text);
  el.lang = 'de';
  return el;
}

/** A translated sentence with elements in its places: `fill((v) => t('…', { word: v }), node)`. */
function fill(template: (place: string) => string, ...nodes: Child[]): Child[] {
  return template('\u0000').split('\u0000').flatMap((part, i): Child[] => (i ? [...nodes, part] : [part]));
}

/** An entry's first meaning without the notes in its brackets, where that still tells it from the other word. */
function shortGloss(e: Entry, other: Entry): string {
  const plain = (x: Entry) => (x.senses[0]?.glosses[0] ?? '').replace(/\s*\([^()]*\)/g, '').trim();
  return plain(e) && plain(e) !== plain(other) ? plain(e) : (e.senses[0]?.glosses[0] ?? '');
}

/** Nobody uses the word any more (*die Gift*, a gift): not worth a line unless the sentence could mean it. */
const gone = (e: Entry) => e.senses.length > 0 && e.senses.every((s) => splitUsage(s.tags).usage.some((k) => k === 'obsolete' || k === 'archaic'));

/** The other entries written like the best one, with the same part of speech: words of their own (KNOW-15). */
export function writtenAlike(token: Token, best: Entry | undefined, entries: readonly Entry[]): Entry[] {
  if (!token.homograph || !best) return [];
  return entries.filter((e) => e.id !== best.id && e.headword === best.headword && e.pos[0] === best.pos[0]);
}

/** "die See (sea)", "die Bank, Banken (bank)": enough to tell the word from its twin. */
function twin(e: Entry, best: Entry): HTMLElement {
  const g = nounGrammar(e);
  const same = g?.article === nounGrammar(best)?.article;
  const past = e.info?.past;
  const extra = g ? (same && g.plural ? `, ${g.plural}` : '') : past ? `, ${[past].flat()[0]}` : '';
  const gloss = shortGloss(e, best);
  return h('span', 'de-twin', de(`${g?.article ? `${g.article} ` : ''}${e.headword}${extra}`, 'de-word'), gloss && ` (${gloss})`);
}

/** KNOW-15: "Written the same: …", or that the line does not tell. */
export function twinLine(token: Token, best: Entry | undefined, entries: readonly Entry[]): HTMLElement | null {
  const others = writtenAlike(token, best, entries).filter((e) => token.homograph === 'unsure' || !gone(e));
  if (!others.length) return null;
  const list = others.slice(0, 3).flatMap((e, i): Child[] => [i > 0 && ' · ', twin(e, best!)]);
  const unsure = token.homograph === 'unsure';
  return h('div', `de-note de-twins${unsure ? ' unsure' : ''}`, ...fill((words) => t(unsure ? 'german.unsure' : 'german.alsoWritten', { words }), ...list));
}

/** LANG-26, LANG-39: "short for auf dem", "old spelling of dass". */
export function writtenLine(token: Token): HTMLElement | null {
  const w = token.written;
  if (w?.kind !== 'short' && w?.kind !== 'old' && w?.kind !== 'swiss' && w?.kind !== 'umlaut') return null;
  const { kind } = w;
  return h('div', 'de-note de-written', ...fill((word) => t(`german.written.${kind}`, { word }), de(w.word, 'de-word')));
}

/** DICT-22: "phrase here: eine Entscheidung treffen = to make a decision". */
export function phraseLine(token: Token): HTMLElement | null {
  const p = token.partner;
  if (!p) return null;
  return h('div', 'de-note de-phrase', h('small', undefined, `${t('german.phrase')} `), de(p.phrase, 'de-word'), ' = ', inGerman() ? de(p.plain) : p.gloss);
}

/** One line for the quick popup: only what changes how the line is read. */
export function quickGerman(token: Token, best: Entry | undefined, entries: readonly Entry[]): HTMLElement | null {
  return writtenLine(token) ?? phraseLine(token) ?? (token.homograph === 'unsure' ? twinLine(token, best, entries) : null);
}

/** The full panel's lines; `open` says whether the easily confused words are unfolded. */
export function germanLines(token: Token, best: Entry | undefined, entries: readonly Entry[], facts: GermanFacts | undefined, open: boolean, toggle: () => void): HTMLElement[] {
  const out = [twinLine(token, best, entries), writtenLine(token), phraseLine(token)];
  if (facts?.falseFriend) {
    const { english, german } = facts.falseFriend;
    out.push(h('div', 'de-note de-false', ...fill((g) => t('german.falseFriend', { english, german: g }), de(german, 'de-word'))));
  } else if (facts?.cognate) {
    out.push(h('div', 'de-note de-cognate', t('german.cognate', { word: facts.cognate })));
  }
  if (facts?.together.length) {
    out.push(h('div', 'de-note de-together', h('small', undefined, `${t('german.together')} `), ...facts.together.flatMap((said, i): Child[] => [i > 0 && ' · ', de(said, 'de-word')])));
  }
  if (facts?.confused.length) {
    const names = [...new Set(facts.confused.flatMap((c) => c.words.map((w) => w.headword)))].join(', ');
    const button = h('button', 'text-button de-confused-open', `${t('german.confused')} `, de(names));
    button.type = 'button';
    button.setAttribute('aria-expanded', String(open));
    button.addEventListener('click', toggle);
    out.push(h('div', 'de-note de-confused', button, open ? confusedList(best, facts) : null));
  }
  return out.filter((e): e is HTMLElement => Boolean(e));
}

const ARTICLES: Record<string, string> = { m: 'der', f: 'die', n: 'das' };

/** The word and those it is mixed up with side by side, and the difference where one is written down. */
function confusedList(best: Entry | undefined, facts: GermanFacts): HTMLElement {
  const row = (gender: string | undefined, word: string, gloss: string) => h('div', 'de-side', de(`${gender && ARTICLES[gender] ? `${ARTICLES[gender]} ` : ''}${word}`, 'de-word'), h('span', undefined, gloss));
  const own = best && row(nounGrammar(best)?.gender, best.headword, best.senses[0]?.glosses.slice(0, 2).join('; ') ?? '');
  const seen = new Set<string>();
  const others = facts.confused.flatMap((c) => c.words).filter((w) => !seen.has(w.key) && seen.add(w.key));
  const notes = facts.confused.map((c) => (inGerman() ? c.noteDe : c.noteEn)).filter(Boolean);
  return h('div', 'de-sides', own, ...others.map((w) => row(w.gender, w.headword, w.gloss)), ...notes.map((n) => h('div', 'de-difference', n)));
}
