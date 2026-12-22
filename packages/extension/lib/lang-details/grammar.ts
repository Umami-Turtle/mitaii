/**
 * W62: Spanish, French, Russian, Korean, Arabic and Thai, W75: the languages of wave 13 (LANG-62) in the word popup and in the line (LANG-09,
 * LANG-10, LANG-63, LANG-68, LANG-69). The engine gives each word what form it is as codes
 * (`Token.form`, "impf.sbj.1s"), what is attached to it (`Token.parts[].form`, "the", "obj.3sm") and how it is
 * written with its stress or vowel marks (`Token.marked`); the dictionary gives facts (`Entry.info`: gender,
 * aspect, root, hanja …). This module puts them into the learner's words. Packs from before wave 12 have none
 * of them, and nothing is shown.
 *
 * The code atoms are listed in `crates/mitaii-pack/src/forms.rs`, those of attached pieces in the language
 * modules `crates/mitaii-core/src/lang/{ar,ko,th,es,he,tr,more}.rs`.
 *
 * Framework-free: the popup is drawn inside video pages.
 */
import type { Entry, KnowledgeState, Token, TokenPart } from '@mitaii/engine/view';
import { h } from '../dom.ts';
import { grammarLine, nounGrammar } from '../dictionaries/render.ts';
import { grammar as STRINGS } from '../i18n/en/grammar.ts';
import { t } from '../i18n/core.ts';
import { articleFor } from './article.ts';

type Key = Exclude<keyof typeof STRINGS, 'grammar.irregular'>;

/** Languages whose words this module explains. */
const COVERED: ReadonlySet<string> = new Set(['es', 'fr', 'ru', 'ko', 'ar', 'th', 'it', 'pt', 'pl', 'uk', 'el', 'nl', 'sv', 'he', 'tr', 'fa', 'ur', 'hi', 'id', 'vi']);
/** Languages whose nouns stand in cases. */
const HAS_CASES: ReadonlySet<string> = new Set(['ru', 'uk', 'pl', 'el']);
const RIGHT_TO_LEFT: ReadonlySet<string> = new Set(['ar', 'he', 'fa', 'ur']);
export const covers = (lang: string): boolean => COVERED.has(lang);

/** Facts this module shows, so the panel's list of other facts leaves them out. */
export const GRAMMAR_FACTS = [
  'animacy', 'aspect', 'aux', 'classifier', 'governs', 'hanja', 'haspire', 'irregular', 'masdar', 'motion', 'nonpast', 'partner', 'parts', 'pluralKind', 'pluralRoman',
  'principal', 'root', 'syllables', 'verbform', 'roman',
] as const;

/** Languages whose text leaves out marks a learner needs: stress in Russian and Ukrainian, vowels in Arabic and Hebrew. */
const MARKED: ReadonlySet<string> = new Set(['ru', 'uk', 'ar', 'he']);

const has = (key: string): key is Key => key in STRINGS;
/** The learner's words for a code, or undefined when there are none. */
const say = (key: string): string | undefined => (has(`grammar.${key}`) ? t(`grammar.${key}` as Key) : undefined);

function one(entry: Entry | undefined, key: string): string | undefined {
  const v = entry?.info?.[key];
  return (Array.isArray(v) ? v[0] : v) || undefined;
}

// ------------------------------------------------------------------------------------- what form it is

const PERSON = /^[123][spd][mf]?$|^uds?$/;
const TENSES = ['pret', 'impf', 'pst', 'ps', 'fut', 'cond', 'prs'];
const KINDS = ['inf', 'ger', 'conv', 'ptcp', 'imp'];
const CASES = ['nom', 'gen', 'dat', 'acc', 'ins', 'prp', 'loc', 'par', 'voc'];

interface Said {
  /** "past subjunctive", "genitive plural". */
  what: string;
  /** "I", "he, she, it". */
  who?: string;
}

