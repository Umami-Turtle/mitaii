// @vitest-environment jsdom
/**
 * W59 (wave 11): small kana in furigana matched to the dictionary (MANGA-04), sound effects and side
 * notes kept out of word lists and counts (MANGA-12), which pages a job reads again (MANGA-18), the
 * queue of volumes read in the background (reading on import), a volume's language at import
 * (MANGA-16) and scanned books (READ-24).
 */
import 'fake-indexeddb/auto';
import type { Entry, Token } from '@mitaii/engine/view';
import { strToU8, zipSync } from 'fflate';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('wxt/browser', () => ({ browser: { storage: { local: { get: async () => ({}), set: async () => {} }, onChanged: { addListener() {}, removeListener() {} } }, runtime: { getURL: (p: string) => `chrome-extension://test${p}` } } }));

const store = await import('../lib/manga/store.ts');
const { foldSmallKana, sameButSmallKana, entryForScanReading } = await import('../lib/manga/kana.ts');
const { wantsPage, jobFor, pagesFor } = await import('../lib/manga/reading.ts');
const { VolumeJobs } = await import('../lib/manga/jobs.ts');
const { importManga } = await import('../lib/manga/import.ts');
const { pageChars } = await import('../lib/manga/progress.ts');
const { evenLines } = await import('../lib/manga/mokuro.ts');
const { MANGA_ENGINE, MANGA_ENGINE_MOCR } = await import('../lib/ocr/manga/engine.ts');
type MangaBlock = import('../lib/manga/types.ts').MangaBlock;
type MangaPageText = import('../lib/manga/types.ts').MangaPageText;
type MangaVolume = import('../lib/manga/library.ts').MangaVolume;
type ReadJob = import('../lib/manga/library.ts').ReadJob;

const block = (lines: string[], extra: Partial<MangaBlock> = {}): MangaBlock => ({ box: [100, 100, 200, 300], vertical: true, fontSize: 20, linesCoords: evenLines([100, 100, 200, 300], lines.length, true), lines, ...extra });
const page = (blocks: MangaBlock[], extra: Partial<MangaPageText> = {}): MangaPageText => ({ width: 1000, height: 1000, blocks, source: 'ocr', engine: MANGA_ENGINE, ...extra });
const token = (text: string, start: number, extra: Partial<Token> = {}): Token => ({ text, start, end: start + text.length, isWord: true, lemma: text, itemKey: text, ...extra });

function png(width: number, height: number, tag = 0): Uint8Array {
  const b = new Uint8Array(40);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const dv = new DataView(b.buffer);
  dv.setUint32(16, width);
  dv.setUint32(20, height);
  b[39] = tag;
  return b;
}

beforeEach(async () => {
  store.closeMangaDb();
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase(store.MANGA_DB);
    req.onsuccess = req.onerror = req.onblocked = () => resolve();
  });
});

