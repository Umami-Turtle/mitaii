/**
 * W51: saved lines keep the picture and sound of their moment (SUB-78) until a card is made from them or
 * they are removed, within the space allowed; a card made later takes them; saved lines, their media and
 * clips (MINE-09) go into backups, downloaded backup files and the export, and come back.
 */
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { unzipSync } from 'fflate';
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
        remove: async (keys: string | string[]) => {
          for (const k of Array.isArray(keys) ? keys : [keys]) local.delete(k);
        },
      },
      onChanged: { addListener() {}, removeListener() {} },
    },
    runtime: { getURL: (p: string) => `chrome-extension://test${p}` },
  },
}));
vi.mock('../lib/languages.ts', () => ({ engineReady: async () => undefined, analyzeLines: async () => [] }));

const { allBookmarks, loadBookmarks, onBookmarksRemoved, removeBookmark, toggleBookmark } = await import('../lib/bookmarks.ts');
const { deleteMoment, enforceMomentCap, momentId, momentMedia, momentsOf, momentStorage, removeAllMoments, saveMomentAudio, saveMomentFrame } = await import('../lib/capture/moments.ts');
const { addMined, getCard } = await import('../lib/cards-db.ts');
const { audioFor, clipStorage, removeClips, saveSceneClip, sceneClip } = await import('../lib/capture/store.ts');
const { closeMain, main, result } = await import('../lib/db.ts');
const { dumpMain, restoreMain } = await import('../lib/portability/snapshot.ts');
const { buildExport, readBackupFile } = await import('../lib/portability/export.ts');
const { closeBackups, takeBackup } = await import('../lib/portability/backups.ts');
type AudioClip = import('../lib/capture/clip.ts').AudioClip;

// The background's wiring (lib/mining/handler.ts): a saved line that goes away takes its media along.
onBookmarksRemoved((ids) => void Promise.all(ids.map(deleteMoment)));

const T0 = Date.UTC(2026, 11, 20, 10);
const FRAME = `data:image/jpeg;base64,${btoa('frame-bytes-'.repeat(20))}`;
const sound = (data = btoa('ogg-sound-'.repeat(30))): AudioClip => ({
  data: `data:audio/ogg;base64,${data}`,
  mime: 'audio/ogg',
  durationMs: 3000,
  clipStartMs: 500,
  clipEndMs: 2500,
  lineStartMs: 600,
  lineEndMs: 2400,
  speech: true,
  gainDb: 1,
  loudness: -21,
  playbackRate: 1,
  origin: 'element',
});
const line = (text: string, startMs = 10_000) => ({ lang: 'de', text, translation: 'The dog sleeps.', around: { before: 'Schau mal.', after: 'Psst!' }, source: { site: 'youtube' as const, id: 'vid', title: 'Folge 1', url: 'https://example.test/v', startMs, endMs: startMs + 2000 } });
const settle = () => new Promise((r) => setTimeout(r, 30));

beforeEach(() => {
  closeMain();
  closeBackups();
  globalThis.indexedDB = new IDBFactory();
  local.clear();
});
afterEach(() => {
  closeMain();
  closeBackups();
});

async function savedWithMoment(text: string, startMs?: number) {
  const { bookmark } = await toggleBookmark(line(text, startMs));
  expect(await saveMomentFrame('de', bookmark.id, FRAME)).toBe(true);
  expect(await saveMomentAudio('de', bookmark.id, sound())).toBe(true);
  return bookmark;
}