/** One code in words; undefined when it says nothing worth telling ("singular" of a plain noun). */
function sayCode(lang: string, code: string): Said | undefined {
  // W75: an ending of its own (Turkish, Persian, Indonesian): "tr.in", "tr.not+tr.now".
  if (/^(tr|fa|ur|id)\./.test(code)) {
    const what = code.split('+').map(say).filter(Boolean).join(', ');
    return what ? { what } : undefined;
  }
  const atoms = code.split('.');
  const is = (a: string) => atoms.includes(a);
  const words: (string | undefined)[] = [];
  const person = atoms.find((a) => PERSON.test(a));
  const kind = KINDS.find(is);
  const tense = TENSES.find(is);
  if (kind) words.push(say(kind));
  if (kind === 'ptcp') words.push(tense && say(tense), is('act') ? say('act') : is('pass') ? say('pass') : undefined);
  else {
    if (is('sbj')) {
      // Arabic has one; the others have a present and a past.
      words.push(lang === 'ar' ? say('sbj') : say(tense === 'impf' || tense === 'pst' ? 'sbjPast' : tense === 'fut' ? 'sbjFut' : 'sbjPrs'));
    } else if (is('jus')) words.push(say('jus'));
    else if (tense) words.push(say(tense));
    if (is('pass')) words.push(say('pass'));
  }
  const cases = CASES.filter(is);
  const gender = atoms.find((a) => a === 'm' || a === 'f' || a === 'n' || a === 'mn' || a === 'c');
  const number = is('pl') ? 'pl' : is('du') ? 'du' : is('sg') ? 'sg' : undefined;
  for (const c of cases) words.push(say(c));
  // "singular" alone says nothing; with a case or a gender it does.
  if (number && (number !== 'sg' || (cases.length && HAS_CASES.has(lang)) || (gender && kind !== 'ptcp'))) words.push(say(number));
  if (gender) words.push(say(`gender.${gender}`));
  if (is('con') && !is('pau')) words.push(say('con'));
  for (const a of ['def', 'supn', 'dep', 'pfi', 'imps', 'short', 'cmp', 'sup', 'vos', 'rare']) if (is(a)) words.push(say(a));
  const what = words.filter(Boolean).join(' ');
  const owner = atoms[0] === 'poss' ? say(`my.${atoms[1]}`) ?? say(`my.${atoms[1]?.slice(0, 2)}`) : undefined;
  if (owner) return { what: owner };
  const who = person && (say(`who.${person}`) ?? say(`who.${person.slice(0, 2)}`));
  return what || who ? { what, who } : undefined;
}

/** Codes of the word as the dictionary lists it: nothing to explain. */
const BASE = /^(inf|sg|sg\.m|m\.sg|nom\.sg|nom\.sg\.(m|f|n)|(nom\.)?sg(\.con)?(\.pau)?|nom\.sg\.m\.pau|pst\.3sm|pst\.act\.3sm)$/;

/**
 * What form of its word this is: "past subjunctive (I; he, she, it)", "genitive singular or nominative plural".
 * Persons that share a form are named together; at most `max` different forms.
 */
export function formText(lang: string, token: Token, max = 2): string | undefined {
  if (!covers(lang) || lang === 'ko' || lang === 'th') return undefined;
  const codes = token.form ?? [];
  // Greek lists verbs under "I do".
  if (lang === 'el' && codes[0]?.startsWith('prs') && codes[0].includes('1s') && (token.lemma ?? token.text) === token.text.toLowerCase()) return undefined;
  if (!codes.length || (BASE.test(codes[0]!) && (token.lemma ?? token.text).toLowerCase() === token.text.toLowerCase())) return undefined;
  const groups: { what: string; who: string[] }[] = [];
  // Arabic writes no short vowels, so its forms often leave the case open: it is named only when it is certain.
  const open = lang === 'ar' ? [...CASES, 'con'].filter((c) => !codes.every((code) => code.split('.').includes(c))) : [];
  if (token.parts?.some((p) => p.form?.startsWith('poss.'))) open.push('con');
  // W75: a code whose tense has no name here (the Portuguese pluperfect in -ra) tells only the person: left out beside others.
  const named = codes.some((code) => sayCode(lang, code)?.what);
  for (const full of codes) {
    const code = open.length ? full.split('.').filter((a) => !open.includes(a)).join('.') : full;
    const said = sayCode(lang, code);
    if (!said || (named && !said.what)) continue;
    const group = groups.find((g) => g.what === said.what);
    if (!group) groups.push({ what: said.what, who: said.who ? [said.who] : [] });
    else if (said.who && !group.who.includes(said.who)) group.who.push(said.who);
  }
  const texts = groups.slice(0, max).map((g) => (!g.who.length ? g.what : g.what ? `${g.what} (${g.who.slice(0, 3).join('; ')})` : g.who.slice(0, 3).join('; ')));
  return texts.length ? texts.join(' · ') : undefined;
}

