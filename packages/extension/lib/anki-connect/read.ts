/**
 * ONB-06 (W51): read Anki live through AnkiConnect. Background only.
 *
 * The learner picks decks and the field that holds the word; mitaii reads those cards (`findCards`,
 * `cardsInfo`) and marks their words known (a card whose interval is 21 days or more, as for an .apkg
 * import) or learning (any other card studied at least once). New cards, never studied, say nothing about
 * what the learner knows and are left out. Words go through the engine to the item keys subtitles use, and
 * become knowledge events tagged `import:anki-connect`; an import never lowers what mitaii has. Nothing is
 * written to Anki. Refreshed when the learner asks, and by itself now and then once they did (ONB-13, handler.ts).
 */
import { MATURE_DAYS } from '../cards.ts';
import { fieldText, furiganaReading } from '../portability/anki-text.ts';
import { applyStates, raises, resolveKeys, wordId, type Analyzer, type ImportState, type WordInput } from '../portability/words.ts';
import { done, knowledgeFor, main } from '../db.ts';
import { invoke, searchTerm, type AnkiCardInfo, type AnkiClientOptions } from './client.ts';

export interface AnkiWord extends WordInput {
  state: ImportState;
  /** Longest interval among the word's cards, in days. */
  days: number;
}

/** The word of a card's field: its plain text, first line, without furigana or a sound tag. */
export function wordOfField(html: string): WordInput | undefined {
  // The first line that holds text: a field often has the word, a line break, then more.
  const first = html.split(/<br\s*\/?>|<\/div>|<\/p>|\n/i).find((part) => fieldText(part).text.trim()) ?? '';
  const reading = furiganaReading(first);
  const text = fieldText(first).text.trim();
  if (!text || text.length > 60) return undefined;
  return { word: text, ...(reading && { reading }) };
}

/** The state an Anki card stands for, or undefined for a card never studied. */
export function stateOfCard(card: Pick<AnkiCardInfo, 'interval' | 'type' | 'queue'>): { state: ImportState; days: number } | undefined {
  if (card.type === 0 || (card.queue === 0 && card.interval === 0)) return undefined;
  const days = card.interval > 0 ? card.interval : 0;
  return { state: days >= MATURE_DAYS ? 'known' : 'learning', days };
}

/** The words of the chosen decks' cards, one per word (its most advanced card). */
export async function readDeckWords(decks: string[], field: string, client: AnkiClientOptions = {}): Promise<AnkiWord[]> {
  if (!decks.length) return [];
  const query = decks.map((d) => searchTerm('deck', d)).join(' OR ');
  const ids = await invoke<number[]>('findCards', { query: decks.length > 1 ? `(${query})` : query }, client);
  const words = new Map<string, AnkiWord>();
  const CHUNK = 500;
  for (let at = 0; at < ids.length; at += CHUNK) {
    const infos = await invoke<AnkiCardInfo[]>('cardsInfo', { cards: ids.slice(at, at + CHUNK) }, client);
    for (const info of infos) {
      if (!info?.fields) continue;
      const value = info.fields[field]?.value;
      const state = value !== undefined ? stateOfCard(info) : undefined;
      const word = value !== undefined && state ? wordOfField(value) : undefined;
      if (!word || !state) continue;
      const id = wordId(word);
      const before = words.get(id);
      if (!before || state.days > before.days) words.set(id, { ...word, ...state });
    }
  }
  return [...words.values()];
}

/** The fields of the chosen decks' notes (from their first cards), in their order, to pick the word's. */
export async function deckFields(decks: string[], client: AnkiClientOptions = {}): Promise<string[]> {
  if (!decks.length) return [];
  const query = decks.map((d) => searchTerm('deck', d)).join(' OR ');
  const ids = await invoke<number[]>('findCards', { query: decks.length > 1 ? `(${query})` : query }, client);
  const infos = ids.length ? await invoke<AnkiCardInfo[]>('cardsInfo', { cards: ids.slice(0, 40) }, client) : [];
  const names: string[] = [];
  for (const info of infos) {
    const fields = Object.entries(info?.fields ?? {}).sort((a, b) => a[1].order - b[1].order);
    for (const [name] of fields) if (!names.includes(name)) names.push(name);
  }
  return names;
}

export interface ReadResult {
  words: number;
  known: number;
  learning: number;
  /** Words that are not one dictionary word in mitaii's language (phrases, other languages). */
  unmatched: number;
}

/**
 * ONB-13 (W74): the words the learner marked themselves after Anki was last read. Reading by itself leaves
 * them alone: it would undo the learner's own word a few times a day.
 */
async function markedSince(lang: string, keys: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  const tx = (await main()).transaction('events');
  const index = tx.objectStore('events').index('item');
  const found = keys.map((key) => [key, index.getAll([lang, key])] as const);
  await done(tx);
  for (const [key, req] of found) {
    const events = req.result as { type: string; at: number; source?: string }[];
    const newest = (is: (e: (typeof events)[number]) => boolean) => Math.max(0, ...events.filter(is).map((e) => e.at));
    const marked = newest((e) => e.type === 'mark' && !e.source?.startsWith('import'));
    if (marked && marked >= newest((e) => e.source === SOURCE)) out.add(key);
  }
  return out;
}
const SOURCE = 'import:anki-connect';

/** Read the decks and record what they say about the words. `byItself`: not asked for just now. */
export async function readAnki(lang: string, decks: string[], field: string, analyze: Analyzer, client: AnkiClientOptions = {}, at = Date.now(), byItself = false): Promise<ReadResult> {
  const words = await readDeckWords(decks, field, client);
  const keys = await resolveKeys(lang, words, analyze);
  const states = new Map<string, ImportState>();
  const RANK: Record<ImportState, number> = { ignored: 0, learning: 1, known: 2 };
  for (const w of words) {
    const key = keys.get(wordId(w));
    if (!key) continue;
    const before = states.get(key);
    if (!before || RANK[w.state] > RANK[before]) states.set(key, w.state);
  }
  // A word studied in Anki has a card there: "learning" as a flashcard, not as a lookup.
  let apply = states;
  if (byItself) {
    const current = await knowledgeFor(lang, [...states.keys()]);
    const own = await markedSince(lang, [...states].filter(([key, state]) => raises(current.get(key), state, true)).map(([key]) => key));
    apply = new Map([...states].filter(([key]) => !own.has(key)));
  }
  await applyStates(lang, apply, SOURCE, at, true);
  let known = 0;
  let learning = 0;
  for (const s of states.values()) s === 'known' ? known++ : learning++;
  return { words: words.length, known, learning, unmatched: words.length - [...words].filter((w) => keys.has(wordId(w))).length };
}
