/**
 * W73 (KNOW-17): the grammar patterns mitaii knows by itself, for the grammar lens: a small set per
 * language that a learner meets all the time, found by the engine's analysis of a line (dictionary forms,
 * parts of speech and the endings of conjugated words), never by a search in the text. What each means is
 * in the interface languages (`lens.<lang>.<id>`, lib/i18n/en/grammarLens.ts).
 *
 * The list is our own choice of common patterns (**Assumed** useful); how often each is found wrongly was
 * looked at on the example sentences of the packs (test/w73-lens.test.ts keeps the cases). A pattern that
 * could not be told apart reliably is not here (German relative clauses, のに, 是…的).
 *
 * Pure and small: it runs inside video pages.
 */
import type { Token } from '@mitaii/engine/view';

/** One thing a pattern needs, in the line's order. */
interface Step {
  /** Its dictionary form is one of these. */
  w?: string[];
  /** Its text as written, in small letters. */
  t?: RegExp;
  /** It is an ending with this label ("te-form"). */
  end?: string;
  pos?: string;
  /** Not when the word before it is like this. */
  notAfter?: RegExp;
  /** Something else about it. */
  is?: (unit: Unit) => boolean;
  /** Pieces allowed between the step before and this one; none by default. */
  gap?: number;
}

export interface GrammarItem {
  id: string;
  /** The pattern as grammars write it, in the language itself. */
  name: string;
  /** Any of these is the pattern. */
  steps: Step[][];
}

interface Unit {
  /** Dictionary form in small letters; empty for an ending. */
  lemma: string;
  text: string;
  /** Written with a capital, as German nouns are. */
  capital?: boolean;
  end?: string;
  pos?: string;
  token: number;
}

const s = (words: string, more: Omit<Step, 'w'> = {}): Step => ({ w: words.split('|'), ...more });
const e = (end: string, more: Step = {}): Step => ({ end, ...more });

// ------------------------------------------------------------------ German

/** A past participle by its shape; the engine gives the dictionary form but not which form it is. */
const PARTICIPLE = (u: Unit) => u.pos === 'verb' && u.text !== u.lemma && /(^|\p{L})ge\p{L}+(t|en)$|iert$|^(be|er|ver|zer|ent|emp|miss|über|unter|wider)\p{L}+(t|en)$/u.test(u.text) && !/^(be|ge|er|ver)\p{L}*st$/u.test(u.text);
const INFINITIVE = (u: Unit) => u.pos === 'verb' && !u.capital && u.text === u.lemma && /n$/.test(u.text);
const verb = (is: (u: Unit) => boolean, gap = 0): Step => ({ is, gap });
/** Verbs that make their past with sein. Others with sein are a state ("ist geschlossen"). */
const WITH_SEIN = new Set('gehen|kommen|fahren|laufen|fliegen|werden|bleiben|sein|passieren|geschehen|sterben|fallen|steigen|reisen|rennen|springen|schwimmen|wachsen|aufwachen|aufstehen|einschlafen|ankommen|abfahren|zurückkommen|mitkommen|weggehen|ausgehen|umziehen|einziehen|ausziehen|vorbeikommen|verschwinden|gelingen|begegnen|folgen'.split('|'));

