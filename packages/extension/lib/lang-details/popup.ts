/**
 * Language details in the word popup (W37): a German verb's principal parts and auxiliary (LANG-25),
 * a Chinese noun's measure words (LANG-56), a Chinese word's tones as said (LANG-53), and what kind
 * of name a Japanese name is (LANG-38). The facts come from the pack (`Entry.info`) and the analysis
 * (`Token.spoken`); packs from before wave 7 have none of them, and nothing is shown.
 *
 * Framework-free: the popup is drawn inside video pages.
 */
import { pinyinMarks, type Entry, type Token } from '@mitaii/engine/view';
import { h } from '../dom.ts';
import { t } from '../i18n/core.ts';
import { activeSense } from '../dictionaries/render.ts';
import { governs, governsChip } from './depth.ts'; // W57 (LANG-24)

/** Facts this module shows, so the panel's list of other facts leaves them out. */
export const DETAIL_FACTS = ['present3', 'past', 'participle', 'auxiliary', 'conjugation', 'measure'] as const;

function list(value: string | string[] | undefined): string[] {
  if (value === undefined) return [];
  return Array.isArray(value) ? value : [value];
}

/** The auxiliary's form in the perfect: "ist" for sein, "hat" for haben. */
const PERFECT: Record<string, string> = { sein: 'ist', haben: 'hat' };

export interface VerbForms {
  present3?: string;
  past?: string;
  participle?: string;
  /** "haben", "sein", or both. */
  auxiliary: string[];
  /** "strong", "weak", "mixed", "irregular"; two when the verb has both sets of forms. */
  conjugation: string[];
}

/** A German verb's principal parts from its entry; undefined for other entries. */
export function verbForms(entry: Entry | undefined): VerbForms | undefined {
  const info = entry?.info;
  if (!info || !entry.pos.includes('verb')) return undefined;
  const one = (k: string) => list(info[k])[0];
  const forms: VerbForms = {
    present3: one('present3'),
    past: one('past'),
    participle: one('participle'),
    auxiliary: list(info.auxiliary).filter((a) => a in PERFECT),
    conjugation: list(info.conjugation),
  };
  return forms.past || forms.participle || forms.auxiliary.length ? forms : undefined;
}

/** "ist gegangen", "hat/ist gefahren": the participle with its auxiliary. */
export function perfectForm(forms: VerbForms): string | undefined {
  if (!forms.participle) return undefined;
  const aux = forms.auxiliary.map((a) => PERFECT[a]).filter(Boolean);
  return aux.length ? `${aux.join('/')} ${forms.participle}` : forms.participle;
}

/** "geht · ging · ist gegangen": present (third person), past, perfect. */
export function principalParts(forms: VerbForms): string {
  return [forms.present3, forms.past, perfectForm(forms)].filter(Boolean).join(' · ');
}

/** "strong verb", "mixed verb"… in the learner's language. */
export function conjugationLabel(forms: VerbForms): string | undefined {
  const c = forms.conjugation;
  if (c.includes('strong') && c.includes('weak')) return t('langDetails.conjugation.both');
  switch (c[0]) {
    case 'strong':
      return t('langDetails.conjugation.strong');
    case 'weak':
      return t('langDetails.conjugation.weak');
    case 'mixed':
      return t('langDetails.conjugation.mixed');
    case 'irregular':
      return t('langDetails.conjugation.irregular');
    default:
      return undefined;
  }
}

/** A Chinese noun's measure words with tone-marked pinyin: [["本", "běn"], …]. */
export function measureWords(entry: Entry | undefined): [word: string, pinyin: string][] {
  return list(entry?.info?.measure).flatMap((m) => {
    const match = /^(.+)\[(.+)\]$/u.exec(m);
    return match ? [[match[1]!, pinyinMarks(match[2]!)] as [string, string]] : [];
  });
}

/** The kinds of name a JMnedict entry gives ("family name", "place name"), in the learner's language. */
export function nameKinds(entry: Entry | undefined): string[] {
  if (!entry?.pos.includes('name')) return [];
  const kinds = new Set(entry.senses.flatMap((s) => s.tags ?? []));
  const labels: string[] = [];
  for (const kind of ['surname', 'given', 'masc', 'fem', 'place'] as const) {
    if (kinds.has(kind)) labels.push(t(`langDetails.name.${kind}`));
  }
  return labels;
}

/**
 * Short pieces for the quick popup's first line: a verb's principal parts, a noun's first measure
 * word, the reading as said. Empty when the entry has none of them.
 */
export function quickDetails(token: Token, best: Entry | undefined): HTMLElement[] {
  const out: HTMLElement[] = [];
  const verb = verbForms(best);
  if (verb) {
    const parts = [verb.past, perfectForm(verb)].filter(Boolean).join(' · ');
    if (parts) out.push(h('span', 'forms verb-forms', parts));
  }
  // W57 (LANG-24): the case or preposition the meaning shown takes: "auf + acc.".
  const gov = best ? governsChip(governs(best.senses[activeSense(token, best)]?.tags)) : null;
  if (gov) out.push(gov);
  const [measure] = measureWords(best);
  if (measure) out.push(h('span', 'forms measure', `${measure[0]} ${measure[1]}`));
  if (token.spoken) out.push(h('span', 'forms spoken', t('langDetails.said', { reading: token.spoken })));
  return out;
}

/** The full panel's lines for these details, after the noun grammar line. */
export function detailLines(token: Token, best: Entry | undefined): HTMLElement[] {
  const out: HTMLElement[] = [];
  const verb = verbForms(best);
  if (verb) {
    const label = conjugationLabel(verb);
    out.push(
      h('div', 'grammar verb', h('span', undefined, h('small', undefined, `${t('langDetails.forms')} `), principalParts(verb)), label ? h('span', undefined, h('small', undefined, label)) : null),
    );
  }
  // W57 (LANG-24): "takes auf + accusative", for the meaning the line uses.
  const gov = best ? governsChip(governs(best.senses[activeSense(token, best)]?.tags), true) : null;
  if (gov) out.push(h('div', 'grammar governs-line', h('small', undefined, `${t('depth.governsLabel')} `), gov));
  const measures = measureWords(best);
  if (measures.length) {
    out.push(
      h(
        'div',
        'grammar measure',
        h('small', undefined, `${t('langDetails.measure', { count: measures.length })} `),
        ...measures.map(([word, pinyin]) => h('span', 'measure-word', word, h('small', undefined, ` ${pinyin}`))),
      ),
    );
  }
  if (token.spoken) out.push(h('div', 'grammar spoken', h('span', undefined, h('small', undefined, `${t('langDetails.saidLabel')} `), token.spoken)));
  const names = nameKinds(best);
  if (names.length) out.push(h('div', 'grammar name-kind', ...names.map((n) => h('span', undefined, n))));
  return out;
}
