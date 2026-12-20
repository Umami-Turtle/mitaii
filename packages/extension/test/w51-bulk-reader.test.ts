/**
 * W51: cards made in one go after watching (MINE-18): scenes from the episode's lines, pictures and sounds
 * from saved lines or cards already made from the same line, text-only cards flagged, one undo; and cards
 * from the reader with a spoken sentence and the book's cover (MINE-16).
 */
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const local = new Map<string, unknown>();
vi.mock('wxt/browser', () => ({
  browser: {
    storage: {
      local: {
        get: async (keys?: string | string[] | null) => {
          const list = keys == null ? [...local.keys()] : Array.isArray(keys) ? keys : [keys];
          return Object.fromEntries(list.filter((k) => local.has(k)).map((k) => [k, structuredClone(local.get(k))]));
        },
        set: async (items: Record<string, unknown>) => {
          for (const [k, v] of Object.entries(items)) local.set(k, structuredClone(v));
        },
        remove: async () => {},
      },
      onChanged: { addListener() {}, removeListener() {} },
    },
    runtime: { getURL: (p: string) => `chrome-extension://test${p}` },
  },
}));
vi.mock('../lib/languages.ts', () => ({ engineReady: async () => undefined, analyzeLines: async () => [] }));

const { toggleBookmark } = await import('../lib/bookmarks.ts');
const { saveMomentAudio, saveMomentFrame } = await import('../lib/capture/moments.ts');
const { addMined, getCard, removeScene } = await import('../lib/cards-db.ts');
const { closeMain } = await import('../lib/db.ts');
const { bulkMine, undoBulk } = await import('../lib/mining/bulk.ts');
const { addReaderMedia, coverOf, MAX_SPOKEN_CHARS, pcm16 } = await import('../lib/mining/reader-media.ts');
const { audioFor, framesFor } = await import('../lib/cards-db.ts').then(async (m) => ({ framesFor: m.framesFor, audioFor: (await import('../lib/capture/store.ts')).audioFor }));
type MineRequest = import('../lib/cards.ts').MineRequest;
type MineResult = import('../lib/protocol.ts').MineResult;
type EpisodeRecord = import('../lib/mining/episode.ts').EpisodeRecord;

const T0 = Date.UTC(2026, 11, 20, 12);
const FRAME = `data:image/jpeg;base64,${btoa('frame'.repeat(10))}`;
const source = { site: 'youtube' as const, id: 'vid', title: 'Folge 3', url: 'https://example.test/v' };
const episode: EpisodeRecord = {
  id: 'watch-1',
  lang: 'de',
  source,
  startedAt: T0,
  savedAt: T0,
  lines: [
    { text: 'Guten Morgen!', startMs: 1000, endMs: 2000, translation: 'Good morning!' },
    { text: 'Der Hund\nschläft noch.', startMs: 3000, endMs: 5000, translation: 'The dog is still asleep.' },
    { text: 'Dann frühstücken wir.', startMs: 6000, endMs: 8000 },
    { text: 'Gute Idee.', startMs: 9000, endMs: 10_000 },
  ],
  lookups: [],
};

beforeEach(() => {
  closeMain();
  globalThis.indexedDB = new IDBFactory();
  local.clear();
});
afterEach(() => closeMain());

const deps = {
  mine: async (request: MineRequest): Promise<MineResult> => {
    const made = await addMined(request, undefined, T0);
    return { outcome: made.outcome, card: made.card, ...(made.sceneId && { undo: { cardId: made.card.id, sceneId: made.sceneId, previous: null } }) };
  },
  unmine: async (undo: { cardId: string; sceneId: string }) => {
    await removeScene(undo.cardId, undo.sceneId);
  },
};