describe('a saved line’s moment (SUB-78)', () => {
  it('keeps the picture and sound, and only for a line still saved', async () => {
    const b = await savedWithMoment('Der Hund schläft.');
    expect(await momentsOf('de')).toEqual({ [b.id]: { frame: true, audio: true, bytes: expect.any(Number) } });
    const media = await momentMedia(b.id);
    expect(media.frame).toMatch(/^data:image\/jpeg;base64,/);
    expect(media.audio?.mime).toBe('audio/ogg');
    // B pressed twice before the picture arrived: nothing is kept.
    expect(await saveMomentFrame('de', 'not-saved', FRAME)).toBe(false);
    expect(Object.keys(await momentsOf('de'))).toEqual([b.id]);
  });

  it('goes away with the line (B again, or removed on the cards page)', async () => {
    const a = await savedWithMoment('Der Hund schläft.');
    const b = await savedWithMoment('Die Katze auch.', 20_000);
    await toggleBookmark(line('Der Hund schläft.'));
    await settle();
    expect(Object.keys(await momentsOf('de'))).toEqual([b.id]);
    expect(await removeBookmark('de', b.id)).toBe(true);
    await settle();
    expect(await momentsOf('de')).toEqual({});
    expect(a.id).not.toBe(b.id);
  });

  it('stays within the space allowed: the oldest lose their media first, the lines stay', async () => {
    const a = await savedWithMoment('Eins.', 1000);
    await new Promise((r) => setTimeout(r, 5));
    const b = await savedWithMoment('Zwei.', 2000);
    const each = (await momentsOf('de'))[a.id]!.bytes;
    expect(await enforceMomentCap(each + 10)).toBe(1);
    expect(Object.keys(await momentsOf('de'))).toEqual([b.id]);
    expect((await loadBookmarks('de')).map((x) => x.text).sort()).toEqual(['Eins.', 'Zwei.']);
    expect(await momentStorage()).toEqual({ count: 1, bytes: each });
    expect(await removeAllMoments()).toEqual({ count: 1, bytes: each });
    expect((await loadBookmarks('de')).length).toBe(2);
  });

  it('gives its picture and sound to the card made from it, and the next card from the same line takes them from that card', async () => {
    const b = await savedWithMoment('Der Hund schläft.');
    const scene = { sentence: b.text, marks: [[4, 8]] as [number, number][], translation: b.translation, around: b.around, source: b.source };
    const first = await addMined({ lang: 'de', kind: 'word', itemKey: 'hund|noun', headword: 'Hund', scene, savedLine: { lang: 'de', id: b.id } }, undefined, T0);
    expect(first.card.scenes[0]).toMatchObject({ hasFrame: true, hasAudio: true, around: { before: 'Schau mal.', after: 'Psst!' } });
    expect((await audioFor(first.card))[first.sceneId!]?.mime).toBe('audio/ogg');
    // The moment moved to the card.
    expect(await momentsOf('de')).toEqual({});
    await settle();
    expect((await loadBookmarks('de'))[0]!.cards).toEqual([{ cardId: first.card.id, sceneId: first.sceneId, headword: 'Hund' }]);

    const second = await addMined({ lang: 'de', kind: 'word', itemKey: 'schlafen|verb', headword: 'schlafen', scene: { ...scene, marks: [[9, 16]] }, savedLine: { lang: 'de', id: b.id } }, undefined, T0 + 1000);
    expect(second.card.scenes[0]).toMatchObject({ hasFrame: true, hasAudio: true });
    // The first card keeps its own.
    expect((await getCard(first.card.id))!.scenes[0]).toMatchObject({ hasFrame: true, hasAudio: true });
  });
});

describe('clips (MINE-09) in storage', () => {
  async function cardWithClip(bytes = 5000) {
    const made = await addMined({ lang: 'de', kind: 'sentence', headword: 'Der Hund schläft.', scene: { sentence: 'Der Hund schläft.', marks: [], source: line('x').source } }, undefined, T0);
    const data = `data:video/webm;base64,${btoa('v'.repeat(bytes))}`;
    return { made, data, saved: await saveSceneClip(made.card.id, made.sceneId!, { data, mime: 'video/webm', lineStartMs: 400, durationMs: 3000 }, 1_000_000) };
  }

  it('keeps a clip as a file within the space allowed, and says why not otherwise', async () => {
    const { made, saved } = await cardWithClip();
    expect(saved).toEqual({ saved: true });
    expect((await getCard(made.card.id))!.scenes[0]!.hasClip).toBe(true);
    expect(await clipStorage()).toEqual({ count: 1, bytes: 5000 });
    expect(await sceneClip(made.sceneId!)).toMatchObject({ mime: 'video/webm', lineStartMs: 400, durationMs: 3000 });
    expect(await saveSceneClip(made.card.id, made.sceneId!, { data: `data:video/webm;base64,${btoa('v'.repeat(999_000))}` }, 1_000_000)).toEqual({ saved: false, missing: 'storageFull' });
    expect(await saveSceneClip(made.card.id, made.sceneId!, { data: 'not a data url' }, 1_000_000)).toEqual({ saved: false, missing: 'unsupported' });
    expect(await removeClips()).toEqual({ count: 1, bytes: 5000 });
    expect((await getCard(made.card.id))!.scenes[0]!.hasClip).toBeFalsy();
  });
});

