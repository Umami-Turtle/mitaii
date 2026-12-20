/**
 * W51: background messages for AnkiConnect (`anki:*`), listed in lib/modules/index.ts. The settings page
 * asks the browser for access to AnkiConnect's address first (a click), then calls these.
 *
 * - `anki:status` → `{version, decks, models}` or throws an `AnkiError` message with its kind in brackets.
 * - `anki:permission` → AnkiConnect's `requestPermission` answer.
 * - `anki:fields` `{model}` → the note type's field names.
 * - `anki:send` `{lang, ids?}` → `SendResult`: the given cards, or every card not sent yet.
 * - `anki:deckFields` `{decks}` → the field names of those decks' notes.
 * - `anki:read` `{lang}` → `ReadResult`: the chosen decks' words into knowledge (ONB-06).
 *
 * New cards are sent as they are saved when the learner chose so (`queueNewCard`, called after mining).
 */
import { browser } from 'wxt/browser';
import { cardsById } from '../cards-db.ts';
import { analyzeLines } from '../languages.ts';
import type { ModuleHandler, ModuleMessage } from '../modules/types.ts';
import { AnkiError, ANKI_ORIGIN, checkVersion, deckNames, modelFieldNames, modelNames, requestPermission, type AnkiClientOptions } from './client.ts';
import { deckFields, readAnki } from './read.ts';
import { sendCards, unsentCards } from './send.ts';
import { loadAnkiSettings, saveAnkiSettings } from './settings.ts';

const str = (v: unknown, name: string): string => {
  if (typeof v !== 'string' || !v) throw new Error(`anki: "${name}" is missing`);
  return v;
};

async function client(): Promise<AnkiClientOptions> {
  const granted = await browser.permissions.contains({ origins: [ANKI_ORIGIN] }).catch(() => false);
  if (!granted) throw new AnkiError('permission', 'no access to AnkiConnect yet');
  const settings = await loadAnkiSettings();
  return settings.key ? { key: settings.key } : {};
}

/** Errors cross the message boundary as text: the kind goes first, in brackets, for the page to read. */
function tagged(error: unknown): never {
  if (error instanceof AnkiError) throw new Error(`[${error.kind}] ${error.message}`);
  throw error;
}

// ---------------------------------------------------------------- sending as cards are saved

const pending = new Map<string, Set<string>>();
let timer: ReturnType<typeof setTimeout> | undefined;
/** Cards wait this long, so the line's sound (saved once the line has played) goes with them. */
export const SEND_DELAY_MS = 12_000;

/** A card was saved: send it soon when the learner chose to send new cards as they are saved. */
export async function queueNewCard(card: { id: string; lang: string } | undefined): Promise<void> {
  if (!card) return;
  const settings = await loadAnkiSettings();
  if (!settings.send[card.lang]?.auto) return;
  const ids = pending.get(card.lang) ?? new Set<string>();
  ids.add(card.id);
  pending.set(card.lang, ids);
  clearTimeout(timer);
  timer = setTimeout(() => void flush(), SEND_DELAY_MS);
}

async function flush(): Promise<void> {
  const work = [...pending.entries()];
  pending.clear();
  for (const [lang, ids] of work) {
    const settings = await loadAnkiSettings();
    const target = settings.send[lang];
    if (!target?.auto) continue;
    const options = await client().catch(() => undefined);
    if (!options) continue;
    // Whatever fails stays unsent, and "Send now" picks it up.
    await sendCards(await cardsById([...ids]), target, options).catch(() => undefined);
  }
}

async function handle(message: ModuleMessage): Promise<unknown> {
  switch (message.type) {
    case 'anki:status': {
      const options = await client();
      const version = await checkVersion(options);
      const [decks, models] = await Promise.all([deckNames(options), modelNames(options)]);
      return { version, decks, models };
    }
    case 'anki:permission':
      return requestPermission(await loadAnkiSettings().then((s) => (s.key ? { key: s.key } : {})));
    case 'anki:fields':
      return modelFieldNames(str(message.model, 'model'), await client());
    case 'anki:send': {
      const lang = str(message.lang, 'lang');
      const target = (await loadAnkiSettings()).send[lang];
      if (!target?.deck || !target.model) throw new Error('anki: choose a deck and a note type first');
      const options = await client();
      const ids = Array.isArray(message.ids) ? message.ids.filter((x): x is string => typeof x === 'string') : undefined;
      return sendCards(ids ? await cardsById(ids) : await unsentCards(lang), target, options);
    }
    case 'anki:deckFields': {
      const decks = Array.isArray(message.decks) ? message.decks.filter((x): x is string => typeof x === 'string') : [];
      return deckFields(decks, await client());
    }
    case 'anki:read': {
      const lang = str(message.lang, 'lang');
      const source = (await loadAnkiSettings()).read[lang];
      if (!source?.decks.length || !source.field) throw new Error('anki: choose decks and a field first');
      const result = await readAnki(lang, source.decks, source.field, analyzeLines, await client());
      await saveAnkiSettings((s) => ({ ...s, read: { ...s.read, [lang]: { ...s.read[lang]!, lastRead: Date.now(), lastResult: result } } }));
      return result;
    }
    default:
      throw new Error(`anki: unknown message ${message.type}`);
  }
}

export const ankiHandler: ModuleHandler = (message) => (typeof message?.type === 'string' && message.type.startsWith('anki:') ? handle(message).catch(tagged) : undefined);