describe('making cards in one go (MINE-18)', () => {
  it('makes word and sentence cards with the episode’s scenes; a saved line gives its media, other lines are text only and flagged', async () => {
    // Line 1 was saved with B while watching, with its picture and sound.
    const { bookmark } = await toggleBookmark({ lang: 'de', text: 'Der Hund schläft noch.', source: { ...source, startMs: 3000, endMs: 5000 } });
    await saveMomentFrame('de', bookmark.id, FRAME);
    await saveMomentAudio('de', bookmark.id, { data: 'data:audio/ogg;base64,T2dn', mime: 'audio/ogg', durationMs: 2000, clipStartMs: 0, clipEndMs: 2000, lineStartMs: 0, lineEndMs: 2000, speech: true, gainDb: 0, loudness: -20, playbackRate: 1, origin: 'element' });

    const result = await bulkMine(
      episode,
      [
        { kind: 'word', line: 1, itemKey: 'hund|noun', headword: 'Hund', gloss: 'dog', marks: [[4, 8]] },
        { kind: 'sentence', line: 2 },
        { kind: 'sentence', line: 99 },
      ],
      deps,
    );
    expect(result).toMatchObject({ withMedia: 1, textOnly: 1, duplicates: 0, failed: 1 });
    expect(result.made).toHaveLength(2);

    const hund = (await getCard(result.made[0]!.cardId))!;
    expect(hund).toMatchObject({ headword: 'Hund', kind: 'word' });
    expect(hund.scenes[0]).toMatchObject({
      sentence: 'Der Hund schläft noch.',
      marks: [[4, 8]],
      translation: 'The dog is still asleep.',
      source: { ...source, startMs: 3000, endMs: 5000 },
      around: { before: 'Guten Morgen!', after: 'Dann frühstücken wir.' },
      hasFrame: true,
      hasAudio: true,
    });
    expect(Object.keys(await framesFor(hund))).toEqual([hund.scenes[0]!.id]);

    const sentence = (await getCard(result.made[1]!.cardId))!;
    expect(sentence).toMatchObject({ kind: 'sentence', headword: 'Dann frühstücken wir.' });
    expect(sentence.scenes[0]).toMatchObject({ audioMissing: 'textOnly' });
    expect(sentence.scenes[0]!.hasFrame).toBeFalsy();
  });

  it('copies the picture and sound of a card already made from the same line', async () => {
    const first = await bulkMine(episode, [{ kind: 'word', line: 0, itemKey: 'morgen|noun', headword: 'Morgen', marks: [[6, 12]] }], deps);
    // The first card got its media while watching.
    const card = (await getCard(first.made[0]!.cardId))!;
    await addMined({ lang: 'de', kind: 'word', itemKey: 'gut|adj', headword: 'gut', scene: { sentence: 'Guten Morgen!', marks: [[0, 5]], source: { ...source, startMs: 1000, endMs: 2000 } }, frame: FRAME }, undefined, T0);
    expect(card.scenes[0]!.hasFrame).toBeFalsy();
    const second = await bulkMine(episode, [{ kind: 'sentence', line: 0 }], deps);
    expect(second).toMatchObject({ withMedia: 1, textOnly: 0 });
    expect((await getCard(second.made[0]!.cardId))!.scenes[0]!.hasFrame).toBe(true);
  });

  it('counts duplicates, and one undo takes every card back', async () => {
    const items = [
      { kind: 'sentence' as const, line: 0 },
      { kind: 'sentence' as const, line: 3 },
    ];
    const made = await bulkMine(episode, items, deps);
    expect(made.made).toHaveLength(2);
    expect((await bulkMine(episode, items, deps)).duplicates).toBe(2);
    expect(await undoBulk(made.made, deps)).toBe(2);
    for (const m of made.made) expect(await getCard(m.cardId)).toBeUndefined();
  });
});

