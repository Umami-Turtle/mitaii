import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AudioClip } from '../lib/capture/clip.ts';
import { adjustSceneAudio, audioFor, deleteSceneAudio, markAudioMissing, markPosterFrame, saveSceneAudio, sceneAudio } from '../lib/capture/store.ts';
import { addMined, framesFor, getCard, putCards, removeScene } from '../lib/cards-db.ts';
import type { MineRequest } from '../lib/cards.ts';
import { closeMain, main, result } from '../lib/db.ts';

vi.mock('../lib/languages.ts', () => ({ engineReady: async () => undefined }));

const request = (sentence: string, frame?: string): MineRequest => ({
  lang: 'de',
  kind: 'word',
  itemKey: 'haus|noun',
  headword: 'Haus',
  scene: { sentence, marks: [], source: { site: 'youtube', id: 'v', title: 't', url: 'u', startMs: 1000, endMs: 3000 } },
  frame,
});

const clip: AudioClip = {
  data: 'data:audio/ogg;base64,AAAA',
  mime: 'audio/ogg',
  durationMs: 4000,
  clipStartMs: 1000,
  clipEndMs: 3000,
  lineStartMs: 1100,
  lineEndMs: 2900,
  speech: true,
  gainDb: 3.5,
  loudness: -23.5,
  playbackRate: 1,
  origin: 'element',
};

beforeEach(() => {
  closeMain();
  globalThis.indexedDB = new IDBFactory();
});
afterEach(() => closeMain());

describe('card audio storage', () => {
  it('stores a clip next to the frame and marks the scene', async () => {
    const { card, sceneId } = await addMined(request('Das Haus.', 'data:image/jpeg;base64,FRAME'), undefined, 1);
    expect(await saveSceneAudio(card.id, sceneId!, clip)).toBe(true);
    const saved = (await getCard(card.id))!;
    expect(saved.scenes[0]!.hasAudio).toBe(true);
    expect(await sceneAudio(sceneId!)).toEqual(clip);
    expect(await audioFor(saved)).toEqual({ [sceneId!]: clip });
    // The frame is untouched.
    expect(await framesFor(saved)).toEqual({ [sceneId!]: 'data:image/jpeg;base64,FRAME' });
  });

  it('keeps why a protected video gave no sound, raises the inbox flag, and drops it with a clip (W32)', async () => {
    const { card, sceneId } = await addMined(request('Das Haus.', 'data:image/jpeg;base64,FRAME'), undefined, 1);
    expect(await markAudioMissing(card.id, sceneId!, 'protectedFirefox')).toBe(true);
    let saved = (await getCard(card.id))!;
    expect(saved.scenes[0]).toMatchObject({ hasAudio: false, audioMissing: 'protectedFirefox' });
    expect(saved.flags).toContain('audio');
    expect(await markAudioMissing('nope', sceneId!, 'protectedFirefox')).toBe(false);
    expect(await saveSceneAudio(card.id, sceneId!, clip)).toBe(true);
    saved = (await getCard(card.id))!;
    expect(saved.scenes[0]!.hasAudio).toBe(true);
    expect(saved.scenes[0]!.audioMissing).toBeUndefined();
    // A scene that has its sound is left alone.
    expect(await markAudioMissing(card.id, sceneId!, 'protectedNeedsTab')).toBe(false);
  });

  it('stores audio for a scene without a frame', async () => {
    const { card, sceneId } = await addMined(request('Ein Haus.'), undefined, 1);
    expect(await saveSceneAudio(card.id, sceneId!, clip)).toBe(true);
    expect(await sceneAudio(sceneId!)).toEqual(clip);
  });

  it('stores nothing when mining was undone before the clip was ready', async () => {
    const { card, sceneId } = await addMined(request('Das Haus.'), undefined, 1);
    await removeScene(card.id, sceneId!);
    expect(await saveSceneAudio(card.id, sceneId!, clip)).toBe(false);
    const db = await main();
    expect(await result(db.transaction('media').objectStore('media').count())).toBe(0);
  });

  it('removing the scene removes its audio', async () => {
    const { card, sceneId } = await addMined(request('Das Haus.', 'data:image/jpeg;base64,F'), undefined, 1);
    await addMined(request('Mein Haus.'), undefined, 2);
    await saveSceneAudio(card.id, sceneId!, clip);
    await removeScene(card.id, sceneId!);
    expect(await sceneAudio(sceneId!)).toBeUndefined();
  });

  it('keeps the picture of the last line of a card already reviewed, which stays (W74)', async () => {
    const { card, sceneId } = await addMined(request('Das Haus.', 'data:image/jpeg;base64,Rg=='), undefined, 1);
    await putCards([{ ...(await getCard(card.id))!, status: 'review', memory: { stability: 3, difficulty: 5, lastReview: 2, reps: 1, lapses: 0 } as never }]);
    expect((await removeScene(card.id, sceneId!)).removedCard).toBe(false);
    const saved = (await getCard(card.id))!;
    expect(saved.scenes).toHaveLength(1);
    expect(Object.keys(await framesFor(saved))).toEqual([sceneId]);
  });

  it('adjusts the played range within the recording', async () => {
    const { card, sceneId } = await addMined(request('Das Haus.'), undefined, 1);
    await saveSceneAudio(card.id, sceneId!, clip);
    const moved = await adjustSceneAudio(sceneId!, 800, 5000);
    expect([moved!.clipStartMs, moved!.clipEndMs]).toEqual([800, 4000]);
    expect((await sceneAudio(sceneId!))!.clipStartMs).toBe(800);
    expect(await adjustSceneAudio('nope', 0, 1)).toBeUndefined();
  });

  it('deletes a clip but keeps the frame, and marks poster frames', async () => {
    const { card, sceneId } = await addMined(request('Das Haus.', 'data:image/jpeg;base64,F'), undefined, 1);
    await saveSceneAudio(card.id, sceneId!, clip);
    await markPosterFrame(sceneId!);
    await deleteSceneAudio(card.id, sceneId!);
    expect(await sceneAudio(sceneId!)).toBeUndefined();
    expect((await getCard(card.id))!.scenes[0]!.hasAudio).toBe(false);
    const db = await main();
    const record = await result(db.transaction('media').objectStore('media').get(sceneId!));
    expect(record).toMatchObject({ data: 'data:image/jpeg;base64,F', frameSource: 'poster' });
  });
});