const GERMAN: GrammarItem[] = [
  { id: 'esGibt', name: 'es gibt', steps: [[s('es'), s('geben', { t: /^(gibt|gab|gäbe)$/, gap: 1 })], [s('geben', { t: /^(gibt|gab|gäbe)$/, notAfter: /^(er|sie|wer|mir|dir|ihm|ihr|uns|euch|ihnen)$/ }), s('es')]] },
  { id: 'umZu', name: 'um … zu', steps: [[s('um'), s('zu', { gap: 8 }), verb(INFINITIVE)], [s('um'), verb((u) => u.pos === 'verb' && /^\p{L}+zu\p{L}+n$/u.test(u.text) && u.text.replace('zu', '') === u.lemma, 8)]] },
  { id: 'ohneZu', name: 'ohne … zu', steps: [[s('ohne'), s('zu', { gap: 6 }), verb(INFINITIVE)]] },
  { id: 'verbLast', name: 'dass …, weil …, wenn …', steps: [[s('dass|weil|wenn|ob|obwohl|damit|nachdem|bevor|sobald|falls', { pos: 'conj' })]] },
  { id: 'wuerde', name: 'würde …', steps: [[s('werden', { t: /^würde/ }), verb(INFINITIVE, 8)]] },
  { id: 'haette', name: 'hätte, wäre, könnte', steps: [[{ t: /^(hätte|wäre|könnte|müsste|dürfte)(n|st|t|est|et)?$/ }]] },
  { id: 'passive', name: 'wird … gemacht', steps: [[s('werden', { t: /^(werde|wirst|wird|werden|werdet|wurde|wurdest|wurden|wurdet)$/ }), verb((u) => PARTICIPLE(u) && !INFINITIVE(u), 8)]] },
  { id: 'future', name: 'wird … machen', steps: [[s('werden', { t: /^(werde|wirst|wird|werden|werdet)$/ }), verb((u) => INFINITIVE(u) && u.lemma !== 'werden', 8)]] },
  { id: 'perfect', name: 'hat … gemacht', steps: [[s('haben', { t: /^(habe|hab|hast|hat|haben|habt)$/ }), verb(PARTICIPLE, 8)], [s('sein', { t: /^(bin|bist|ist|sind|seid)$/ }), verb((u) => PARTICIPLE(u) && WITH_SEIN.has(u.lemma), 8)]] },
  { id: 'jeDesto', name: 'je … desto', steps: [[s('je'), s('desto|umso', { gap: 9 })]] },
  { id: 'sowohlAlsAuch', name: 'sowohl … als auch', steps: [[s('sowohl'), s('als|wie', { gap: 6 }), s('auch')]] },
  { id: 'wederNoch', name: 'weder … noch', steps: [[s('weder'), s('noch', { gap: 7 })]] },
  { id: 'nichtNur', name: 'nicht nur … sondern auch', steps: [[s('nicht'), s('nur'), s('sondern', { gap: 8 }), s('auch', { gap: 4 })]] },
  { id: 'comparative', name: 'größer als', steps: [[{ pos: 'adj', is: (u) => u.text !== u.lemma && /er$/.test(u.text) }, s('als')], [{ t: /^(mehr|weniger|lieber|besser|eher|öfter)$/ }, s('als')]] },
  { id: 'lassen', name: 'lassen + Verb', steps: [[{ t: /^(lass|lasse|lässt|lasst|lassen|ließ|ließen)$/ }, verb((u) => INFINITIVE(u) && u.lemma !== 'lassen', 6)]] },
];

// ------------------------------------------------------------------ Japanese

