/**
 * W51: AnkiConnect (MINE-21, ONB-06) against a fake AnkiConnect: the requests, the errors the learner
 * sees, field mapping per language, sending cards with their media without duplicates, and reading the
 * words of Anki decks into what mitaii knows.
 */
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { readFile } from 'node:fs/promises';
import { initEngine } from '@mitaii/engine';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('wxt/browser', () => ({ browser: { storage: { local: { get: async () => ({}), set: async () => {}, remove: async () => {} }, onChanged: { addListener() {}, removeListener() {} } }, runtime: { getURL: (p: string) => `chrome-extension://test${p}` } } }));
vi.mock('../lib/languages.ts', () => ({ engineReady: async () => undefined, analyzeLines: async () => [] }));

const { AnkiError, checkVersion, invoke, requestPermission, searchTerm } = await import('../lib/anki-connect/client.ts');
const { defaultMapping, noteFields, readingField, sentenceHtml, wordWithArticle } = await import('../lib/anki-connect/mapping.ts');
const { sendCards } = await import('../lib/anki-connect/send.ts');
const { readAnki, readDeckWords, stateOfCard, wordOfField, deckFields } = await import('../lib/anki-connect/read.ts');
const { errorKind } = await import('../lib/anki-connect/AnkiSettings.tsx');
const { addMined, getCard } = await import('../lib/cards-db.ts');
const { saveSceneAudio } = await import('../lib/capture/store.ts');
const { closeMain, knowledgeFor } = await import('../lib/db.ts');
type Card = import('../lib/cards.ts').Card;
type AnkiCardInfo = import('../lib/anki-connect/client.ts').AnkiCardInfo;

interface Call {
  action: string;
  version: number;
  params: Record<string, unknown>;
  key?: string;
}

/** A fake AnkiConnect: answers like the add-on (version 6), keeps notes and media, refuses duplicates. */
function fakeAnki(options: { key?: string; status?: number; version?: number; cards?: AnkiCardInfo[] } = {}) {
  const calls: Call[] = [];
  const notes: { deckName: string; modelName: string; fields: Record<string, string>; tags: string[] }[] = [];
  const media = new Map<string, string>();
  const models: Record<string, string[]> = { 'Japanese sentences': ['Expression', 'Reading', 'Sentence', 'Meaning', 'Picture', 'Audio'], Basic: ['Front', 'Back'] };
  const fetch = vi.fn(async (_url: string, init: RequestInit) => {
    if (options.status) return new Response('', { status: options.status });
    const call = JSON.parse(String(init.body)) as Call;
    calls.push(call);
    const reply = (result: unknown, error: string | null = null) => new Response(JSON.stringify({ result, error }), { status: 200 });
    if (options.key && call.key !== options.key) return reply(null, 'valid api key must be provided');
    switch (call.action) {
      case 'version':
        return reply(options.version ?? 6);
      case 'requestPermission':
        return reply({ permission: 'granted', requireApikey: Boolean(options.key), version: 6 });
      case 'deckNames':
        return reply(['Default', 'Mining']);
      case 'modelNames':
        return reply(Object.keys(models));
      case 'modelFieldNames': {
        const fields = models[call.params.modelName as string];
        return fields ? reply(fields) : reply(null, `model was not found: ${String(call.params.modelName)}`);
      }
      case 'storeMediaFile':
        media.set(call.params.filename as string, call.params.data as string);
        return reply(call.params.filename);
      case 'addNote': {
        const note = call.params.note as (typeof notes)[number] & { options: { allowDuplicate: boolean } };
        const first = Object.values(note.fields)[0];
        if (!note.options.allowDuplicate && notes.some((n) => Object.values(n.fields)[0] === first)) return reply(null, 'cannot create note because it is a duplicate');
        notes.push(note);
        return reply(1_700_000_000_000 + notes.length);
      }
      case 'findCards':
        return reply((options.cards ?? []).map((c) => c.cardId));
      case 'cardsInfo':
        return reply((options.cards ?? []).filter((c) => (call.params.cards as number[]).includes(c.cardId)));
      default:
        return reply(null, 'unsupported action');
    }
  });
  return { fetch: fetch as unknown as typeof globalThis.fetch, calls, notes, media };
}

beforeEach(() => {
  closeMain();
  globalThis.indexedDB = new IDBFactory();
});
afterEach(() => closeMain());

