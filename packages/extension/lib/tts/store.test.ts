import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makePackBrowser } from '../packs/fake-browser.ts';

const fake = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof makePackBrowser> }));
vi.mock('wxt/browser', () => ({
  get browser() {
    return fake.current.browser;
  },
}));

const catalog = await import('./catalog.ts');
const { installVoice, forgetVoiceDownloads, sha256Hex, voiceProgress, DOWNLOAD_TEXT } = await import('./download.ts');
const store = await import('./store.ts');
const { createTtsHandler, ttsStatus } = await import('./handler.ts');
const { setTermsAccepted } = await import('./terms.ts');
import type { VoiceInfo } from './catalog.ts';

const voice = (id: string) => catalog.VOICES.find((v) => v.id === id)!;
const THORSTEN = voice('de-thorsten-medium-1');
const SUPERTONIC_DE = voice('de-supertonic3-f1-1');
const SUPERTONIC_JA = voice('ja-supertonic3-f1-1');
const KOKORO = voice('ja-kokoro-jf-alpha-1');

/** Small fake files in place of a voice's real ones (same bytes for voices that share files). */
const bytesOf = (url: string) => new TextEncoder().encode(`file at ${url}`);
const restores: (() => void)[] = [];
async function fakeFiles(...voices: VoiceInfo[]) {
  for (const v of voices) {
    const original = v.files.map((f) => ({ ...f }));
    for (const f of v.files) {
      const bytes = bytesOf(f.url);
      f.size = bytes.length;
      f.sha256 = await sha256Hex(bytes);
    }
    restores.push(() => v.files.forEach((f, i) => Object.assign(f, original[i])));
  }
}

function server(fail?: (url: string) => boolean) {
  const seen: string[] = [];
  const fetchImpl = vi.fn(async (url: RequestInfo | URL) => {
    seen.push(String(url));
    if (fail?.(String(url))) throw new TypeError('connection lost');
    return new Response(bytesOf(String(url)).slice());
  }) as unknown as typeof fetch;
  return { fetch: fetchImpl, seen };
}

async function wipe() {
  store.closeVoiceStore();
  await new Promise((r) => {
    const req = indexedDB.deleteDatabase(store.VOICES_DB);
    req.onsuccess = req.onerror = () => r(undefined);
  });
}

beforeEach(async () => {
  fake.current = makePackBrowser();
  forgetVoiceDownloads();
  await wipe();
  await fakeFiles(THORSTEN, SUPERTONIC_DE, SUPERTONIC_JA, KOKORO);
  await setTermsAccepted(SUPERTONIC_JA.id, true);
  await setTermsAccepted(SUPERTONIC_DE.id, true);
});
afterEach(() => {
  for (const restore of restores.splice(0).reverse()) restore();
});

const ids = async () => (await store.downloadedVoices()).map((v) => v.id).sort();
const install = (v: VoiceInfo, fetchImpl: typeof fetch) => installVoice(v.lang, { voiceId: v.id, fetch: fetchImpl, skipAccessCheck: true });
const sum = (v: VoiceInfo) => v.files.reduce((s, f) => s + f.size, 0);

