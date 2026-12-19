/**
 * Background messages for the subtitle line (`overlay:*`), listed in lib/modules/index.ts:
 *
 * - `overlay:resplit` (LANG-50): the learner dragged across characters; that stretch becomes one word in
 *   the line and is kept together from now on. Replies with the line analysed again, like `analyze`.
 * - `overlay:forgetWord`: takes such a word back.
 * - `overlay:states` (LANG-22): what the learner knows of compound parts, which `analyze` does not report.
 * - `overlay:texts` (UX-01): a language's interface texts for the areas content scripts show (see i18n.ts).
 * - `overlay:record` (KNOW-14): a word's knowledge record, so the popup can say why the word is in its
 *   state in the interface language (explain-text.ts); `knowledge:explain` gives the engine's English.
 * - `overlay:listenMiss` (SUB-16, W44): "Didn't catch that" on a line: a `listenMiss` event for its words.
 * - `overlay:bookmark`, `overlay:bookmarks`, `overlay:unbookmark` (SUB-18, W44): the bookmark key's toggle,
 *   a language's bookmarks (of one video, when given), and taking one away (lib/bookmarks.ts).
 * - `overlay:phrase` (SUB-17, W44): words picked with Shift-drag, looked up as one phrase: the expression
 *   the analyser finds for them, else the dictionary's match for the whole text, else the bare phrase.
 */
import { classifyTokens, type AutoIgnore, type KnowledgeRecord, type KnowledgeState, type Token } from '@mitaii/engine';
import { knowledgeFor, recordEvents } from '../db.ts';
import { loadBookmarks, ofVideo, removeBookmark, toggleBookmark, type LineBookmark, type NewBookmark } from '../bookmarks.ts'; // W44 (SUB-18)
import type { SceneSource } from '../cards.ts';
import { ensureI18n, isLocale, loadLocaleTexts, t, type LocaleTexts } from '../i18n/index.ts';
import { analyzeLines, forgetUserWord, lookupAt, resplitLine } from '../languages.ts';
import { tokenFromLookup } from '../dictionaries/handler.ts'; // W44 (SUB-17)
import { phraseKey } from './lines.ts'; // W44 (SUB-17)
import type { ModuleHandler } from '../modules/types.ts';
import { contentTexts } from './i18n.ts';

// Texts the background makes (errors, AI help's messages) follow the interface language too.
void ensureI18n();

export type OverlayMessage =
  | { type: 'overlay:resplit'; lang: string; line: string; start: number; end: number }
  | { type: 'overlay:forgetWord'; lang: string; word: string }
  | { type: 'overlay:states'; lang: string; keys: string[] }
  | { type: 'overlay:texts'; locale: string }
  | { type: 'overlay:record'; lang: string; key: string }
  // W44
  | { type: 'overlay:listenMiss'; lang: string; keys: string[] }
  | { type: 'overlay:bookmark'; line: NewBookmark }
  | { type: 'overlay:bookmarks'; lang: string; video?: Pick<SceneSource, 'site' | 'id'> }
  | { type: 'overlay:unbookmark'; lang: string; id: string }
  | { type: 'overlay:phrase'; lang: string; text: string };

export interface ResplitReply {
  /** The text made one word. */
  word: string;
  tokens: Token[];
  classes?: (AutoIgnore | null)[];
  /** States of the line's items (words and compound parts) the learner has a record of. */
  states: Record<string, KnowledgeState>;
}

export interface OverlayReplies {
  'overlay:resplit': ResplitReply | null;
  'overlay:forgetWord': null;
  'overlay:states': Record<string, KnowledgeState>;
  'overlay:texts': LocaleTexts;
  'overlay:record': KnowledgeRecord | null;
  'overlay:listenMiss': number;
  'overlay:bookmark': { saved: boolean; bookmark: LineBookmark };
  'overlay:bookmarks': LineBookmark[];
  'overlay:unbookmark': boolean;
  'overlay:phrase': PhraseReply;
}

/** W44 (SUB-17): a phrase as one word for the word panel (offsets within the phrase), and what the learner knows of it. */
export interface PhraseReply {
  token: Token;
  state: KnowledgeState;
}

/** Longest phrase looked up; a drag across a whole long line is still a phrase, a page of text is not. */
const MAX_PHRASE = 200;