describe('the AnkiConnect client', () => {
  it('speaks version 6 to 127.0.0.1:8765 and sends the key only when set', async () => {
    const anki = fakeAnki();
    expect(await checkVersion({ fetch: anki.fetch })).toBe(6);
    expect((anki.fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0]![0]).toBe('http://127.0.0.1:8765');
    expect(anki.calls[0]).toEqual({ action: 'version', version: 6, params: {} });
    const keyed = fakeAnki({ key: 'k1' });
    await expect(checkVersion({ fetch: keyed.fetch })).rejects.toMatchObject({ kind: 'apiKey' });
    expect(await checkVersion({ fetch: keyed.fetch, key: 'k1' })).toBe(6);
    expect(keyed.calls.at(-1)!.key).toBe('k1');
    expect(await requestPermission({ fetch: keyed.fetch, key: 'k1' })).toEqual({ permission: 'granted', requireApikey: true, version: 6 });
  });

  it('tells apart Anki closed, a refused browser, an old add-on and Anki’s own errors', async () => {
    const closed = (async () => {
      throw new TypeError('Failed to fetch');
    }) as unknown as typeof fetch;
    await expect(invoke('version', {}, { fetch: closed })).rejects.toMatchObject({ kind: 'closed' });
    await expect(invoke('version', {}, { fetch: fakeAnki({ status: 403 }).fetch })).rejects.toMatchObject({ kind: 'refused' });
    await expect(checkVersion({ fetch: fakeAnki({ version: 5 }).fetch })).rejects.toMatchObject({ kind: 'old' });
    const old = (async () => new Response(JSON.stringify(6))) as unknown as typeof fetch;
    await expect(invoke('version', {}, { fetch: old })).rejects.toMatchObject({ kind: 'old' });
    await expect(invoke('modelFieldNames', { modelName: 'Nope' }, { fetch: fakeAnki().fetch })).rejects.toMatchObject({ kind: 'anki', message: 'model was not found: Nope' });
    // The settings page reads the kind back from the message the background sends.
    expect(errorKind(new Error('[refused] AnkiConnect refused this browser'))).toEqual({ kind: 'refused', message: 'AnkiConnect refused this browser' });
    expect(errorKind(new Error('no reply'))).toEqual({ kind: 'anki', message: 'no reply' });
    expect(new AnkiError('closed', 'x')).toBeInstanceOf(Error);
  });

  it('quotes deck names for a search', () => {
    expect(searchTerm('deck', 'Japanese::Core "2k"')).toBe('"deck:Japanese::Core \\"2k\\""');
    expect(searchTerm('deck', 'a*b_c')).toBe('"deck:a\\*b\\_c"');
  });
});

describe('field mapping', () => {
  it('guesses fields by name, per language', () => {
    expect(defaultMapping(['Expression', 'Reading', 'Sentence', 'Meaning', 'Picture', 'Audio'], 'ja')).toEqual({ Expression: 'word', Reading: 'reading', Sentence: 'sentence', Meaning: 'meaning', Picture: 'picture', Audio: 'sound' });
    // German words have no separate reading field to fill.
    expect(defaultMapping(['Wort', 'Aussprache', 'Satz', 'Bedeutung', 'Bild', 'Ton'], 'de')).toEqual({ Wort: 'word', Aussprache: 'none', Satz: 'sentence', Bedeutung: 'meaning', Bild: 'picture', Ton: 'sound' });
    expect(defaultMapping(['Front', 'Back'], 'de')).toEqual({ Front: 'sentence', Back: 'answer' });
    expect(defaultMapping(['Hanzi', 'Pinyin', 'English', 'Sentence', 'Sentence translation'], 'zh')).toMatchObject({ Pinyin: 'reading', English: 'meaning', Sentence: 'sentence', 'Sentence translation': 'translation' });
    expect(defaultMapping(['Eins', 'Zwei'], 'de')).toEqual({ Eins: 'sentence', Zwei: 'answer' });
  });

  it('fills a note: German nouns with their article, Japanese readings Anki’s way, the clause in bold', () => {
    expect(wordWithArticle({ lang: 'de', headword: 'Hund', entry: { gender: 'm' } as Card['entry'], pos: 'noun' })).toBe('der Hund');
    expect(readingField({ lang: 'ja', headword: '映画館', reading: 'えいがかん' })).toBe('映画館[えいがかん]');
    expect(readingField({ lang: 'zh', headword: '朋友', reading: 'péngyou' })).toBe('péngyou');
    const sentence = 'Ich wollte nur kurz einkaufen gehen, aber dann habe ich meinen alten Freund getroffen <3.';
    const at = sentence.indexOf('Freund');
    expect(sentenceHtml({ sentence, marks: [[at, at + 6]], clause: [sentence.indexOf('aber'), sentence.length] })).toBe('aber dann habe ich meinen alten <b>Freund</b> getroffen &lt;3.');
  });
});

