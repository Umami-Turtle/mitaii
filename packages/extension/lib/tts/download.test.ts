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
const { installVoice, voiceProgress, forgetVoiceDownloads, requestVoiceAccess, sha256Hex, clearVoiceError, DOWNLOAD_TEXT } = await import('./download.ts');
const { closeVoiceStore, installedVoice, readVoiceFile, removeVoice, VOICES_DB } = await import('./store.ts');

/** Fake files for the German voice: the catalog's sizes and checksums are swapped for these. */
async function fakeVoice(files: Record<string, Uint8Array>) {
  const voice = catalog.VOICES.find((v) => v.lang === 'de')!;
  const original = voice.files.map((f) => ({ ...f }));
  for (const f of voice.files) {
    const bytes = files[f.role]!;
    f.size = bytes.length;
    f.sha256 = await sha256Hex(bytes);
  }
  return { voice, restore: () => voice.files.forEach((f, i) => Object.assign(f, original[i])) };
}

function serve(files: Record<string, Uint8Array>, voice: (typeof catalog.VOICES)[number], seen: string[] = []) {
  return vi.fn(async (url: RequestInfo | URL) => {
    const file = voice.files.find((f) => f.url === String(url));
    seen.push(String(url));
    if (!file) return new Response('missing', { status: 404 });
    return new Response(files[file.role]!.slice());
  }) as unknown as typeof fetch;
}

const model = new Uint8Array(Array.from({ length: 5000 }, (_, i) => i % 251));
const config = new TextEncoder().encode(JSON.stringify({ phoneme_id_map: { a: [14] } }));

let restore = () => {};
beforeEach(async () => {
  fake.current = makePackBrowser();
  forgetVoiceDownloads();
  closeVoiceStore();
  await new Promise((r) => {
    const req = indexedDB.deleteDatabase(VOICES_DB);
    req.onsuccess = req.onerror = () => r(undefined);
  });
  restore = (await fakeVoice({ model, config })).restore;
});
afterEach(() => restore());