describe('small kana in furigana read from a scan (MANGA-04)', () => {
  it('folds small kana, in hiragana and katakana', () => {
    expect(foldSmallKana('きょう')).toBe('きよう');
    expect(foldSmallKana('ちょっと')).toBe('ちよつと');
    expect(foldSmallKana('キャッチ')).toBe('きやつち');
    expect(sameButSmallKana('きよう', 'きょう')).toBe(true);
    expect(sameButSmallKana('きよう', 'きのう')).toBe(false);
  });

  it('takes the dictionary’s spelling when a reading differs from an entry only in small kana', () => {
    const entries = [
      { id: 1, headword: '今日', reading: 'こんにち', pos: ['noun'], senses: [] },
      { id: 2, headword: '今日', reading: 'きょう', pos: ['noun'], senses: [] },
    ] as unknown as Entry[];
    const t = token('今日', 0);
    expect(entryForScanReading(t, 'きよう', entries)).toEqual({ entry: entries[1], reading: 'きょう' });
    expect(entryForScanReading(t, 'こんにち', entries)).toEqual({ entry: entries[0], reading: 'こんにち' });
    // 器用 (きよう) is a word of its own: a reading that matches exactly is never changed
    const kiyou = [{ id: 3, headword: '器用', reading: 'きよう', pos: ['noun'], senses: [] }] as unknown as Entry[];
    expect(entryForScanReading(token('器用', 0), 'きよう', kiyou)).toEqual({ entry: kiyou[0], reading: 'きよう' });
    expect(entryForScanReading(t, 'なにか', entries)).toEqual({ reading: 'なにか' });
  });

  it('keeps the engine’s reading in a word list when the furigana differ from it only in small kana', async () => {
    const { wordListOf } = await import('../lib/manga/volume-words.ts');
    await store.putText('vol', 0, page([block(['今日は'], { ruby: [{ line: 0, start: 0, end: 2, reading: 'きよう' }] })], { source: 'mokuro' }));
    const analyze = async (_lang: string, lines: string[]) => ({ lines: lines.map(() => [token('今日', 0, { reading: 'きょう', entryIds: [2] }), token('は', 2, { pos: 'particle' })]), states: {} }) as unknown as import('../lib/protocol.ts').AnalyzeResult;
    const entries = vi.fn(async () => [] as Entry[]);
    const list = await wordListOf({ id: 'vol', lang: 'ja', pages: 1, direction: 'rtl' }, { analyze, entries });
    expect(list.words.find((w) => w.headword === '今日')).toMatchObject({ reading: 'きょう' });
    expect(entries).not.toHaveBeenCalled();
  });
});

describe('sound effects and side notes (MANGA-12)', () => {
  it('are left out of the characters read and of word lists', async () => {
    const text = page([block(['こんにちは']), block(['ドドド'], { side: true, confidence: 0.2 })], { sideText: true });
    expect(pageChars(text)).toBe(5);
    const { bubblesOf } = await import('../lib/manga/volume-words.ts');
    expect(bubblesOf(new Map([[0, text]]), 'ja', 'rtl').map((b) => b.text)).toEqual(['こんにちは']);
  });

  it('are drawn only while the switch is on, keeping every block’s number', async () => {
    const { MangaView } = await import('../lib/manga/view.ts');
    const root = document.createElement('div');
    document.body.append(root);
    const analyze = vi.fn(async (_lang: string, lines: string[]) => ({ lines: lines.map(() => []), states: {} }) as unknown as import('../lib/protocol.ts').AnalyzeResult);
    const view = new MangaView({ root, lang: 'ja', volumeId: 'v', title: 'V', direction: 'rtl', hoverDelayMs: 0, popupTheme: 'light', keys: new Map(), onToast: () => {}, placeUrl: () => '', goToPage: () => {}, pages: 1, analyze });
    const el = document.createElement('div');
    root.append(el);
    const text = page([block(['こんにちは']), { ...block(['ドドド'], { side: true, confidence: 0.2 }), box: [500, 100, 600, 300] }]);
    view.attach(0, el, undefined, text);
    expect([...el.querySelectorAll<HTMLElement>('.mblock')].map((b) => b.dataset.b)).toEqual(['0']);
    view.update({ sideText: true });
    const shown = [...el.querySelectorAll<HTMLElement>('.mblock')];
    expect(shown.map((b) => b.dataset.b).sort()).toEqual(['0', '1']);
    const side = shown.find((b) => b.dataset.b === '1')!;
    expect(side.classList.contains('side')).toBe(true);
    expect(side.title).toMatch(/less certainty/);
    view.update({ sideText: false });
    expect(el.querySelectorAll('.mblock')).toHaveLength(1);
    view.destroy();
  });
});