describe('saved lines in backups and the export', () => {
  it('a snapshot carries saved lines, their media and clips, and a restore puts them back', async () => {
    const b = await savedWithMoment('Der Hund schläft.');
    const made = await addMined({ lang: 'de', kind: 'sentence', headword: 'Eine Zeile.', scene: { sentence: 'Eine Zeile.', marks: [], source: line('x').source } }, undefined, T0);
    await saveSceneClip(made.card.id, made.sceneId!, { data: `data:video/webm;base64,${btoa('clip')}`, mime: 'video/webm', lineStartMs: 10, durationMs: 900 }, 1_000_000);
    const snapshot = JSON.parse(JSON.stringify(await dumpMain({ media: true }, T0)));
    expect(snapshot.extras.savedLines).toEqual({ 'lineBookmarks:de': [expect.objectContaining({ id: b.id, text: 'Der Hund schläft.' })] });
    const clipRow = snapshot.stores.media.rows.find((r: { id: string }) => r.id === made.sceneId);
    expect(clipRow.clip).toBeUndefined();
    expect(clipRow.clipData).toBe(`data:video/webm;base64,${btoa('clip')}`);

    // Everything gone, then restored.
    closeMain();
    globalThis.indexedDB = new IDBFactory();
    local.clear();
    const written = await restoreMain(snapshot);
    expect(written.savedLines).toBe(1);
    expect((await loadBookmarks('de')).map((x) => x.id)).toEqual([b.id]);
    expect(await momentsOf('de')).toEqual({ [b.id]: { frame: true, audio: true, bytes: expect.any(Number) } });
    expect((await sceneClip(made.sceneId!))?.data).toBe(`data:video/webm;base64,${btoa('clip')}`);
  });

  it('a backup from before saved lines were backed up leaves them alone', async () => {
    await savedWithMoment('Der Hund schläft.');
    const old = await dumpMain({ media: false }, T0);
    delete old.extras;
    await restoreMain(old, { keepMediaIfMissing: true });
    expect((await loadBookmarks('de')).length).toBe(1);
  });

  it('a daily backup sees a new saved line as a change', async () => {
    const first = await takeBackup('auto', T0);
    expect((await takeBackup('auto', T0 + 1000)).id).toBe(first.id);
    await toggleBookmark(line('Neu.'));
    expect((await takeBackup('auto', T0 + 2000)).id).not.toBe(first.id);
  });

  it('the export has saved-lines.csv and the media as files, and reading the zip gives them back', async () => {
    const b = await savedWithMoment('Der Hund schläft.');
    const made = await addMined({ lang: 'de', kind: 'sentence', headword: 'Eine Zeile.', scene: { sentence: 'Eine Zeile.', marks: [], source: line('x').source } }, undefined, T0);
    await saveSceneClip(made.card.id, made.sceneId!, { data: `data:video/webm;base64,${btoa('clip')}`, mime: 'video/webm', lineStartMs: 10, durationMs: 900 }, 1_000_000);
    const exported = await buildExport(await dumpMain({ media: true }, T0));
    const files = unzipSync(exported.bytes);
    const csv = new TextDecoder().decode(files['saved-lines.csv']);
    expect(csv.split(/\r?\n/)[0]).toBe('id,language,line,translation,source,source_url,start_seconds,end_seconds,saved,cards,picture,sound');
    expect(csv).toContain(`${b.id},de,Der Hund schläft.,The dog sleeps.,Folge 1,https://example.test/v,10.00,12.00`);
    const picture = Object.keys(files).find((f) => f.startsWith(`media/moment_${b.id}`) && f.endsWith('.jpg'));
    expect(picture).toBeDefined();
    expect(csv).toContain(picture!);
    expect(Object.keys(files).some((f) => f.endsWith('-clip.webm'))).toBe(true);
    expect(new TextDecoder().decode(files['README.txt'])).toContain('saved-lines.csv');

    const back = readBackupFile(exported.bytes);
    const rows = back.stores.media!.rows as { id: string; clipData?: string; data?: string; audio?: AudioClip }[];
    expect(rows.find((r) => r.id === made.sceneId)?.clipData).toBe(`data:video/webm;base64,${btoa('clip')}`);
    const moment = rows.find((r) => r.id === momentId(b.id))!;
    expect(moment.data).toMatch(/^data:image\/jpeg;base64,/);
    expect(moment.audio?.mime).toBe('audio/ogg');
    expect((back.extras?.savedLines as Record<string, unknown[]>)['lineBookmarks:de']).toHaveLength(1);
    expect(await allBookmarks()).toEqual(back.extras?.savedLines);
    // The media store is the one the zip filled.
    const db = await main();
    expect(await result(db.transaction('media').objectStore('media').count())).toBeGreaterThan(0);
  });
});
