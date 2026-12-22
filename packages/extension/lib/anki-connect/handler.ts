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
 * - `anki:twoWay` `{lang}` → `TwoWayResult`: the cards sent and their notes brought in step (ONB-10).
 *
 * W74: every half hour, when Anki answers, decks that were read before are read again if that was some hours
 * ago (ONB-13), and languages kept in step both ways are (ONB-10).
 *
 * New cards are sent as they are saved when the learner chose so (`queueNewCard`, called after mining).
 */
import { browser } from 'wxt/browser';
import { cardsById } from '../cards-db.ts';
import { analyzeLines } from '../languages.ts';
import type { ModuleHandler, ModuleMessage } from '../modules/types.ts';
import { answeredInAnki, scheduler } from '../reviews.ts';
import { takeBackup } from '../portability/backups.ts';
import { cardsChanged } from '../review/changes.ts';
import { AnkiError, ANKI_ORIGIN, checkVersion, deckNames, modelFieldNames, modelNames, requestPermission, type AnkiClientOptions } from './client.ts';
import { deckFields, readAnki, type ReadResult } from './read.ts';
import { sendCards, unsentCards } from './send.ts';
import { clientOptions, loadAnkiSettings, saveAnkiSettings } from './settings.ts';
import { syncAnki, type TwoWayResult } from './two-way.ts';

const str = (v: unknown, name: string): string => {
  if (typeof v !== 'string' || !v) throw new Error(`anki: "${name}" is missing`);
  return v;
};

async function client(): Promise<AnkiClientOptions> {
  const granted = await browser.permissions.contains({ origins: [ANKI_ORIGIN] }).catch(() => false);
  if (!granted) throw new AnkiError('permission', 'no access to AnkiConnect yet');
  return clientOptions(await loadAnkiSettings());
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

// ---------------------------------------------------------------- reading, and both ways

async function read(lang: string, options: AnkiClientOptions, byItself = false): Promise<ReadResult> {
  const source = (await loadAnkiSettings()).read[lang];
  if (!source?.decks.length || !source.field) throw new Error('anki: choose decks and a field first');
  const result = await readAnki(lang, source.decks, source.field, analyzeLines, options, Date.now(), byItself);
  await saveAnkiSettings((s) => ({ ...s, read: { ...s.read, [lang]: { ...s.read[lang]!, lastRead: Date.now(), lastResult: result } } }));
  return result;
}

let last: Promise<unknown> = Promise.resolve();
/** One run at a time: two would each give the same answers. */
function twoWay(lang: string, options: AnkiClientOptions): Promise<TwoWayResult> {
  const run = last.then(async () => {
    const target = (await loadAnkiSettings()).send[lang];
    if (!target?.twoWay || !target.model) throw new Error('anki: not turned on for this language');
    // Before the first time anything from Anki changes cards here.
    if (!target.lastTwoWay) await takeBackup('before-import');
    const result = await syncAnki(lang, target, options, { scheduler: await scheduler(lang), answered: answeredInAnki });
    if (result.in || result.cards) cardsChanged(lang);
    await saveAnkiSettings((s) => (s.send[lang] ? { ...s, send: { ...s.send, [lang]: { ...s.send[lang]!, lastTwoWay: { at: Date.now() } } } } : s));
    return result;
  });
  last = run.catch(() => undefined);
  return run;
}

export const ANKI_ALARM = 'mitaii-anki';
const LOOK_EVERY_MIN = 30;
/** Decks are read again by themselves this long after the last time. */
export const READ_AGAIN_MS = 6 * 3_600_000;

/** What is due with Anki, if it is open. Never says anything: the settings page shows when it last worked. */
export async function ankiUpkeep(now = Date.now()): Promise<void> {
  const settings = await loadAnkiSettings();
  const toRead = Object.entries(settings.read).filter(([, s]) => s.auto !== false && s.lastRead && s.decks.length && s.field && now - s.lastRead >= READ_AGAIN_MS);
  const both = Object.entries(settings.send).filter(([, s]) => s.twoWay && s.deck && s.model);
  if (!toRead.length && !both.length) return;
  try {
    const options = await client();
    await checkVersion({ ...options, timeoutMs: 3000 });
    for (const [lang] of both) await twoWay(lang, options);
    for (const [lang] of toRead) await read(lang, options, true);
  } catch (error) {
    // Anki closed is the usual case, and no failure.
    if (!(error instanceof AnkiError)) console.warn('[mitaii] Anki was not read:', error instanceof Error ? error.name : 'error');
  }
}

/** Call once from the background's top level. */
export function startAnkiUpkeep(): void {
  const alarms = (browser as { alarms?: typeof browser.alarms }).alarms;
  if (!alarms) return;
  alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === ANKI_ALARM) void ankiUpkeep();
  });
  void Promise.resolve(alarms.get(ANKI_ALARM))
    .then((there) => (there ? undefined : alarms.create(ANKI_ALARM, { delayInMinutes: 5, periodInMinutes: LOOK_EVERY_MIN })))
    .catch(() => {});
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
      return requestPermission(clientOptions(await loadAnkiSettings()));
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
    case 'anki:read':
      return read(str(message.lang, 'lang'), await client());
    case 'anki:twoWay':
      return twoWay(str(message.lang, 'lang'), await client());
    default:
      throw new Error(`anki: unknown message ${message.type}`);
  }
}

export const ankiHandler: ModuleHandler = (message) => (typeof message?.type === 'string' && message.type.startsWith('anki:') ? handle(message).catch(tagged) : undefined);