describe('every downloaded voice stays', () => {
  it('keeps the first voice when a second one downloads, and switching back needs no network', async () => {
    const net = server();
    await install(THORSTEN, net.fetch);
    await install(SUPERTONIC_DE, net.fetch);
    expect(await ids()).toEqual([SUPERTONIC_DE.id, SUPERTONIC_JA.id, THORSTEN.id].sort());
    expect(await store.installedVoice('de')).toMatchObject({ id: SUPERTONIC_DE.id });
    const fetched = net.seen.length;
    // Back to Thorsten: no fetch, not even a permission check.
    await installVoice('de', { voiceId: THORSTEN.id, fetch: net.fetch });
    expect(net.seen).toHaveLength(fetched);
    expect(await store.installedVoice('de')).toMatchObject({ id: THORSTEN.id });
    expect(await store.readVoiceFile(THORSTEN.id, 'model')).toEqual(bytesOf(THORSTEN.files[0]!.url));
    expect(await store.readVoiceFile(SUPERTONIC_DE.id, 'vocoder')).toEqual(bytesOf(SUPERTONIC_DE.files[1]!.url));
  });

  it('stores files shared by two voices once: Supertonic for Japanese makes it usable for German at once', async () => {
    const net = server();
    await install(SUPERTONIC_JA, net.fetch);
    expect(net.seen).toHaveLength(SUPERTONIC_JA.files.length);
    expect(await ids()).toEqual([SUPERTONIC_DE.id, SUPERTONIC_JA.id].sort());
    // Japanese uses it; German keeps whatever it had (nothing here) until the learner picks it.
    expect(await store.installedVoice('ja')).toMatchObject({ id: SUPERTONIC_JA.id });
    expect(await store.installedVoice('de')).toBeUndefined();
    const status = await ttsStatus();
    expect(status.storage).toBe(sum(SUPERTONIC_JA));
    expect(status.voices.find((v) => v.id === SUPERTONIC_DE.id)).toMatchObject({ installed: true, inUse: false });
    // Using it for German: no download.
    const handle = createTtsHandler(() => ({ analyze: async () => [], callHost: async () => ({ ok: true }) }));
    expect(await handle({ type: 'tts:use', voiceId: SUPERTONIC_DE.id }, {})).toBe(true);
    expect(net.seen).toHaveLength(SUPERTONIC_JA.files.length);
    expect(await store.installedVoice('de')).toMatchObject({ id: SUPERTONIC_DE.id });
  });

  it('removes one voice on its own, deleting only the files no other downloaded voice uses', async () => {
    const net = server();
    await install(THORSTEN, net.fetch);
    await install(SUPERTONIC_DE, net.fetch);
    await install(KOKORO, net.fetch);
    expect((await ttsStatus()).storage).toBe(sum(THORSTEN) + sum(SUPERTONIC_DE) + sum(KOKORO));

    // Supertonic for German goes; Japanese still has it, so its files stay.
    expect(await store.removeVoice(SUPERTONIC_DE.id)).toMatchObject({ id: THORSTEN.id });
    expect(await ids()).toEqual([KOKORO.id, SUPERTONIC_JA.id, THORSTEN.id].sort());
    expect(await store.hasVoiceBlob(SUPERTONIC_DE.files[0]!.sha256)).toBe(true);
    // Removing the Japanese one too frees them.
    await store.removeVoice(SUPERTONIC_JA.id);
    expect(await store.hasVoiceBlob(SUPERTONIC_DE.files[0]!.sha256)).toBe(false);
    expect(await store.hasVoiceBlob(THORSTEN.files[0]!.sha256)).toBe(true);
    expect((await ttsStatus()).storage).toBe(sum(THORSTEN) + sum(KOKORO));
    // Kokoro was in use for Japanese and stays so; Thorsten too.
    expect(await store.installedVoice('ja')).toMatchObject({ id: KOKORO.id });
    expect(await store.installedVoice('de')).toMatchObject({ id: THORSTEN.id });
  });

  it('switches the language to another downloaded voice when the one in use is removed, or to none', async () => {
    const net = server();
    await install(SUPERTONIC_DE, net.fetch);
    await install(THORSTEN, net.fetch);
    const handle = createTtsHandler(() => ({ analyze: async () => [], callHost: async () => ({ ok: true }) }));
    expect(await handle({ type: 'tts:remove', lang: 'de' }, {})).toBe(true);
    expect(await store.installedVoice('de')).toMatchObject({ id: SUPERTONIC_DE.id });
    expect(await handle({ type: 'tts:remove', lang: 'de', voiceId: SUPERTONIC_DE.id }, {})).toBe(true);
    expect(await store.installedVoice('de')).toBeUndefined();
    // Japanese still has Supertonic: its files stay.
    expect(await store.readVoiceFile(SUPERTONIC_JA.id, 'model')).toEqual(bytesOf(SUPERTONIC_JA.files[0]!.url));
  });

  it('refuses to use a voice that is not downloaded, or whose terms are not accepted', async () => {
    const handle = createTtsHandler(() => ({ analyze: async () => [], callHost: async () => ({ ok: true }) }));
    await expect(handle({ type: 'tts:use', voiceId: THORSTEN.id }, {}) as Promise<unknown>).rejects.toThrow(DOWNLOAD_TEXT.notDownloaded);
    await install(SUPERTONIC_JA, server().fetch);
    await setTermsAccepted(SUPERTONIC_DE.id, false);
    await expect(handle({ type: 'tts:use', voiceId: SUPERTONIC_DE.id }, {}) as Promise<unknown>).rejects.toThrow(DOWNLOAD_TEXT.terms);
    expect(await store.installedVoice('de')).toBeUndefined();
  });
});

