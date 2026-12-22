/**
 * W61: the word popup's notes on Japanese and Chinese words. Framework-free: drawn inside video pages.
 *
 * - LANG-39: the plain verb beside a respectful, humble or polite one (召し上がる: 食べる, 飲む);
 * - LANG-41: the ordinary form of a word written or said another way (すっごーい: すごい; 國: 国);
 * - LANG-14: how a Chinese word is read in Taiwan;
 * - 看看, 能不能, 哪儿: what the doubling, the question or the 儿 does to the plain word shown.
 */
import { pinyinMarks, type Entry, type Token } from '@mitaii/engine/view';
import { activeSense } from '../dictionaries/render.ts';
import { h, type Child } from '../dom.ts';
import { t } from '../i18n/core.ts';

/** Facts shown here, so the panel's list of other facts leaves them out. */
export const CJK_FACTS = ['twReading'] as const;

/**
 * The plain verbs behind the common keigo verbs, most usual first. JMdict marks the meanings as respectful
 * or humble but does not name the plain verb in a way that could be read. By headword, in the spellings
 * JMdict's entries carry.
 */
const PLAIN: Record<string, string[]> = {
  いらっしゃる: ['行く', '来る', 'いる'],
  お出でになる: ['行く', '来る', 'いる'],
  おいでになる: ['行く', '来る', 'いる'],
  お見えになる: ['来る'],
  見える: ['来る'],
  お越しになる: ['来る', '行く'],
  召し上がる: ['食べる', '飲む'],
  上がる: ['食べる', '飲む'],
  おっしゃる: ['言う'],
  仰る: ['言う'],
  仰せられる: ['言う'],
  なさる: ['する'],
  為さる: ['する'],
  遊ばす: ['する'],
  下さる: ['くれる'],
  くださる: ['くれる'],
  賜る: ['もらう'],
  ご覧になる: ['見る'],
  御覧になる: ['見る'],
  ご存じ: ['知っている'],
  ご存知: ['知っている'],
  お休みになる: ['寝る'],
  亡くなる: ['死ぬ'],
  お亡くなりになる: ['死ぬ'],
  お召しになる: ['着る'],
  召す: ['着る', '食べる'],
  お気に召す: ['気に入る'],
  申す: ['言う'],
  申し上げる: ['言う'],
  致す: ['する'],
  いたす: ['する'],
  仕る: ['する'],
  参る: ['行く', '来る'],
  おる: ['いる'],
  居る: ['いる'],
  伺う: ['聞く', '訪ねる'],
  承る: ['聞く', '引き受ける'],
  拝見: ['見る'],
  拝見する: ['見る'],
  拝読: ['読む'],
  拝聴: ['聞く'],
  拝借: ['借りる'],
  拝受: ['受け取る'],
  頂く: ['もらう', '食べる', '飲む'],
  いただく: ['もらう', '食べる', '飲む'],
  頂戴: ['もらう', '食べる'],
  頂戴する: ['もらう', '食べる'],
  差し上げる: ['あげる'],
  お目にかかる: ['会う'],
  お目に掛かる: ['会う'],
  お目にかける: ['見せる'],
  ご覧に入れる: ['見せる'],
  存じる: ['知る', '思う'],
  存ずる: ['知る', '思う'],
  存じ上げる: ['知る'],
  かしこまる: ['わかる'],
  ござる: ['ある'],
  御座る: ['ある'],
  ございます: ['ある'],
  で御座る: ['だ'],
  でござる: ['だ'],
};

export type Keigo = 'hon' | 'hum' | 'pol';

/** How the meaning shown is polite, and the plain verbs it stands for; undefined for a word that is not keigo. */
export function keigo(token: Pick<Token, 'lemma' | 'text'>, best: Entry | undefined, sense = 0): { kind: Keigo; plain: string[] } | undefined {
  if (!best) return undefined;
  const plain = PLAIN[best.headword] ?? (best.forms ?? []).map((f) => PLAIN[f]).find(Boolean) ?? (token.lemma ? PLAIN[token.lemma] : undefined);
  const tags = best.senses[sense]?.tags ?? [];
  const kind = (['hon', 'hum', 'pol'] as const).find((k) => tags.includes(k));
  // Words with everyday meanings too (見える, 上がる, 居る) are keigo only in the meaning marked so.
  return plain && kind ? { kind, plain } : undefined;
}

const marked = (text: string, lang: string) => {
  const el = h('span', 'cjk-word', text);
  el.lang = lang;
  return el;
};

/** A translated sentence with an element in its place. */
const fill = (template: (place: string) => string, node: Child): Child[] => template('\u0000').split('\u0000').flatMap((part, i): Child[] => (i ? [node, part] : [part]));

const KINDS = ['twice', 'doubled', 'choice', 'erhua', 'oldSpelling', 'drawn', 'casual', 'stammer', 'repeat'] as const;
type WrittenKind = (typeof KINDS)[number];

/** AABB: 高高兴兴, 干干净净. Livelier, not "for a bit" as a doubled verb is. */
const isDoubled = (text: string) => /^(.)\1(.)\2$/u.test(text);

/** "すごい, drawn out", "old spelling of 言う", "看 said twice…". */
export function writtenNote(token: Token, lang: string): HTMLElement | null {
  const w = token.written;
  if (!w || !(KINDS as readonly string[]).includes(w.kind)) return null;
  const kind = w.kind === 'twice' && isDoubled(token.text) ? 'doubled' : (w.kind as WrittenKind);
  return h('div', `cjk-note cjk-${kind}`, ...fill((word) => t(`cjkWords.written.${kind}`, { word }), marked(w.word, lang)));
}

function keigoNote(token: Token, best: Entry | undefined, long: boolean): HTMLElement | null {
  const k = keigo(token, best, best ? activeSense(token, best) : 0);
  if (!k) return null;
  const line = h('div', 'cjk-note cjk-keigo', ...fill((words) => t(`cjkWords.keigo.${k.kind}`, { words }), marked(k.plain.join('・'), 'ja')));
  if (long) line.append(' ', h('small', undefined, t(`cjkWords.keigo.${k.kind}Hint`)));
  return line;
}

/** How the word is read in Taiwan, when it differs: "in Taiwan: lè sè". */
export function taiwanReading(best: Entry | undefined): string | undefined {
  const raw = best?.info?.twReading;
  const one = Array.isArray(raw) ? raw[0] : raw;
  return one ? pinyinMarks(one) : undefined;
}

/** One line for the quick popup: only what changes how the word is taken. */
export function quickCjk(token: Token, best: Entry | undefined, lang: string): HTMLElement | null {
  return writtenNote(token, lang) ?? (lang === 'ja' ? keigoNote(token, best, false) : null);
}

/** The full panel's lines. */
export function cjkLines(token: Token, best: Entry | undefined, lang: string): HTMLElement[] {
  const taiwan = lang === 'zh' ? taiwanReading(best) : undefined;
  return [
    writtenNote(token, lang),
    lang === 'ja' ? keigoNote(token, best, true) : null,
    taiwan ? h('div', 'cjk-note cjk-taiwan', t('cjkWords.taiwanReading', { reading: taiwan })) : null,
  ].filter((e): e is HTMLElement => Boolean(e));
}