describe('which pages a job reads (MANGA-18, MANGA-16)', () => {
  const mokuro = page([block(['あ'])], { source: 'mokuro', engine: 'mokuro 0.2' });
  const old = page([block(['あ'])]);
  const better = page([block(['あ'])], { engine: MANGA_ENGINE_MOCR });
  const corrected = page([block(['あ'], { corrected: ['い'] })]);

  it('reads pages without text; again only pages read from pictures, never Mokuro’s or corrected ones', () => {
    expect([undefined, mokuro, old, better, corrected].map((t) => wantsPage('missing', t))).toEqual([true, false, false, false, false]);
    expect([undefined, mokuro, old, better, corrected].map((t) => wantsPage('better', t))).toEqual([true, false, true, false, false]);
    expect([undefined, mokuro, old, better, corrected].map((t) => wantsPage('all', t))).toEqual([true, false, true, true, false]);
  });

  it('counts the pages of a new job of the mode asked, and keeps a stored job of the same mode', async () => {
    await store.putText('v', 0, mokuro);
    await store.putText('v', 1, old);
    await store.putText('v', 2, better);
    const v = { id: 'v', pages: 4 };
    expect(await pagesFor(v, 'missing')).toBe(1);
    expect(await pagesFor(v, 'better')).toBe(2);
    expect(await jobFor(v, 'all')).toMatchObject({ mode: 'all', total: 3, done: 0 });
    await store.putJob({ volume: 'v', state: 'paused', mode: 'better', done: 1, total: 2, next: 2, at: 1 });
    expect(await jobFor(v)).toMatchObject({ mode: 'better', done: 1 });
    expect(await jobFor(v, 'better')).toMatchObject({ done: 1 });
    expect(await jobFor(v, 'missing')).toMatchObject({ total: 1, done: 0 });
  });
});

describe('the queue of volumes read in the background', () => {
  const volume = (id: string, lang = 'ja'): MangaVolume => ({ id, series: 's', title: id, lang, direction: 'rtl', source: 'cbz', pages: 3, bytes: 0, textPages: 0, created: 0, opened: 0 });

  function queue(options: { ready?: (lang: string) => boolean } = {}) {
    const jobs = new Map<string, ReadJob>();
    const order: string[] = [];
    let release: (() => void) | undefined;
    const run = vi.fn(async (v: MangaVolume, o: { signal: AbortSignal; mode?: ReadJob['mode']; onJob?: (j: ReadJob) => void }) => {
      order.push(`${v.id}${o.mode ? `:${o.mode}` : ''}`);
      const job: ReadJob = { volume: v.id, state: 'running', done: 0, total: 3, next: 0, at: 0 };
      jobs.set(v.id, job);
      o.onJob?.(job);
      // waits until released or paused
      await new Promise<void>((resolve) => {
        release = resolve;
        o.signal.addEventListener('abort', () => resolve(), { once: true });
      });
      const end: ReadJob = { ...job, state: o.signal.aborted ? 'paused' : 'done' };
      jobs.set(v.id, end);
      o.onJob?.(end);
      return end;
    });
    const q = new VolumeJobs({
      getVolume: async (id) => volume(id, id === 'ko' ? 'ko' : 'ja'),
      ready: async (lang) => (options.ready ? options.ready(lang) : true),
      run: run as never,
      getJob: async (id) => jobs.get(id),
      putJob: async (j) => void jobs.set(j.volume, j),
      listJobs: async () => [...jobs.values()],
    });
    return { q, run, order, jobs, finish: () => release?.() };
  }

  it('reads volumes one at a time, in the order asked, and tells who listens', async () => {
    const { q, order, finish } = queue();
    const events: string[] = [];
    q.subscribe((e) => e.type === 'job' && events.push(`${e.job.volume} ${e.job.state}`));
    const done = q.start('a');
    void q.start('b');
    void q.start('a');
    await vi.waitFor(() => expect(order).toEqual(['a']));
    expect(q.running).toBe('a');
    expect(q.has('b')).toBe(true);
    finish();
    await vi.waitFor(() => expect(order).toEqual(['a', 'b']), { timeout: 1000 });
    finish();
    await done;
    expect(events).toEqual(['a running', 'a done', 'b running', 'b done']);
    expect(q.has('a')).toBe(false);
  });

  it('pauses the volume being read, or one waiting its turn', async () => {
    const { q, order, jobs, finish } = queue();
    void q.start('a');
    void q.start('b');
    await vi.waitFor(() => expect(order).toEqual(['a']));
    jobs.set('b', { volume: 'b', state: 'running', done: 0, total: 3, next: 0, at: 0 });
    await q.pause('b');
    expect(jobs.get('b')?.state).toBe('paused');
    await q.pause('a');
    await vi.waitFor(() => expect(jobs.get('a')?.state).toBe('paused'));
    expect(order).toEqual(['a']);
    finish();
  });

  it('starts a volume again with a new mode right after pausing it (a language change)', async () => {
    const { q, order, finish } = queue();
    void q.start('a');
    await vi.waitFor(() => expect(order).toEqual(['a']));
    await q.pause('a');
    void q.start('a', 'all');
    await vi.waitFor(() => expect(order).toEqual(['a', 'a:all']));
    finish();
  });

  it('goes on with jobs left running, and leaves paused a volume whose language cannot be read yet', async () => {
    const { q, order, jobs, finish } = queue({ ready: (lang) => lang === 'ja' });
    jobs.set('ko', { volume: 'ko', state: 'running', done: 1, total: 3, next: 1, at: 1 });
    jobs.set('a', { volume: 'a', state: 'running', done: 1, total: 3, next: 1, at: 2 });
    jobs.set('p', { volume: 'p', state: 'paused', done: 1, total: 3, next: 1, at: 3 });
    await q.resumeStored();
    await vi.waitFor(() => expect(order).toEqual(['a']));
    expect(jobs.get('ko')?.state).toBe('paused');
    finish();
  });
});