async function phrase(lang: string, raw: string): Promise<PhraseReply> {
  const text = raw.trim().replace(/\s+/g, ' ');
  if (!text || text.length > MAX_PHRASE) throw new Error(t('watchTools.phrase.failed'));
  const whole = (start: number, end: number) => start <= 0 && end >= text.length;
  const [tokens = []] = await analyzeLines(lang, [text]);
  const words = tokens.filter((tk) => tk.isWord);
  const expression = words[0]?.expression;
  let token: Token;
  if (expression && whole(expression.start, expression.end)) {
    token = { text, start: 0, end: text.length, isWord: true, lemma: expression.lemma, reading: expression.reading, entryIds: expression.entryIds, gloss: expression.gloss, itemKey: expression.itemKey };
  } else if (words.length === 1 && whole(words[0]!.start, words[0]!.end) && words[0]!.itemKey) {
    // One word after all (characters the analyser keeps together): that word.
    token = { ...words[0]!, start: 0, end: text.length };
  } else {
    const found = await lookupAt(lang, text, 0).catch(() => undefined);
    if (found?.entries.length && whole(found.start, found.end)) {
      const looked = tokenFromLookup(found);
      token = { ...looked, text, start: 0, end: text.length, itemKey: phraseKey(looked.lemma ?? text) };
    } else {
      token = { text, start: 0, end: text.length, isWord: true, lemma: text, itemKey: phraseKey(text) };
    }
  }
  const state = (await knowledgeFor(lang, [token.itemKey!])).get(token.itemKey!)?.state ?? 'new';
  return { token, state };
}

async function states(lang: string, keys: Iterable<string>): Promise<Record<string, KnowledgeState>> {
  const out: Record<string, KnowledgeState> = {};
  for (const [key, record] of await knowledgeFor(lang, [...new Set(keys)])) out[key] = record.state;
  return out;
}

/** Item keys of a line's words and of their compound parts. */
export function lineKeys(tokens: Token[]): string[] {
  return tokens.flatMap((t) => [t.itemKey, t.expression?.itemKey, ...(t.parts ?? []).map((p) => p.itemKey)]).filter((k): k is string => Boolean(k));
}

async function resplit(lang: string, line: string, start: number, end: number): Promise<ResplitReply | null> {
  if (!(start >= 0 && end > start && end <= line.length)) throw new Error(t('overlay.resplit.outside'));
  const result = await resplitLine(lang, line, start, end);
  if (!result) return null;
  let classes: ResplitReply['classes'];
  try {
    classes = classifyTokens([result.tokens])[0];
  } catch {
    // A refinement; the line works without it.
  }
  return { word: result.word, tokens: result.tokens, classes, states: await states(lang, lineKeys(result.tokens)) };
}

export const overlayHandler: ModuleHandler = (raw) => {
  if (typeof raw?.type !== 'string' || !raw.type.startsWith('overlay:')) return undefined;
  const message = raw as unknown as OverlayMessage;
  switch (message.type) {
    case 'overlay:resplit':
      return resplit(message.lang, message.line, message.start, message.end);
    case 'overlay:forgetWord':
      return forgetUserWord(message.lang, message.word).then(() => null);
    case 'overlay:states':
      return states(message.lang, message.keys);
    case 'overlay:texts':
      return isLocale(message.locale) ? loadLocaleTexts(message.locale).then(contentTexts) : Promise.resolve({});
    case 'overlay:record':
      return knowledgeFor(message.lang, [message.key]).then((records) => records.get(message.key) ?? null);
    case 'overlay:listenMiss': {
      const keys = Array.isArray(message.keys) ? message.keys.filter((k) => typeof k === 'string' && k) : [];
      return keys.length ? recordEvents(message.lang, keys, { type: 'listenMiss', at: Date.now() }).then((records) => records.length) : Promise.resolve(0);
    }
    case 'overlay:bookmark':
      if (!message.line?.lang || typeof message.line.text !== 'string' || !message.line.source) return Promise.reject(new Error('a bookmark needs a line and where it is from'));
      return toggleBookmark(message.line);
    case 'overlay:bookmarks':
      return loadBookmarks(message.lang).then((list) => (message.video ? list.filter((b) => ofVideo(b, message.video!)) : list));
    case 'overlay:unbookmark':
      return removeBookmark(message.lang, message.id);
    case 'overlay:phrase':
      return phrase(message.lang, String(message.text ?? ''));
    default:
      return undefined;
  }
};