// --------------------------------------------------------------------------------------------- pieces

/** Atoms of Korean endings that go by another name in the list of strings. */
const KO: Record<string, string> = { 'from.person': 'fromPerson', 'neg.cannot': 'cannot' };
/** Atoms that only place another ("aux.give" is the "give" of helping verbs). */
const SILENT = new Set(['aux', 'neg']);

function sayKorean(code: string): string {
  return code
    .split('+')
    .flatMap((piece) => {
      const [head, rest] = piece in KO ? [KO[piece]!, ''] : piece.startsWith('from.person.') ? ['fromPerson', piece.slice(12)] : [piece, ''];
      const atoms = [...head.split('.'), ...(rest ? rest.split('.') : [])];
      return atoms.filter((a) => !SILENT.has(a) || atoms.length === 1).map((a) => say(`ko.${a}`));
    })
    .filter(Boolean)
    .join(', ');
}

/** What a piece of a word does, in the learner's words: "the", "past", "to him, to her". */
export function partLabel(lang: string, token: Token, part: TokenPart): string | undefined {
  if (!covers(lang)) return part.label;
  const label = part.label === 'attached' ? undefined : part.label;
  const code = part.form;
  if (!code) {
    // The word itself among the pieces: say its form here, so that it needs no line of its own.
    return part.itemKey && part.itemKey === token.itemKey ? formText(lang, token, 1) : label;
  }
  if (lang === 'ko') return sayKorean(code) || label;
  if (lang === 'ar') return (code.startsWith('poss.') ? say(`my.${code.slice(5)}`) : /^(obj|pron)\./.test(code) ? say(`obj.${code.split('.')[1]}`) : say(`ar.${code}`)) ?? label;
  // W75: Hebrew "and", "in", "the"; the word's own piece says its form.
  if (lang === 'he' && part.label === 'attached') return say(`he.${code}`) ?? label;
  if (code.startsWith('pron.')) return say(code) ?? label;
  return formText(lang, { ...token, form: [code], lemma: undefined, text: part.text }, 1) ?? label;
}

/** Whether the pieces already say what form the word is. */
function partsSayForm(token: Token): boolean {
  return Boolean(token.parts?.some((p) => p.form || (p.itemKey && p.itemKey === token.itemKey)));
}

/** Korean speech levels, from the last ending. */
const LEVELS = ['formal', 'polite', 'casual', 'plain', 'old'];

/** "formal polite", "casual": how politely a Korean verb form speaks (LANG-10). */
export function speechLevel(token: Token): string | undefined {
  const atoms = token.form?.[0]?.split(/[+.]/) ?? [];
  const level = atoms.findLast((a) => LEVELS.includes(a));
  return level && say(`ko.${level}`);
}

// ------------------------------------------------------------------------------------- the word itself

/** The headword with its marks (замо́к, كِتَاب), when the dictionary has them. */
export function markedHeadword(lang: string, entry: Entry | undefined): string | undefined {
  return MARKED.has(lang) ? entry?.forms?.find((f) => f !== entry.headword) : undefined;
}

type NounGrammar = NonNullable<ReturnType<typeof nounGrammar>>;