describe('an interrupted download', () => {
  it('never counts as downloaded, and the next try fetches only the files still missing', async () => {
    const vocoder = SUPERTONIC_DE.files.find((f) => f.role === 'vocoder')!.url;
    const broken = server((url) => url === vocoder);
    await expect(install(SUPERTONIC_DE, broken.fetch)).rejects.toThrow(DOWNLOAD_TEXT.offline);
    expect(voiceProgress('de', SUPERTONIC_DE.id).state).toBe('error');
    expect(await ids()).toEqual([]);
    expect(await store.installedVoice('de')).toBeUndefined();
    expect((await ttsStatus()).storage).toBe(0);
    // The file before the break is kept (checked), the rest is fetched.
    const again = server();
    await install(SUPERTONIC_DE, again.fetch);
    expect(again.seen).not.toContain(SUPERTONIC_DE.files[0]!.url);
    expect(again.seen).toContain(vocoder);
    expect(again.seen).toHaveLength(SUPERTONIC_DE.files.length - 1);
    expect(await store.installedVoice('de')).toMatchObject({ id: SUPERTONIC_DE.id });
  });

  it('leaves the files of a download still running when another voice is removed', async () => {
    await install(THORSTEN, server().fetch);
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const vocoder = SUPERTONIC_DE.files.find((f) => f.role === 'vocoder')!.url;
    const slow = vi.fn(async (url: RequestInfo | URL) => {
      if (String(url) === vocoder) await gate;
      return new Response(bytesOf(String(url)).slice());
    }) as unknown as typeof fetch;
    const running = install(SUPERTONIC_DE, slow);
    await vi.waitFor(() => expect(slow).toHaveBeenCalledTimes(2));
    const handle = createTtsHandler(() => ({ analyze: async () => [], callHost: async () => ({ ok: true }) }));
    await handle({ type: 'tts:remove', lang: 'de', voiceId: THORSTEN.id }, {});
    expect(await store.hasVoiceBlob(SUPERTONIC_DE.files[0]!.sha256)).toBe(true);
    release();
    await running;
    expect(slow).toHaveBeenCalledTimes(SUPERTONIC_DE.files.length);
    expect(await store.installedVoice('de')).toMatchObject({ id: SUPERTONIC_DE.id });
  });
});

describe('carrying over the store of version 1 (one voice per language)', () => {
  async function writeV1(records: { lang: string; id: string; files: { role: string; sha256: string; data: Uint8Array }[] }[]) {
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open(store.VOICES_DB, 1);
      req.onupgradeneeded = () => {
        req.result.createObjectStore('voices', { keyPath: 'lang' });
        req.result.createObjectStore('files', { keyPath: ['voice', 'role'] });
      };
      req.onsuccess = () => {
        const d = req.result;
        const tx = d.transaction(['voices', 'files'], 'readwrite');
        for (const r of records) {
          tx.objectStore('voices').put({ lang: r.lang, id: r.id, bytes: r.files.reduce((s, f) => s + f.data.length, 0), installedAt: 7 });
          for (const f of r.files) tx.objectStore('files').put({ voice: r.id, role: f.role, sha256: f.sha256, data: f.data.slice().buffer });
        }
        tx.oncomplete = () => {
          d.close();
          resolve();
        };
        tx.onerror = () => reject(tx.error);
      };
      req.onerror = () => reject(req.error);
    });
  }
  const v1Files = (v: VoiceInfo) => v.files.map((f) => ({ role: f.role, sha256: f.sha256, data: bytesOf(f.url) }));

  it('keeps each language’s voice, in use and readable, without a new download', async () => {
    await writeV1([
      { lang: 'de', id: THORSTEN.id, files: v1Files(THORSTEN) },
      { lang: 'ja', id: SUPERTONIC_JA.id, files: v1Files(SUPERTONIC_JA) },
    ]);
    store.closeVoiceStore();
    expect(await store.installedVoice('de')).toMatchObject({ id: THORSTEN.id, installedAt: 7 });
    expect(await store.installedVoice('ja')).toMatchObject({ id: SUPERTONIC_JA.id });
    expect(await store.readVoiceFile(THORSTEN.id, 'config')).toEqual(bytesOf(THORSTEN.files[1]!.url));
    expect(await store.readVoiceFile(SUPERTONIC_JA.id, 'style')).toEqual(bytesOf(SUPERTONIC_JA.files.find((f) => f.role === 'style')!.url));
    // Supertonic's files also make the German entry available.
    expect(await ids()).toEqual([SUPERTONIC_DE.id, SUPERTONIC_JA.id, THORSTEN.id].sort());
    expect((await ttsStatus()).storage).toBe(sum(THORSTEN) + sum(SUPERTONIC_JA));
    const net = server();
    await install(THORSTEN, net.fetch);
    expect(net.seen).toHaveLength(0);
  });

  it('keeps the files of a version 1 download that was interrupted, for the download to resume', async () => {
    const first = THORSTEN.files[0]!;
    // Files written, but no `voices` record: the download stopped before it finished.
    await writeV1([]);
    await new Promise<void>((resolve) => {
      const req = indexedDB.open(store.VOICES_DB, 1);
      req.onsuccess = () => {
        const tx = req.result.transaction('files', 'readwrite');
        tx.objectStore('files').put({ voice: THORSTEN.id, role: first.role, sha256: first.sha256, data: bytesOf(first.url).slice().buffer });
        tx.oncomplete = () => {
          req.result.close();
          resolve();
        };
      };
    });
    store.closeVoiceStore();
    expect(await ids()).toEqual([]);
    expect(await store.hasVoiceBlob(first.sha256)).toBe(true);
    const net = server();
    await install(THORSTEN, net.fetch);
    expect(net.seen).toEqual([THORSTEN.files[1]!.url]);
  });
});