/** A mined German card in the database, with a picture and sound. */
async function minedCard(headword: string, sentence: string): Promise<Card> {
  const at = sentence.indexOf(headword);
  const made = await addMined(
    {
      lang: 'de',
      kind: 'word',
      itemKey: `${headword.toLowerCase()}|noun`,
      headword,
      gloss: 'dog',
      scene: { sentence, marks: [[at, at + headword.length]], translation: 'The dog sleeps.', source: { site: 'youtube', id: 'v', title: 'Folge 1', url: 'https://example.test/v', startMs: 1000, endMs: 3000 } },
      frame: 'data:image/jpeg;base64,/9j/AAAA',
    },
    { gender: 'm' } as Card['entry'],
    Date.UTC(2026, 11, 20),
  );
  await saveSceneAudio(made.card.id, made.sceneId!, { data: 'data:audio/ogg;base64,T2dnUw==', mime: 'audio/ogg', durationMs: 2000, clipStartMs: 0, clipEndMs: 2000, lineStartMs: 0, lineEndMs: 2000, speech: true, gainDb: 0, loudness: -20, playbackRate: 1, origin: 'element' });
  return (await getCard(made.card.id))!;
}

describe('sending cards', () => {
  const target = { deck: 'Mining', model: 'Japanese sentences', fields: { Expression: 'word', Reading: 'reading', Sentence: 'sentence', Meaning: 'meaning', Picture: 'picture', Audio: 'sound' } as const, auto: false, tags: 'serie folge1' };

  it('uploads the picture and sound, adds the note to the deck with tags, and remembers it was sent', async () => {
    const anki = fakeAnki();
    const card = await minedCard('Hund', 'Der Hund schläft.');
    const result = await sendCards([card], target, { fetch: anki.fetch });
    expect(result).toEqual({ sent: 1, duplicates: 0, failed: 0 });
    expect([...anki.media.keys()]).toEqual([expect.stringMatching(/^mitaii-.*-picture\.jpg$/), expect.stringMatching(/^mitaii-.*-sound\.ogg$/)]);
    expect([...anki.media.values()]).toEqual(['/9j/AAAA', 'T2dnUw==']);
    const note = anki.notes[0]!;
    expect(note).toMatchObject({ deckName: 'Mining', modelName: 'Japanese sentences', tags: ['mitaii', 'serie', 'folge1'] });
    expect(note.fields).toMatchObject({ Expression: 'der Hund', Reading: '', Sentence: 'Der <b>Hund</b> schläft.', Meaning: 'dog' });
    expect(note.fields.Picture).toMatch(/^<img src="mitaii-.*-picture\.jpg">$/);
    expect(note.fields.Audio).toMatch(/^\[sound:mitaii-.*-sound\.ogg\]$/);
    const addNote = anki.calls.find((c) => c.action === 'addNote')!;
    expect((addNote.params.note as { options: unknown }).options).toEqual({ allowDuplicate: false, duplicateScope: 'deck' });
    expect((await getCard(card.id))!.anki).toMatchObject({ noteId: 1_700_000_000_001 });
  });

  it('never sends a card twice, and counts a note Anki already has as a duplicate', async () => {
    const anki = fakeAnki();
    const card = await minedCard('Hund', 'Der Hund schläft.');
    await sendCards([card], target, { fetch: anki.fetch });
    const again = await sendCards([(await getCard(card.id))!], target, { fetch: anki.fetch });
    expect(again).toEqual({ sent: 0, duplicates: 1, failed: 0 });
    expect(anki.notes).toHaveLength(1);
    // The same word mined again in another database: Anki refuses the duplicate note.
    closeMain();
    globalThis.indexedDB = new IDBFactory();
    const copy = await minedCard('Hund', 'Der Hund schläft.');
    expect(await sendCards([copy], target, { fetch: anki.fetch })).toEqual({ sent: 0, duplicates: 1, failed: 0 });
    expect((await getCard(copy.id))!.anki).toBeDefined();
  });

  it('stops at the first card when Anki is closed, and keeps the cards unsent', async () => {
    const card = await minedCard('Hund', 'Der Hund schläft.');
    const other = await minedCard('Katze', 'Die Katze schläft.');
    const result = await sendCards([card, other], target, { fetch: fakeAnki({ status: 403 }).fetch });
    expect(result).toMatchObject({ sent: 0, failed: 2, errorKind: 'refused' });
    expect((await getCard(card.id))!.anki).toBeUndefined();
  });
});