/** `nounGrammar` for every language: German's articles only for German. */
export function nounGrammarIn(lang: string, entry: Entry | undefined): NounGrammar | undefined {
  if (!covers(lang)) return nounGrammar(entry);
  const gender = one(entry, 'gender');
  const plural = one(entry, 'plural');
  if (!entry || (!gender && !plural)) return undefined;
  return { gender, article: articleFor(lang, gender, entry.headword, Boolean(one(entry, 'haspire'))), plural };
}

/** For a card: the article a noun is learned with, or its gender in words where the language has no article. */
export function articleOrGender(lang: string, gender: string, noun: string): string {
  return articleFor(lang, gender, noun) ?? say(`gender.${gender}`) ?? gender;
}

export function grammarLineIn(lang: string, entry: Entry | undefined): HTMLElement | null {
  return covers(lang) ? null : grammarLine(entry);
}

/** Text in the learned language, marked as such (screen readers, fonts, direction). */
function word(lang: string, text: string, cls?: string): HTMLElement {
  const el = h('span', cls, text);
  el.lang = lang;
  if (RIGHT_TO_LEFT.has(lang)) el.dir = 'rtl'; // not for the Latin letters of `ar-Latn`
  return el;
}

/** The headword in Latin letters beside it: Russian, Korean, Arabic, Thai. */
export function romanReading(lang: string, token: Token, best: Entry | undefined): HTMLElement | null {
  if (!covers(lang)) return null;
  const roman = one(best, 'roman') ?? (!best || best.headword === token.text ? token.roman : undefined);
  return roman ? word(`${lang}-Latn`, roman, 'reading roman') : null;
}

/** Short pieces for the quick popup's first line. */
export function quickGrammar(lang: string, token: Token, best: Entry | undefined): HTMLElement[] {
  if (!covers(lang)) return [];
  const out: HTMLElement[] = [];
  const gender = one(best, 'gender');
  // Languages without articles say it in words.
  if (gender && best?.pos[0] === 'noun' && !articleFor(lang, gender, best.headword)) {
    const label = say(`gender.${gender}`);
    if (label) out.push(h('span', `forms gender ${gender}`, label));
  }
  const aspect = one(best, 'aspect');
  if (aspect) {
    const partner = one(best, 'partner')?.split(', ')[0];
    out.push(h('span', 'forms aspect', say(`aspect.${aspect}.short`), partner ? ' ↔ ' : null, partner ? word(lang, partner) : null));
  }
  const level = lang === 'ko' ? speechLevel(token) : undefined;
  if (level) out.push(h('span', 'forms level', level));
  const hanja = one(best, 'hanja');
  if (hanja) out.push(word('ko-Hani', hanja.split(', ')[0]!, 'forms hanja'));
  const verbform = one(best, 'verbform');
  if (verbform) out.push(h('span', 'forms', `${say('verbform')} ${verbform}`));
  return out;
}

/** The line under the meaning: what form the word is, or what a particle does. */
export function formLine(lang: string, token: Token): HTMLElement | null {
  if (!covers(lang)) return null;
  if (lang === 'th') {
    const code = token.form?.[0];
    const text = code?.startsWith('part.') ? say(`th.${code.slice(5)}`) : undefined;
    return text ? h('div', 'word-form', text) : null;
  }
  if (partsSayForm(token)) return null;
  const text = formText(lang, token);
  return text ? h('div', 'word-form', text) : null;
}

/** A row of the full panel: a small label and what it says. */
function row(label: string | undefined, ...body: (Node | string | null | undefined)[]): HTMLElement {
  return h('div', 'grammar word-fact', label ? h('small', undefined, `${label} `) : null, h('span', undefined, ...body));
}

const RUSSIAN_CASES = /^(nom|gen|dat|acc|ins|prp|loc)$/;

/** "dat, на+acc" as "dative, на + accusative". */
function governsRow(lang: string, codes: string): HTMLElement {
  const parts: (Node | string)[] = [];
  codes.split(', ').forEach((code, i) => {
    if (i) parts.push(' · ');
    const [prep, c] = code.includes('+') ? code.split('+') : RUSSIAN_CASES.test(code) ? [undefined, code] : [code, undefined];
    if (prep) parts.push(word(lang, prep));
    if (c) parts.push(`${prep ? ' + ' : ''}${say(c) ?? c}`);
  });
  return row(say('governs'), ...parts);
}