describe('cards from the reader (MINE-16)', () => {
  const settings = { autoMineLookups: false, readerVoice: true, readerCover: true };
  const speech = { audio: btoa(String.fromCharCode(0, 0, 0xff, 0x7f, 0, 0x80, 0, 0)), sampleRate: 16_000, voice: 'Thorsten', credit: 'Thorsten-Voice (CC0)' };

  async function readerCard(sentence = 'Gregor Samsa erwachte eines Morgens.', at = T0) {
    const made = await addMined({ lang: 'de', kind: 'word', itemKey: 'erwachen|verb', headword: 'erwachen', scene: { sentence, marks: [[13, 21]], source: { site: 'reader', id: 'book-1', title: 'Die Verwandlung', url: 'reader.html#book-1', startMs: 0, endMs: 0 } } }, undefined, at);
    return { card: made.card, sceneId: made.sceneId! };
  }

  it('reads 16-bit samples and finds a book’s cover', () => {
    expect([...pcm16(speech.audio)]).toEqual([0, 32767 / 32768, -1, 0]);
    const pic = (type: string) => new Blob(['x'], { type });
    expect(coverOf(new Map([['OEBPS/images/p1.jpg', pic('image/jpeg')], ['OEBPS/images/cover.jpg', pic('image/jpeg')]]))).toBeDefined();
    expect(coverOf(new Map([['OEBPS/images/p1.jpg', pic('image/jpeg')]]))).toBeUndefined();
    expect(coverOf(new Map([['cover.svg', pic('image/svg+xml')]]))).toBeUndefined();
  });

  it('gives the card the sentence spoken by the installed voice, and the book’s cover', async () => {
    const { card, sceneId } = await readerCard();
    const speak = vi.fn(async () => speech);
    const out = await addReaderMedia(card, sceneId, {
      speak,
      encode: async () => ({ data: 'data:audio/wav;base64,UklGRg==', mime: 'audio/wav' }),
      files: async () => new Map([['cover.jpeg', new Blob([new Uint8Array([0xff, 0xd8, 0xff])], { type: 'image/jpeg' })]]),
      settings: async () => settings,
    });
    expect(out).toEqual({ audio: true, cover: true });
    expect(speak).toHaveBeenCalledWith('de', 'Gregor Samsa erwachte eines Morgens.');
    const saved = (await getCard(card.id))!;
    expect(saved.scenes[0]).toMatchObject({ hasAudio: true, hasFrame: true });
    const clip = (await audioFor(saved))[sceneId]!;
    expect(clip).toMatchObject({ mime: 'audio/wav', origin: 'voice', voice: 'Thorsten', credit: 'Thorsten-Voice (CC0)', durationMs: 0 });
    expect((await framesFor(saved))[sceneId]).toMatch(/^data:image\/jpeg;base64,/);
  });

  it('does nothing without a voice, when turned off, for long sentences, or for a video card', async () => {
    const quiet = { encode: async () => ({ data: '', mime: '' }), files: async () => new Map<string, Blob>() };
    const { card, sceneId } = await readerCard();
    expect(await addReaderMedia(card, sceneId, { ...quiet, speak: async () => null, settings: async () => settings })).toEqual({ audio: false, cover: false });
    const speak = vi.fn(async () => speech);
    expect(await addReaderMedia(card, sceneId, { ...quiet, speak, settings: async () => ({ ...settings, readerVoice: false, readerCover: false }) })).toEqual({ audio: false, cover: false });
    const long = await readerCard('Lang. '.repeat(MAX_SPOKEN_CHARS / 5), T0 + 1000);
    expect(await addReaderMedia(long.card, long.sceneId, { ...quiet, speak, settings: async () => settings })).toEqual({ audio: false, cover: false });
    expect(speak).not.toHaveBeenCalled();
    const video = await addMined({ lang: 'de', kind: 'sentence', headword: 'Hallo.', scene: { sentence: 'Hallo.', marks: [], source: { ...source, startMs: 0, endMs: 1 } } }, undefined, T0);
    expect(await addReaderMedia(video.card, video.sceneId!, { ...quiet, speak, settings: async () => settings })).toEqual({ audio: false, cover: false });
  });
});