const te = e('te-form');
const negative = e('negative');
const JAPANESE: GrammarItem[] = [
  { id: 'teIru', name: '～ている', steps: [[te, s('いる|居る')], [e('ongoing')]] },
  { id: 'teShimau', name: '～てしまう', steps: [[te, s('しまう|仕舞う')], [e('completely')]] },
  { id: 'teMiru', name: '～てみる', steps: [[te, s('みる')]] },
  { id: 'teOku', name: '～ておく', steps: [[te, s('おく')], [e('in advance')]] },
  { id: 'teKuru', name: '～てくる・～ていく', steps: [[te, s('くる|いく')]] },
  { id: 'teMoii', name: '～てもいい', steps: [[te, s('も'), s('いい|良い|よい')]] },
  { id: 'teMorau', name: '～てもらう・～てくれる', steps: [[te, s('もらう|くれる|あげる|いただく')]] },
  { id: 'teKudasai', name: '～てください', steps: [[te, s('くださる|ください|下さい|下さる')]] },
  { id: 'nakereba', name: '～なければならない', steps: [[negative, e('conditional'), s('なる|いける'), e('negative', { gap: 1 })], [e('must'), s('なる|いける'), e('negative', { gap: 1 })], [e('must')]] },
  { id: 'kotoGaAru', name: '～たことがある', steps: [[{ end: 'past', t: /^[ただ]$/ }, s('こと|事'), s('が|は|も'), s('ある|ない')]] },
  { id: 'tara', name: '～たら', steps: [[{ end: 'past', t: /^[ただ]ら$/ }]] },
  { id: 'ba', name: '～ば', steps: [[e('conditional')]] },
  { id: 'nagara', name: '～ながら', steps: [[{ pos: 'verb' }, s('ながら')]] },
  { id: 'youNiNaru', name: '～ようになる', steps: [[s('よう|様'), s('に'), s('なる')]] },
  { id: 'hazu', name: '～はずだ', steps: [[s('はず|筈')]] },
  { id: 'passive', name: '～れる・～られる', steps: [[e('passive')]] },
  { id: 'causative', name: '～せる・～させる', steps: [[e('causative')]] },
  { id: 'tai', name: '～たい', steps: [[e('want to')]] },
  { id: 'kamoshirenai', name: '～かもしれない', steps: [[s('かも'), s('しれる|知れる'), e('negative', { gap: 1 })]] },
  { id: 'houGaIi', name: '～ほうがいい', steps: [[s('ほう|方'), s('が'), s('いい|良い|よい')]] },
  { id: 'sou', name: '～そうだ', steps: [[{ is: (u) => (u.pos === 'verb' || u.pos === 'adj') && !u.end && u.text !== u.lemma }, s('そう')]] },
  { id: 'sugiru', name: '～すぎる', steps: [[{ is: (u) => u.pos === 'verb' && /[ぁ-ん一-龯]すぎる$|過ぎる$/.test(u.lemma) && u.lemma !== '過ぎる' }], [{ pos: 'adj' }, s('すぎる|過ぎる')]] },
];

// ------------------------------------------------------------------ Chinese

const COUNTED = /^(\d+|[一二两三四五六七八九十几这那每半]|多少)$/;
const CHINESE: GrammarItem[] = [
  { id: 'ba', name: '把', steps: [[s('把', { notAfter: COUNTED }), { is: () => true }]] },
  { id: 'bei', name: '被', steps: [[s('被'), { is: () => true }]] },
  { id: 'bi', name: 'A 比 B …', steps: [[s('比', { notAfter: /^(第|了|和|百分)$/ }), { is: (u) => !/^[利里亚亞萨薩基尔爾特斯]$/.test(u.text) }]] },
  { id: 'suiran', name: '虽然…但是…', steps: [[s('虽然'), s('但是|可是|不过|但|还是', { gap: 12 })]] },
  { id: 'yinwei', name: '因为…所以…', steps: [[s('因为'), s('所以', { gap: 14 })]] },
  { id: 'budan', name: '不但…而且…', steps: [[s('不但|不仅|不光'), s('而且|还|也', { gap: 10 })]] },
  { id: 'yuelaiyue', name: '越来越…', steps: [[s('越来越')], [s('越'), s('来'), s('越')]] },
  { id: 'yueYue', name: '越…越…', steps: [[s('越'), s('越', { gap: 4 })]] },
  { id: 'yibian', name: '一边…一边…', steps: [[s('一边|边'), s('一边|边', { gap: 6 })]] },
  { id: 'chule', name: '除了…以外', steps: [[s('除了'), s('以外|之外|都|还|也', { gap: 8 })]] },
  { id: 'lian', name: '连…都…', steps: [[s('连'), s('都|也', { gap: 5 })]] },
  { id: 'zhengzai', name: '正在…', steps: [[s('正在')]] },
  { id: 'guo', name: '…过', steps: [[{ is: (u) => u.pos === undefined || u.pos === 'verb' }, s('过', { notAfter: /^(不|没|再|就|也|都|还|已经)$/ })]] },
  { id: 'yiJiu', name: '一…就…', steps: [[s('一'), { is: (u) => !/^(个|天|年|次|下|点|些|样|起|只|本|条|张|把|位|种|件|块|家|名|周|分|秒|口|句|步|片|间|双|杯|瓶)$/.test(u.text) }, s('就', { gap: 4 })]] },
  { id: 'ruguo', name: '如果…就…', steps: [[s('如果|要是'), s('就|那|那么', { gap: 12 })]] },
  { id: 'zhiyao', name: '只要…就…', steps: [[s('只要'), s('就', { gap: 10 })]] },
  { id: 'de', name: '…得…', steps: [[{ is: () => true }, s('得', { notAfter: /^(不|觉|你|我|他|她|您|我们|你们|他们|就|都|也|还|总|可)$/ }), { is: (u) => !/^[来來了到见見起住下出上及懂完]$/.test(u.text) }]] },
];