/** The full panel's lines about the word: principal forms, aspect and partner, root, hanja, classifier … */
export function grammarLines(lang: string, token: Token, best: Entry | undefined): HTMLElement[] {
  if (!covers(lang)) return [];
  const out: HTMLElement[] = [];
  const form = formLine(lang, token);
  if (form) out.push(form);
  const get = (key: string) => one(best, key);
  const gender = get('gender');
  if (gender && best?.pos[0] === 'noun' && !articleFor(lang, gender, best.headword)) {
    const animate = get('animacy') === 'an' && gender === 'm' ? say('animate') : undefined;
    out.push(row('', [say(`gender.${gender}`), animate].filter(Boolean).join(' · ')));
  }
  const plural = get('plural');
  if (plural) {
    const roman = get('pluralRoman');
    out.push(row(say(get('pluralKind') === 'broken' ? 'plural.broken' : 'pl'), word(lang, plural), roman ? ` ${roman}` : null));
  }
  const principal = get('principal');
  if (principal) out.push(row(say('forms'), word(lang, principal.replaceAll(', ', ' · '))));
  const nonpast = get('nonpast');
  if (nonpast) out.push(row(say('nonpast'), word(lang, nonpast)));
  const masdar = get('masdar');
  if (masdar) out.push(row(say('masdar'), word(lang, masdar)));
  const aux = get('aux');
  if (aux) out.push(row(say('aux'), word(lang, aux)));
  const aspect = get('aspect');
  if (aspect) out.push(row(say('aspect'), say(`aspect.${aspect}`)));
  const partner = get('partner');
  if (partner) out.push(row(say('partner'), word(lang, partner.replaceAll(', ', ' · '))));
  const [way, other] = get('motion')?.split(':') ?? [];
  if (way && other) out.push(row(say('motion'), `${say(`motion.${way}`)} `, word(lang, other)));
  const governs = get('governs');
  if (governs) out.push(governsRow(lang, governs));
  const root = get('root');
  if (root) out.push(row(say('root'), word(lang, root)));
  const verbform = get('verbform');
  if (verbform) out.push(row(say('verbform'), verbform));
  const hanja = get('hanja');
  if (hanja) out.push(row(say('hanja'), word('ko-Hani', hanja.replaceAll(', ', ' · '))));
  const irregular = get('irregular');
  if (irregular) out.push(row('', t('grammar.irregular', { letter: irregular })));
  const classifier = get('classifier');
  if (classifier) out.push(row(say('classifier'), word(lang, classifier.replaceAll(', ', ' · '))));
  return out;
}

// ------------------------------------------------------------------------------------------- the line

const UNFAMILIAR: ReadonlySet<KnowledgeState> = new Set<KnowledgeState>(['new', 'seen', 'lookedUp', 'learning']);

/**
 * The word with its stress or vowel marks, for the line: only while the word is not known yet and the
 * learner wants them, so they fade like furigana (LANG-63, LANG-69).
 */
export function markedInLine(lang: string, token: Token, state: KnowledgeState, on: boolean): string | undefined {
  return on && MARKED.has(lang) && token.marked && UNFAMILIAR.has(state) ? token.marked : undefined;
}

/** Marks the line does not have, for finding a place in the line's own text under marked words. */
const ADDED = /[\u0301\u0591-\u05BD\u05BF\u05C1\u05C2\u05C7\u064B-\u0652\u0670]/;

/**
 * How many characters of the line's text stand before `at` in `shown`, the word with marks added. Used to
 * find the character under the pointer.
 */
export function plainOffset(shown: string, plain: string, at: number): number {
  let n = 0;
  for (let i = 0; i < at; i++) {
    const added = ADDED.test(shown[i]!) && plain[n] !== shown[i];
    if (!added) n++;
  }
  return Math.min(n, Math.max(0, plain.length - 1));
}