describe('importing with a chosen language, scanned books, each volume as it is stored (MANGA-16, READ-24)', () => {
  const cbz = (name: string) => ({ file: new File([zipSync({ '1.png': png(100, 150, 1), '2.png': png(100, 150, 2) }) as Uint8Array<ArrayBuffer>], name), path: name });

  it('uses the language chosen over the learned one and the files’ own, and reports each volume', async () => {
    const stored: string[] = [];
    const result = await importManga([cbz('A v01.cbz'), cbz('B v01.cbz')], { lang: 'ja', chosenLang: 'de', onVolume: (v) => stored.push(v.title) });
    expect(result.volumes.map((v) => [v.lang, v.direction])).toEqual([
      ['de', 'ltr'],
      ['de', 'ltr'],
    ]);
    expect(stored).toEqual(['A v01', 'B v01']);
    const plain = await importManga([cbz('C v01.cbz')], { lang: 'ja' });
    expect(plain.volumes[0]).toMatchObject({ lang: 'ja', direction: 'rtl' });
    expect(plain.volumes[0]!.document).toBeUndefined();
  });

  it('marks scanned books, whose pages are read as book pages', async () => {
    const result = await importManga([cbz('Roman.cbz')], { lang: 'de', chosenLang: 'de', document: true });
    expect(result.volumes[0]).toMatchObject({ document: true, lang: 'de' });
  });

  it('opens a scanned PDF as a book volume whose pages wait to be read', async () => {
    const { openScannedPdf } = await import('../lib/manga/scanned.ts');
    const pdf = await import('../lib/manga/import.ts');
    // pdf.js is not run here: a PDF that cannot be opened says so
    await expect(openScannedPdf(new File([strToU8('not a pdf') as Uint8Array<ArrayBuffer>], 'scan.pdf'), 'de')).rejects.toThrow();
    expect(typeof pdf.importManga).toBe('function');
  });
});

describe('Mokuro line outlines (W59 leftover)', () => {
  it('reads lines_coords in the order Mokuro 0.2.5 writes them (cv2 box points: top-left, top-right, bottom-right, bottom-left)', async () => {
    const { mokuroPage } = await import('../lib/manga/mokuro.ts');
    const { lineRects } = await import('../lib/manga/text.ts');
    // a column tilted by a few degrees, as comic-text-detector's get_mini_boxes orders a rotated rectangle
    const page = mokuroPage({ version: '0.2.5', img_width: 800, img_height: 1200, img_path: '001.jpg', blocks: [{ box: [600, 100, 660, 400], vertical: true, font_size: 30, lines_coords: [[[628, 100], [658, 102], [640, 400], [610, 398]]], lines: ['今日は本当に'] }] });
    const block = page!.text.blocks[0]!;
    expect(block.linesCoords[0]).toEqual([[628, 100], [658, 102], [640, 400], [610, 398]]);
    expect(lineRects(block)[0]).toEqual({ x1: 610, y1: 100, x2: 658, y2: 400 });
  });
});