export const GRAMMAR: Readonly<Record<string, readonly GrammarItem[]>> = { de: GERMAN, ja: JAPANESE, zh: CHINESE };

// ------------------------------------------------------------------ finding them

/** The line as pieces: its words, and the endings of conjugated words apart. */
function pieces(tokens: readonly Token[]): (Unit | undefined)[] {
  const out: (Unit | undefined)[] = [];
  tokens.forEach((token, i) => {
    if (!token.isWord) {
      // A full stop ends what a pattern can span.
      if (/[.!?。！？…]/.test(token.text)) out.push(undefined);
      return;
    }
    const lemma = (token.lemma ?? token.text).normalize('NFKC').toLowerCase();
    const parts = token.parts;
    if (parts?.some((p) => p.label && !p.lemma) && parts.map((p) => p.text).join('') === token.text) {
      for (const part of parts) {
        const ending = !part.lemma && part.label;
        out.push({ lemma: ending ? '' : (part.lemma ?? part.text).toLowerCase(), text: part.text.toLowerCase(), ...(ending ? { end: part.label } : {}), ...(token.pos && { pos: token.pos }), token: i });
      }
    } else out.push({ lemma, text: token.text.toLowerCase(), ...(/^\p{Lu}/u.test(token.text) && { capital: true }), ...(token.pos && { pos: token.pos }), token: i });
  });
  return out;
}

function fits(step: Step, line: readonly (Unit | undefined)[], at: number): boolean {
  const unit = line[at];
  if (!unit) return false;
  if (step.end !== undefined && !(unit.end === step.end || unit.end?.startsWith(`${step.end} `))) return false;
  if (step.w && !step.w.includes(unit.lemma) && !(unit.lemma !== '' && step.w.includes(unit.text))) return false;
  if (step.t && !step.t.test(unit.text)) return false;
  if (step.pos && unit.pos !== step.pos) return false;
  if (step.notAfter && at > 0 && line[at - 1] && step.notAfter.test(line[at - 1]!.text)) return false;
  return step.is ? step.is(unit) : true;
}

function matchFrom(steps: readonly Step[], line: readonly (Unit | undefined)[], first: number): number[] | undefined {
  if (!fits(steps[0]!, line, first)) return undefined;
  const hits = [first];
  for (const step of steps.slice(1)) {
    const from = hits.at(-1)! + 1;
    let found = -1;
    for (let i = from; i < line.length && i <= from + (step.gap ?? 0) && line[i]; i++) {
      if (fits(step, line, i)) {
        found = i;
        break;
      }
    }
    if (found < 0) return undefined;
    hits.push(found);
  }
  return hits;
}

export interface GrammarMatch {
  item: GrammarItem;
  /** Indexes into the line's tokens, in order. */
  tokens: number[];
}

/** The patterns in an analysed line, in the order of the list; one inside another one is left out (～ば in ～なければならない). */
export function findGrammar(lang: string, tokens: readonly Token[]): GrammarMatch[] {
  const items = GRAMMAR[lang];
  if (!items) return [];
  const line = pieces(tokens);
  const found: { item: GrammarItem; hits: number[] }[] = [];
  for (const item of items) {
    search: for (const steps of item.steps) {
      for (let first = 0; first < line.length; first++) {
        const hits = matchFrom(steps, line, first);
        if (!hits) continue;
        found.push({ item, hits });
        break search;
      }
    }
  }
  return found
    .filter((a) => !found.some((b) => b !== a && b.hits.length > a.hits.length && a.hits.every((h) => b.hits.includes(h))))
    .map(({ item, hits }) => ({ item, tokens: [...new Set(hits.map((h) => line[h]!.token))] }));
}
