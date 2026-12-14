/**
 * Pieces of the word panel (lib/word-popup.ts) that show dictionary data: imported dictionaries,
 * pitch accent, the character breakdown, German noun grammar and frequency. Framework-free DOM, drawn
 * inside the overlay's (or the page lookup's) shadow root; styles are in lib/word-popup.css.
 */
import { pinyinMarks, type Entry, type Token } from '@mitaii/engine/view';
import { h, type Child } from '../dom.ts';
import { BAND_LABELS, frequencyBand, localOrdinal } from '../frequency.ts';
import { t } from '../i18n/core.ts';
import type { DictionaryHit, FreqValue, KanjiRow, Pitch } from './types.ts';
import { morae, pitchLevels } from './yomitan.ts';

/** Every word the panel shows, in the interface language (`dict.*`). */
export const PANEL_TEXT = {
  get pack() {
    return t('dict.pack');
  },
  get characters() {
    return t('dict.characters');
  },
  get note() {
    return t('dict.note');
  },
  get frequency() {
    return t('dict.frequency');
  },
  get pitch() {
    return t('dict.pitch');
  },
  formOf: (base: string, rules: string[]) => (rules.length ? t('dict.formOfRules', { base, rules: rules.join(', ') }) : t('dict.formOf', { base })),
  monolingual: (language: string) => t('dict.monolingual', { language }),
  rank: (ordinal: string) => t('dict.rank', { ordinal }),
  get rankFirst() {
    return t('dict.rankFirst');
  },
  get addNote() {
    return t('dict.addNote');
  },
  get editNote() {
    return t('dict.editNote');
  },
  get noteLabel() {
    return t('dict.noteLabel');
  },
  get noteHint() {
    return t('dict.noteHint');
  },
  get save() {
    return t('dict.save');
  },
  get cancel() {
    return t('dict.cancel');
  },
  get plural() {
    return t('dict.plural');
  },
  get genitive() {
    return t('dict.genitive');
  },
  get noPlural() {
    return t('dict.noPlural');
  },
  collapse: (title: string) => t('dict.collapse', { title }),
  expand: (title: string) => t('dict.expand', { title }),
  get examples() {
    return t('dict.examples');
  },
};

// ------------------------------------------------------------------ frequency

/** The band chip (DICT-07); bands and labels come from lib/frequency.ts, shared with the rest of the extension. */
export function bandChip(rank: number | undefined): HTMLElement | null {
  const band = frequencyBand(rank);
  return band ? h('span', `band ${band}`, BAND_LABELS[band]) : null;
}

/** The exact rank for the full panel: "the 412th most frequent word". */
export function rankText(rank: number): string {
  return rank === 1 ? PANEL_TEXT.rankFirst : PANEL_TEXT.rank(localOrdinal(rank));
}

// --------------------------------------------------------------- sense choice

/**
 * The sense the line uses: the token's own pick when the engine gives one, otherwise the sense whose
 * meaning the quick popup showed, otherwise the first.
 */
export function activeSense(token: Token, entry: Entry): number {
  const own = (token as Token & { sense?: number }).sense;
  if (typeof own === 'number' && own >= 0 && own < entry.senses.length) return own;
  const gloss = token.gloss?.trim().toLowerCase();
  if (gloss) {
    const at = entry.senses.findIndex((s) => {
      const joined = s.glosses.join('; ').toLowerCase();
      const first = s.glosses[0]?.toLowerCase() ?? '';
      return joined.startsWith(gloss) || (first !== '' && gloss.startsWith(first));
    });
    if (at >= 0) return at;
  }
  return 0;
}

// ------------------------------------------------------------ German grammar

const ARTICLE: Record<string, string> = { m: 'der', f: 'die', n: 'das' };
const GENITIVE_ARTICLE: Record<string, string> = { m: 'des', f: 'der', n: 'des' };

const one = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v[0] : v);

/** Gender, plural and genitive of a German noun, as a learner says them: "der Hund · die Hunde · des Hundes". */
export function nounGrammar(entry: Entry | undefined): { article?: string; gender?: string; plural?: string; genitive?: string } | undefined {
  const info = entry?.info;
  if (!info) return undefined;
  const gender = one(info.gender);
  const plural = one(info.plural);
  const genitive = one(info.genitive);
  const singularOnly = Boolean(info.singularOnly);
  if (!gender && !plural && !genitive && !singularOnly) return undefined;
  return {
    gender,
    article: gender ? ARTICLE[gender] : undefined,
    plural: plural === '-' || singularOnly ? PANEL_TEXT.noPlural : plural && `die ${plural}`,
    genitive: genitive && (gender ? `${GENITIVE_ARTICLE[gender]} ${genitive}` : genitive),
  };
}

/** The grammar line of the full panel; null when the entry has none. */
export function grammarLine(entry: Entry | undefined): HTMLElement | null {
  const g = nounGrammar(entry);
  if (!g || (!g.plural && !g.genitive)) return null;
  return h(
    'div',
    'grammar',
    g.plural && h('span', undefined, h('small', undefined, `${PANEL_TEXT.plural} `), g.plural),
    g.genitive && h('span', undefined, h('small', undefined, `${PANEL_TEXT.genitive} `), g.genitive),
  );
}

