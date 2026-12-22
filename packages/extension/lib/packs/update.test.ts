/** W75: dictionary updates as data (DICT-24), stored entry numbers across versions, and staying ready (PLAT-18). */
import 'fake-indexeddb/auto';
import type { Entry } from '@mitaii/engine/view';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makePackBrowser } from './fake-browser.ts';

const fake = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof makePackBrowser> }));
fake.current = makePackBrowser();
vi.mock('wxt/browser', () => ({ get browser() { return fake.current.browser; } }));
vi.mock('@mitaii/engine', () => ({
  MANIFEST_FILE: 'dictionary.json',
  PACK_FILE: 'dictionary.pack',
  initEngine: async () => {},
  onEngineReset: () => {},
  splitWordsIn: (_: string, lines: string[]) => lines.map(() => []),
  shortGloss: () => '',
  loadLanguage: (bytes: Uint8Array) => {
    const entries = JSON.parse(new TextDecoder().decode(bytes)) as Entry[];
    return {
      entries: (ids: number[]) => entries.filter((e) => ids.includes(e.id)),
      lookup: (keys: string[]) => new Map(keys.map((k) => [k, entries.filter((e) => e.keys.includes(k))])),
      setUserWords: () => {},
      analyze: (lines: string[]) => lines.map(() => []),
    };
  },
}));

const entry = (id: number, headword: string): Entry => ({ id, headword, pos: [], keys: [headword], senses: [{ glosses: [headword.toLowerCase()] }] });
const PACKS: Record<string, Entry[]> = { old: [entry(1, 'Haus'), entry(2, 'Tür')], new: [entry(1, 'Aal'), entry(2, 'Haus'), entry(3, 'Tür')] };
const { PACK_INDEX_URL, UPDATE_CHECK_MS } = await import('./config.ts');
const { forgetReleaseIndex, sha256Hex } = await import('./download.ts');
const { closePackStore, readStoredFile, storedPack, updateStoredPack, PACKS_DB } = await import('./store.ts');

/** The packs site, offering `version`. */
async function offer(version: string) {
  const files: Record<string, Uint8Array> = {
    'dictionary.json': new TextEncoder().encode(JSON.stringify({ lang: 'de', version, glossLang: 'en', entries: 'dictionary.pack', sources: [], entryCount: 3 })),
    'dictionary.pack': new TextEncoder().encode(JSON.stringify(PACKS[version])),
  };
  const list = await Promise.all(Object.entries(files).map(async ([path, bytes]) => ({ path, asset: `${version}/${path}`, size: bytes.length, sha256: await sha256Hex(bytes) })));
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
    const url = String(input);
    if (url === PACK_INDEX_URL) return new Response(JSON.stringify({ format: 2, created: '', base: 'https://packs.test/', languages: [{ lang: 'de', version, size: 1, files: list }] }));
    const found = url.startsWith('https://packs.test/') && files[url.slice(`https://packs.test/${version}/`.length)];
    return found ? new Response(found as Uint8Array<ArrayBuffer>) : new Response('', { status: 404 });
  }));
  forgetReleaseIndex();
}
/** The background started again, as it does whenever it was idle: every module begins anew. */
async function background() {
  vi.resetModules();
  closePackStore();
  return import('../languages.ts');
}

beforeEach(() => { fake.current = makePackBrowser(); });
afterEach(async () => {
  vi.unstubAllGlobals();
  closePackStore();
  await new Promise<void>((resolve) => { const r = indexedDB.deleteDatabase(PACKS_DB); r.onsuccess = r.onerror = r.onblocked = () => resolve(); });
});

describe('an update of a dictionary', () => {
  it('comes by itself, waits while pages may be open, and is used from the next browser start on', async () => {
    await offer('old');
    let run = await background();
    await run.analyzeLines('de', ['Haus']); // no pack yet: downloaded by itself, used at once
    await vi.waitFor(async () => expect((await storedPack('de'))?.version).toBe('old'));

    await offer('new');
    run = await background();
    await run.analyzeLines('de', ['Haus']);
    expect((await storedPack('de'))?.held).toBeUndefined(); // checked less than a day ago

    await updateStoredPack('de', (p) => ({ ...p, checkedAt: Date.now() - UPDATE_CHECK_MS - 1 }));
    run = await background();
    await run.analyzeLines('de', ['Haus']);
    await vi.waitFor(async () => expect((await storedPack('de'))?.held?.version).toBe('new'));

    run = await background(); // stopped and started again within the session: the open page's numbers still hold
    expect((await run.entriesById('de', [1]))[0]?.headword).toBe('Haus');

    fake.current.session.clear(); // the browser starts
    run = await background();
    expect((await run.entriesById('de', [1]))[0]?.headword).toBe('Aal');
    expect(await storedPack('de')).toMatchObject({ version: 'new' });
    expect((await storedPack('de'))?.held).toBeUndefined();
    expect(await readStoredFile('de', 'old', 'dictionary.pack')).toBeUndefined();

    // A card made with the old version keeps its word.
    expect((await run.entryForWord('de', 1, 'Haus'))?.id).toBe(2);
    expect((await run.entryForWord('de', 3, 'Tür'))?.id).toBe(3);
    expect((await run.entryForWord('de', 3, 'die Tür'))?.id).toBe(3);
  });
});

describe('staying ready', () => {
  it('asks for the language when the learner comes back, and only then', async () => {
    const { warmOnReturn } = await import('./warm.ts');
    vi.useFakeTimers({ now: 1_000_000 });
    const window = new EventTarget();
    vi.stubGlobal('window', window);
    const ask = vi.fn(async () => null);
    const stop = warmOnReturn('de', ask);
    window.dispatchEvent(new Event('pointermove'));
    expect(ask).not.toHaveBeenCalled(); // the page has only just asked for its lines
    vi.advanceTimersByTime(60_000);
    expect(ask).not.toHaveBeenCalled(); // nobody there
    window.dispatchEvent(new Event('pointermove'));
    window.dispatchEvent(new Event('keydown'));
    expect(ask.mock.calls).toEqual([[{ type: 'packs:warm', lang: 'de' }]]);
    stop();
    vi.advanceTimersByTime(60_000);
    window.dispatchEvent(new Event('play'));
    expect(ask).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });
});