describe('downloading a voice', () => {
  it('asks for the voice host, downloads each file, checks it and stores the voice', async () => {
    expect(await requestVoiceAccess()).toBe(true);
    expect(fake.current.browser.permissions.request).toHaveBeenCalledWith({ origins: catalog.VOICE_ORIGINS });
    const voice = catalog.voiceFor('de')!;
    const fetchImpl = serve({ model, config }, voice);
    const work = installVoice('de', { fetch: fetchImpl });
    expect(voiceProgress('de')).toMatchObject({ state: 'downloading', total: model.length + config.length });
    await work;
    expect(voiceProgress('de').state).toBe('idle');
    expect(await installedVoice('de')).toMatchObject({ lang: 'de', id: voice.id, bytes: model.length + config.length });
    expect(await readVoiceFile(voice.id, 'model')).toEqual(model);
    expect(await readVoiceFile(voice.id, 'config')).toEqual(config);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('refuses without permission for the host', async () => {
    await expect(installVoice('de', { fetch: serve({ model, config }, catalog.voiceFor('de')!) })).rejects.toThrow(DOWNLOAD_TEXT.noAccess);
    expect(voiceProgress('de')).toMatchObject({ state: 'error', error: DOWNLOAD_TEXT.noAccess });
    expect(await installedVoice('de')).toBeUndefined();
  });

  it('rejects a damaged file and keeps nothing half-installed', async () => {
    fake.current.granted.add(catalog.VOICE_ORIGINS[0]!).add(catalog.VOICE_ORIGINS[1]!);
    const damaged = model.slice();
    damaged[10] = damaged[10]! ^ 1;
    await expect(installVoice('de', { fetch: serve({ model: damaged, config }, catalog.voiceFor('de')!) })).rejects.toThrow(DOWNLOAD_TEXT.checksum('de_DE-thorsten-medium.onnx'));
    expect(await installedVoice('de')).toBeUndefined();
  });

  it('reports HTTP errors and a lost connection', async () => {
    const voice = catalog.voiceFor('de')!;
    await expect(installVoice('de', { skipAccessCheck: true, fetch: vi.fn(async () => new Response('', { status: 503 })) as unknown as typeof fetch })).rejects.toThrow(DOWNLOAD_TEXT.http(503));
    await expect(installVoice('de', { skipAccessCheck: true, fetch: vi.fn(async () => Promise.reject(new TypeError('offline'))) as unknown as typeof fetch })).rejects.toThrow(DOWNLOAD_TEXT.offline);
    // A second try resumes: files already stored are not fetched again.
    const seen: string[] = [];
    await installVoice('de', { skipAccessCheck: true, fetch: serve({ model, config }, voice, seen) });
    const again: string[] = [];
    await installVoice('de', { skipAccessCheck: true, fetch: serve({ model, config }, voice, again) });
    expect(seen).toHaveLength(2);
    expect(again).toHaveLength(0);
  });

  it('says the disk may be full when the browser cannot store a file (W21: Chromium, a full disk)', async () => {
    fake.current.granted.add(catalog.VOICE_ORIGINS[0]!).add(catalog.VOICE_ORIGINS[1]!);
    const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
      throw new DOMException('Failed to write blobs (IOError)', 'UnknownError');
    });
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await expect(installVoice('de', { fetch: serve({ model, config }, catalog.voiceFor('de')!) })).rejects.toThrow(DOWNLOAD_TEXT.storage);
      expect(voiceProgress('de')).toMatchObject({ state: 'error', error: DOWNLOAD_TEXT.storage });
    } finally {
      put.mockRestore();
      quiet.mockRestore();
    }
    expect(await installedVoice('de')).toBeUndefined();
  });

  it('joins a download already running for the language', async () => {
    const voice = catalog.voiceFor('de')!;
    const fetchImpl = serve({ model, config }, voice);
    const a = installVoice('de', { skipAccessCheck: true, fetch: fetchImpl });
    const b = installVoice('de', { skipAccessCheck: true, fetch: fetchImpl });
    expect(b).toBe(a);
    await Promise.all([a, b]);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('removes a voice and its files', async () => {
    const voice = catalog.voiceFor('de')!;
    await installVoice('de', { skipAccessCheck: true, fetch: serve({ model, config }, voice) });
    await removeVoice(voice.id);
    expect(await installedVoice('de')).toBeUndefined();
    expect(await readVoiceFile(voice.id, 'model')).toBeUndefined();
  });

  it('forgets a failed download’s error once the voice installs, and keeps it to the voice it is about', async () => {
    const voice = catalog.voiceFor('de')!;
    await expect(installVoice('de', { skipAccessCheck: true, fetch: vi.fn(async () => new Response('', { status: 503 })) as unknown as typeof fetch })).rejects.toThrow(DOWNLOAD_TEXT.http(503));
    expect(voiceProgress('de', voice.id)).toMatchObject({ state: 'error', voiceId: voice.id, error: DOWNLOAD_TEXT.http(503) });
    // Another voice of the language does not show this voice's error.
    expect(voiceProgress('de', 'de-some-other-voice')).toMatchObject({ state: 'idle' });
    await installVoice('de', { skipAccessCheck: true, fetch: serve({ model, config }, voice) });
    expect(voiceProgress('de', voice.id)).toMatchObject({ state: 'idle' });
    expect(voiceProgress('de').error).toBeUndefined();
    // Removing a voice clears an error left over too.
    await removeVoice(voice.id);
    await expect(installVoice('de', { voiceId: voice.id, fetch: serve({ model, config }, voice) })).rejects.toThrow(DOWNLOAD_TEXT.noAccess);
    clearVoiceError('de');
    expect(voiceProgress('de')).toMatchObject({ state: 'idle' });
  });

  it('has no voice for a language without one', async () => {
    await expect(installVoice('xx', { skipAccessCheck: true })).rejects.toThrow(DOWNLOAD_TEXT.unknownLanguage);
  });
});

describe('the catalog', () => {
  it('pins every file to a commit and a checksum, and names an open licence', () => {
    for (const v of catalog.VOICES) {
      expect(v.files.length).toBeGreaterThan(0);
      for (const f of v.files) {
        if (v.lang === 'de') continue; // swapped for fakes above
        expect(f.url).toMatch(/^https:\/\/huggingface\.co\/.+\/resolve\/[0-9a-f]{40}\//);
        expect(f.sha256).toMatch(/^[0-9a-f]{64}$/);
      }
      // Open licences need nothing more; any other licence comes with terms the learner accepts first.
      if (v.terms) expect({ 'non-commercial': 'CC BY-NC-SA 4.0', 'openrail-m': 'OpenRAIL-M' }[v.terms]).toBe(v.licence.name);
      else expect(['CC0 (public domain)', 'Apache-2.0']).toContain(v.licence.name);
    }
    expect(catalog.voiceFor('ja-JP')?.engine).toBe(catalog.OFFER_NON_COMMERCIAL_VOICES ? 'piper-japanese' : 'kokoro');
    expect(catalog.voiceFor('zh')?.engine).toBe('piper-pinyin');
    expect(catalog.voiceFor('fr')).toBeUndefined();
  });
});