// ---------------------------------------------------------------- pitch accent

/** A reading with its pitch drawn: high morae over-lined, the drop marked ꜜ. */
export function pitchView(reading: string, pitch: Pitch): HTMLElement {
  const parts = morae(reading);
  const levels = pitchLevels(parts.length, pitch.position);
  const el = h('span', 'pitch');
  parts.forEach((mora, i) => {
    const high = levels[i] ?? false;
    const drop = high && levels[i + 1] === false;
    const cls = ['mora', high ? 'hi' : 'lo', drop ? 'drop' : '', pitch.nasal?.includes(i + 1) ? 'nasal' : '', pitch.devoice?.includes(i + 1) ? 'devoice' : ''].filter(Boolean).join(' ');
    el.append(h('span', cls, mora));
  });
  const label = typeof pitch.position === 'number' ? `[${pitch.position}]` : pitch.position;
  el.append(h('small', 'pitch-num', label));
  el.setAttribute('aria-label', t('dict.pitchLabel', { reading, pitch: label }));
  return el;
}

// ------------------------------------------------------- imported dictionaries

const freqText = (f: FreqValue) => f.display;

/** What one imported dictionary says, as the body of its section. */
export function hitBody(hit: DictionaryHit, lang: string): Node[] {
  const out: Node[] = [];
  for (const g of hit.terms) {
    const pitches = hit.pitches.filter((p) => p.term === g.term && (!g.reading || p.reading === g.reading)).flatMap((p) => p.pitches.map((pitch) => pitchView(p.reading, pitch)));
    out.push(
      h(
        'div',
        'hit',
        h('div', 'entry-head', h('b', undefined, g.term), g.reading && h('span', 'reading', lang === 'zh' ? pinyinMarks(g.reading) : g.reading), ...pitches, g.tags.length ? h('span', 'pos', g.tags.join(' ')) : null),
        g.formOf && h('div', 'facts', PANEL_TEXT.formOf(g.formOf.term, g.formOf.rules)),
        g.senses.length
          ? h('ol', undefined, ...g.senses.map((s) => h('li', undefined, s.glosses.length > 1 ? h('div', 'lines', ...s.glosses.map((line) => h('div', undefined, line))) : s.glosses[0] ?? '', s.tags.length ? h('small', undefined, ` ${s.tags.join(', ')}`) : null)))
          : null,
      ),
    );
  }
  // Pitch and frequency dictionaries have no definitions: their data is the whole section.
  if (!hit.terms.length) {
    for (const p of hit.pitches) out.push(h('div', 'meta-line', h('b', undefined, p.term), ' ', ...p.pitches.map((pitch) => pitchView(p.reading, pitch))));
  }
  if (hit.ipa.length) out.push(h('div', 'meta-line', ...dedupe(hit.ipa.map((i) => `/${i.ipa.replace(/^\/|\/$/g, '')}/`)).map((t) => h('span', 'ipa', t))));
  if (hit.freqs.length) {
    const shown = dedupe(hit.freqs.map((f) => (f.reading ? `${f.reading} ${freqText(f.freq)}` : freqText(f.freq)))).slice(0, 3);
    out.push(h('div', 'meta-line freq', h('small', undefined, `${PANEL_TEXT.frequency} `), shown.join(' · ')));
  }
  return out;
}

const dedupe = (list: string[]) => [...new Set(list)];

// -------------------------------------------------------- character breakdown

const HAN = /\p{Script=Han}/u;

/** The distinct characters of a word that get their own entry (kanji, hanzi), in order. */
export function hanCharacters(word: string): string[] {
  return [...new Set([...word].filter((c) => HAN.test(c)))];
}

/** One line per character: the character, its readings, and its meaning from the bundled pack and kanji dictionaries. */
export function charactersBody(chars: string[], lang: string, packEntries: Record<string, Entry[]>, kanji: KanjiRow[]): Node[] {
  return chars.map((c) => {
    const entry = packEntries[c]?.[0];
    const k = kanji.find((row) => row.char === c);
    const readings: Child[] = [];
    if (k?.onyomi.length) readings.push(h('span', 'on', k.onyomi.slice(0, 3).join('、')));
    if (k?.kunyomi.length) readings.push(h('span', 'kun', k.kunyomi.slice(0, 3).join('、')));
    if (!readings.length && entry?.reading) readings.push(h('span', 'reading', lang === 'zh' ? pinyinMarks(entry.reading) : entry.reading));
    const meaning = k?.meanings.slice(0, 4).join(', ') || entry?.senses[0]?.glosses.slice(0, 3).join('; ') || '';
    return h('div', 'char', h('span', 'char-glyph', c), h('div', 'char-info', h('div', 'char-readings', ...readings), meaning && h('div', 'char-meaning', meaning)));
  });
}