describe('reading Anki’s words (ONB-06)', () => {
  beforeAll(async () => {
    await initEngine(await readFile(new URL('../../engine/pkg/mitaii_wasm_bg.wasm', import.meta.url)));
  });
  const info = (cardId: number, word: string, interval: number, type = 2, queue = 2): AnkiCardInfo => ({
    cardId,
    note: cardId,
    deckName: 'Core',
    modelName: 'Basic',
    fields: { Front: { value: word, order: 0 }, Back: { value: 'meaning', order: 1 } },
    interval,
    type,
    queue,
  });
  const cards = [info(1, 'Hund', 30), info(2, 'Katze', 3), info(3, 'Maus', 0, 0, 0), info(4, '<b>Haus</b><br>house', 25), info(5, 'Hund', 2), info(6, '[sound:x.mp3]Baum', -600, 1, 1)];

  it('reads a field’s word, and a card’s state from its interval; new cards say nothing', () => {
    expect(wordOfField('<b>Haus</b><br>house')).toEqual({ word: 'Haus' });
    expect(wordOfField('食べる[たべる]')).toMatchObject({ word: '食べる', reading: 'たべる' });
    expect(stateOfCard({ interval: 21, type: 2, queue: 2 })).toEqual({ state: 'known', days: 21 });
    expect(stateOfCard({ interval: 20, type: 2, queue: 2 })).toEqual({ state: 'learning', days: 20 });
    expect(stateOfCard({ interval: -600, type: 1, queue: 1 })).toEqual({ state: 'learning', days: 0 });
    expect(stateOfCard({ interval: 0, type: 0, queue: 0 })).toBeUndefined();
  });

  it('reads the chosen decks, one word per most advanced card, and their fields', async () => {
    const anki = fakeAnki({ cards });
    const words = await readDeckWords(['Core', 'Mining'], 'Front', { fetch: anki.fetch });
    expect(anki.calls[0]).toMatchObject({ action: 'findCards', params: { query: '("deck:Core" OR "deck:Mining")' } });
    expect(words.map((w) => [w.word, w.state, w.days])).toEqual([
      ['Hund', 'known', 30],
      ['Katze', 'learning', 3],
      ['Haus', 'known', 25],
      ['Baum', 'learning', 0],
    ]);
    expect(await deckFields(['Core'], { fetch: anki.fetch })).toEqual(['Front', 'Back']);
  });

  it('records known and learning words through the analyser, without writing to Anki', async () => {
    const anki = fakeAnki({ cards });
    const analyze = async (_lang: string, lines: string[]) =>
      lines.map((l) => (l === 'Baum' ? [] : [{ text: l, start: 0, end: l.length, isWord: true, lemma: l.toLowerCase(), itemKey: `${l.toLowerCase()}|noun` }])) as never;
    const result = await readAnki('de', ['Core'], 'Front', analyze, { fetch: anki.fetch }, Date.UTC(2026, 11, 20));
    expect(result).toEqual({ words: 4, known: 2, learning: 1, unmatched: 1 });
    expect(anki.calls.map((c) => c.action)).toEqual(['findCards', 'cardsInfo']);
    const records = await knowledgeFor('de', ['hund|noun', 'katze|noun', 'haus|noun']);
    expect([...records.values()].map((r) => [r.key, r.state]).sort()).toEqual([
      ['haus|noun', 'known'],
      ['hund|noun', 'known'],
      ['katze|noun', 'learning'],
    ]);
  });
});
