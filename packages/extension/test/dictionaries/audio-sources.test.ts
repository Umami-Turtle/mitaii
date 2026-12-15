import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetBrowser, storage } from './helpers.ts';

vi.mock('wxt/browser', async () => ({ browser: (await import('./helpers.ts')).browserMock }));

const { md5, commonsFileUrl, commonsName, commonsPageUrl } = await import('../../lib/dictionaries/audio-commons.ts');
const { pickClips, searchQuery, spellings, searchCommons, findCommons, commonsCredits, entryAudioFiles, plainText, SEARCH_TIMEOUT_MS } = await import('../../lib/dictionaries/audio.ts');
const { findWordAudio, tatoebaClips, fillTemplate, customClips } = await import('../../lib/dictionaries/audio-sources.ts');
const { loadWordAudio, normalizeWordAudio, updateWordAudio, moveSource, originPattern, activeSources, DEFAULT_WORD_AUDIO } = await import('../../lib/dictionaries/audio-settings.ts');
const { clearAudioMemory, cached, remember, NOT_FOUND_FOR } = await import('../../lib/dictionaries/audio-cache.ts');
const { audioHandler } = await import('../../lib/dictionaries/audio-handler.ts');

beforeEach(async () => {
  resetBrowser();
  await clearAudioMemory();
  await new Promise<void>((resolve) => {
    const r = indexedDB.deleteDatabase('mitaii-audio');
    r.onsuccess = r.onerror = r.onblocked = () => resolve();
  });
});

/** A Commons API page as the search with `prop=imageinfo` returns it. */
const page = (title: string, license = 'CC BY-SA 4.0', artist = '<a href="//commons.wikimedia.org/wiki/User:Jeuwre" title="User:Jeuwre">Jeuwre</a>') => ({
  title,
  imageinfo: [{ url: commonsFileUrl(title), descriptionurl: commonsPageUrl(title), user: 'Uploader', extmetadata: { LicenseShortName: { value: license }, LicenseUrl: { value: 'https://creativecommons.org/licenses/by-sa/4.0' }, Artist: { value: artist } } }],
});
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
const pagesOf = (...pages: unknown[]) => ({ query: { pages: Object.fromEntries(pages.map((p, i) => [String(i + 1), p])) } });

describe('Commons file addresses', () => {
  it('computes MD5 as RFC 1321 does', () => {
    expect(md5('')).toBe('d41d8cd98f00b204e9800998ecf8427e');
    expect(md5('The quick brown fox jumps over the lazy dog')).toBe('9e107d9d372bb6826bd81d3542a419d6');
    expect(md5('a'.repeat(200))).toBe('887f30b43b2867f4a9accceee7d16e6c');
  });

  it('gives the upload address Commons gives (checked against the API on 2026-12-14)', () => {
    expect(commonsFileUrl('De-Stiefel.ogg')).toBe('https://upload.wikimedia.org/wikipedia/commons/b/be/De-Stiefel.ogg');
    expect(commonsFileUrl('De-Hund2.ogg')).toBe('https://upload.wikimedia.org/wikipedia/commons/7/73/De-Hund2.ogg');
    expect(commonsFileUrl('zh-shuǐ.ogg')).toBe('https://upload.wikimedia.org/wikipedia/commons/c/c8/Zh-shu%C7%90.ogg');
    expect(commonsFileUrl('Zh nǐ hǎo.ogg')).toBe('https://upload.wikimedia.org/wikipedia/commons/7/7d/Zh_n%C7%90_h%C7%8Eo.ogg');
    expect(commonsFileUrl('File:LL-Q188 (deu)-Natschoba-der Stiefel.wav')).toBe('https://upload.wikimedia.org/wikipedia/commons/2/2d/LL-Q188_%28deu%29-Natschoba-der_Stiefel.wav');
    expect(commonsName('File:de-stiefel.ogg')).toBe('De-stiefel.ogg');
  });

  it('reads the names a pack entry keeps, the headword written as ~', () => {
    expect(entryAudioFiles({ headword: 'Hund', info: { gender: 'm', audio: ['De-~.ogg', 'De-~2.ogg', 'De-at-~.ogg'] } })).toEqual(['De-Hund.ogg', 'De-Hund2.ogg', 'De-at-Hund.ogg']);
    expect(entryAudioFiles({ headword: '水', info: { audio: 'Zh-shuǐ.ogg' } })).toEqual(['Zh-shuǐ.ogg']);
    expect(entryAudioFiles({ headword: 'x' })).toEqual([]);
    expect(entryAudioFiles(undefined)).toEqual([]);
  });
});

describe('finding a word on Commons', () => {
  // Real titles the live search returned on 2026-12-14.
  const stiefel = [page('File:De-Stiefel.ogg'), page('File:De-stiefel.ogg'), page('File:LL-Q188 (deu)-Natschoba-der Stiefel.wav', 'CC BY-SA 4.0', '<ul><li>Speaker: <a>Natschoba</a></li></ul>')];
  const der = [page('File:LL-Q188 (deu)-Lucas Werkmeister-der.wav'), page('File:De-der2.ogg'), page('File:De-der.ogg'), page('File:LL-Q188 (deu)-Natschoba-der Apfelwein.wav'), page('File:LL-Q188 (deu)-Nortix08-An der Brauerei.wav')];
  const hund = [
    page('File:LL-Q188 (deu)-Student16 de-Hund.wav'),
    page('File:De-Hund2.ogg'),
    page('File:De-at-Hund.ogg', 'CC BY 2.0 fr', 'Alexandra Poelzlbauers, Vion Nicolas'),
    page('File:De-Hund.ogg'),
    page('File:LL-Q188 (deu)-Natschoba-der Hund.wav'),
  ];

  it('builds one title search that matches only files of exactly the word', () => {
    expect(searchQuery('de', ['Stiefel'])).toBe('intitle:/(LL-Q[0-9]+ \\((deu)\\)-.+-((der|die|das) )?|De(-[a-z][a-z])?[- ])(Stiefel)[0-9]?\\.(wav|ogg|oga|opus|mp3|flac|webm)/i');
    expect(searchQuery('ja', ['猫', 'ねこ'])).toBe('intitle:/(LL-Q[0-9]+ \\((jpn)\\)-.+-)(猫|ねこ)\\.(wav|ogg|oga|opus|mp3|flac|webm)/i');
    expect(searchQuery('zh', spellings('zh', '你好', 'ni3 hao3'))).toContain('|Zh(-[a-z][a-z])?[- ])(你好|nǐ hǎo|nǐhǎo)[0-9]?');
    expect(searchQuery('de', ['a.b"c'])).toContain('(a\\.b\\"c)');
    expect(searchQuery('xx', ['Hund'])).toBeNull();
  });

  it('keeps Wiktionary’s and Lingua Libre’s files of the word, best first', () => {
    expect(pickClips('de', ['Stiefel'], stiefel).map((c) => [c.source, c.file, c.author])).toEqual([
      ['wiktionary', 'De-Stiefel.ogg', 'Jeuwre'],
      ['lingualibre', 'LL-Q188 (deu)-Natschoba-der Stiefel.wav', 'Natschoba'],
    ]);
    expect(pickClips('de', ['der'], der).map((c) => c.file)).toEqual(['De-der.ogg', 'De-der2.ogg', 'LL-Q188 (deu)-Lucas Werkmeister-der.wav']);
    const h = pickClips('de', ['Hund'], hund);
    expect(h.map((c) => c.file)).toEqual(['De-Hund.ogg', 'De-Hund2.ogg', 'De-at-Hund.ogg', 'LL-Q188 (deu)-Student16 de-Hund.wav', 'LL-Q188 (deu)-Natschoba-der Hund.wav']);
    expect(h[2]).toMatchObject({ region: 'at', license: 'CC BY 2.0 fr', author: 'Alexandra Poelzlbauers, Vion Nicolas' });
    expect(pickClips('ja', ['猫', 'ねこ'], [page('File:LL-Q5287 (jpn)-Fukujinzuke-ねこ.wav'), page('File:LL-Q5287 (jpn)-葵心-猫.wav'), page('File:LL-Q5287 (jpn)-CKali-雄猫.wav'), page('File:L7-ja-猫.wav')]).map((c) => c.file)).toEqual([
      'LL-Q5287 (jpn)-Fukujinzuke-ねこ.wav',
      'LL-Q5287 (jpn)-葵心-猫.wav',
    ]);
    const zh = pickClips('zh', spellings('zh', '你好', 'ni3 hao3'), [page('File:Zh nǐ hǎo.ogg'), page('File:LL-Q9192 (cmn)-Bakerkobe-你好.wav'), page('File:Zh-yue-你好.opus'), page('File:LL-Q9186 (yue)-Jonashtand-你好.wav'), page('File:LL-Q9192 (cmn)-Luilui6666-你好吗?.wav')]);
    expect(zh.map((c) => c.file)).toEqual(['Zh nǐ hǎo.ogg', 'LL-Q9192 (cmn)-Bakerkobe-你好.wav']);
    expect(pickClips('zh', spellings('zh', '先生', 'xian1 sheng5'), [page('File:Zh-xiānsheng.ogg'), page('File:Zh-yue-先生.opus')]).map((c) => c.file)).toEqual(['Zh-xiānsheng.ogg']);
  });

  it('leaves out files spelled with other capitals when the word’s own spelling has one, keeps them otherwise', () => {
    // De-stiefel.ogg is “stiefel!” (the verb), another word than the noun: the menu listed both, alike.
    expect(pickClips('de', ['Stiefel'], stiefel).map((c) => c.file)).not.toContain('De-stiefel.ogg');
    // A word met at the start of a sentence (“Hund” for hund) still finds the lower-case file.
    expect(pickClips('en', ['Dog'], [page('File:En-us-dog.ogg'), page('File:LL-Q1860 (eng)-X-dog.wav')]).map((c) => c.file)).toEqual(['En-us-dog.ogg', 'LL-Q1860 (eng)-X-dog.wav']);
    expect(pickClips('de', ['Hund'], [page('File:De-hund.ogg')]).map((c) => c.file)).toEqual(['De-hund.ogg']);
  });

  it('reads an author out of Commons’ HTML', () => {
    expect(plainText('<a href="//x">Jeuwre</a> &amp; friends')).toBe('Jeuwre & friends');
  });

  it('falls back to a plain title search when the expression search is refused or too slow', async () => {
    const calls: string[] = [];
    const fetchImpl = vi.fn(async (url: string | URL | Request) => {
      const search = new URL(String(url)).searchParams.get('gsrsearch')!;
      calls.push(search);
      if (search.startsWith('intitle:/')) return json({ error: { code: 'cirrussearch-regex-too-complex', info: 'too complex' } });
      return json(pagesOf(...stiefel));
    });
    const clips = await searchCommons('de', 'Stiefel', undefined, fetchImpl as unknown as typeof fetch);
    expect(clips.map((c) => c.file)).toEqual(['De-Stiefel.ogg', 'LL-Q188 (deu)-Natschoba-der Stiefel.wav']);
    expect(calls[1]).toBe('intitle:"Stiefel" intitle:"(deu)"');
    expect(SEARCH_TIMEOUT_MS).toBeGreaterThan(1000);
  });

  it('remembers answers, also "nothing found", in IndexedDB', async () => {
    const fetchImpl = vi.fn(async () => json(pagesOf()));
    expect(await findCommons('de', 'Xyzzy', undefined, fetchImpl as unknown as typeof fetch)).toEqual([]);
    await clearAudioMemory();
    expect(await findCommons('de', 'Xyzzy', undefined, fetchImpl as unknown as typeof fetch)).toEqual([]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    // A "nothing" answer is asked again after a few days.
    await remember('k', [], 0);
    expect(await cached('k', NOT_FOUND_FOR + 1)).toBeUndefined();
    expect(await cached('k', NOT_FOUND_FOR - 1)).toEqual([]);
  });

  it('reads credits of the pack’s files in one request', async () => {
    const fetchImpl = vi.fn(async (url: string | URL | Request) => {
      expect(new URL(String(url)).searchParams.get('titles')).toBe('File:De-Stiefel.ogg|File:Gone.ogg');
      return json(pagesOf(page('File:De-Stiefel.ogg'), { title: 'File:Gone.ogg', missing: '' }));
    });
    const credits = await commonsCredits(['De-Stiefel.ogg', 'gone.ogg'], fetchImpl as unknown as typeof fetch);
    expect(credits).toEqual([
      { file: 'De-Stiefel.ogg', page: 'https://commons.wikimedia.org/wiki/File:De-Stiefel.ogg', author: 'Jeuwre', license: 'CC BY-SA 4.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0' },
      { file: 'Gone.ogg', page: 'https://commons.wikimedia.org/wiki/File:Gone.ogg' },
    ]);
  });
});

describe('other sources', () => {
  it('Tatoeba: only recordings with a licence, at the address that works', () => {
    const clips = tatoebaClips([
      { id: 1, text: 'Hunde bellen.', audios: [{ id: 10, author: 'A', license: '' }] },
      { id: 2, text: 'Hunde sind clever.', audios: [{ id: 11, author: 'gretelen', license: 'CC BY-NC 4.0' }] },
      { id: 3, text: 'Ich brauche meine Stiefel.', audios: [{ id: 746744, author: 'MisterTrouser', license: 'CC BY 4.0' }] },
    ]);
    expect(clips).toEqual([
      { source: 'tatoeba', kind: 'sentence', url: 'https://api.tatoeba.org/v1/audios/11/file', page: 'https://tatoeba.org/sentences/show/2', author: 'gretelen', license: 'CC BY-NC 4.0', text: 'Hunde sind clever.' },
      { source: 'tatoeba', kind: 'sentence', url: 'https://api.tatoeba.org/v1/audios/746744/file', page: 'https://tatoeba.org/sentences/show/3', author: 'MisterTrouser', license: 'CC BY 4.0', text: 'Ich brauche meine Stiefel.' },
    ]);
  });

  it('custom sources fill Yomitan’s placeholders and read its list format', async () => {
    expect(fillTemplate('http://localhost:5050/?term={term}&reading={reading}&lang={language}&x={other}', { term: '猫', reading: 'ねこ', language: 'ja' })).toBe(
      'http://localhost:5050/?term=%E7%8C%AB&reading=%E3%81%AD%E3%81%93&lang=ja&x={other}',
    );
    expect(fillTemplate('https://a/{reading}', { term: 'Hund', language: 'de' })).toBe('https://a/Hund');
    const audio = await customClips({ id: 'a', name: 'Mine', url: 'https://a/{term}.mp3', type: 'audio' }, { lang: 'de', term: 'Hund' });
    expect(audio).toEqual([{ source: 'custom', kind: 'word', url: 'https://a/Hund.mp3', name: 'Mine' }]);
    const fetchImpl = vi.fn(async () => json({ type: 'audioSourceList', audioSources: [{ name: 'NHK', url: 'http://localhost:5050/a.mp3' }, { url: 'javascript:alert(1)' }, { name: 'x' }] }));
    const list = await customClips({ id: 'b', name: 'Local', url: 'http://localhost:5050/?term={term}', type: 'json' }, { lang: 'ja', term: '猫' }, fetchImpl as unknown as typeof fetch);
    expect(list).toEqual([{ source: 'custom', kind: 'word', url: 'http://localhost:5050/a.mp3', name: 'Local: NHK' }]);
  });
});

describe('sources together, in the learner’s order', () => {
  const commonsAnswer = pagesOf(page('File:De-Hund.ogg'), page('File:LL-Q188 (deu)-Natschoba-Hund.wav'));
  const fetchFor = (fail: string[] = []) =>
    vi.fn(async (url: string | URL | Request) => {
      const u = new URL(String(url));
      if (u.hostname === 'api.tatoeba.org') {
        if (fail.includes('tatoeba')) throw new TypeError('offline');
        return json({ data: [{ id: 3, text: 'Der Hund bellt.', audios: [{ id: 5, author: 'S', license: 'CC BY 4.0' }] }] });
      }
      if (fail.includes('commons')) throw new TypeError('offline');
      if (u.searchParams.get('titles')) return json(pagesOf(page('File:De-Hund.ogg'), page('File:De-at-Hund.ogg', 'CC BY 2.0 fr', 'Vion Nicolas')));
      return json(commonsAnswer);
    });

  it('asks nothing online until the learner allows it; custom sources still answer', async () => {
    const fetchImpl = fetchFor();
    const off = await findWordAudio({ lang: 'de', term: 'Hund', files: ['De-Hund.ogg'] }, DEFAULT_WORD_AUDIO, { fetch: fetchImpl as unknown as typeof fetch });
    expect(off).toEqual({ status: 'off', clips: [] });
    expect(fetchImpl).not.toHaveBeenCalled();
    const withCustom = normalizeWordAudio({ custom: [{ id: 'c', name: 'Mine', url: 'https://a/{term}.mp3', type: 'audio' }] });
    expect((await findWordAudio({ lang: 'de', term: 'Hund' }, withCustom, { fetch: fetchImpl as unknown as typeof fetch })).clips.map((c) => c.source)).toEqual(['custom']);
  });

  it('puts the pack’s recordings (with their credit) first, then the search’s, sentences, own sources', async () => {
    const settings = normalizeWordAudio({ online: true, custom: [{ id: 'c', name: 'Mine', url: 'https://a/{term}.mp3', type: 'audio' }] });
    const found = await findWordAudio({ lang: 'de', term: 'Hund', files: ['De-Hund.ogg', 'De-at-Hund.ogg'] }, settings, { fetch: fetchFor() as unknown as typeof fetch });
    expect(found.status).toBe('ok');
    expect(found.clips.map((c) => [c.source, c.file ?? c.text ?? c.name])).toEqual([
      ['wiktionary', 'De-Hund.ogg'],
      ['wiktionary', 'De-at-Hund.ogg'],
      ['lingualibre', 'LL-Q188 (deu)-Natschoba-Hund.wav'],
      ['custom', 'Mine'],
      ['tatoeba', 'Der Hund bellt.'],
    ]);
    expect(found.clips[1]).toMatchObject({ region: 'at', author: 'Vion Nicolas', license: 'CC BY 2.0 fr' });
  });

  it('follows a changed order and leaves out sources turned off', async () => {
    const settings = normalizeWordAudio({ online: true, order: ['lingualibre', 'tatoeba', 'wiktionary'], off: ['wiktionary'] });
    expect(settings.order).toEqual(['lingualibre', 'tatoeba', 'wiktionary', 'custom', 'voice']);
    const found = await findWordAudio({ lang: 'de', term: 'Hund', files: ['De-Hund.ogg'] }, settings, { fetch: fetchFor() as unknown as typeof fetch });
    expect(found.clips.map((c) => c.source)).toEqual(['lingualibre', 'tatoeba']);
  });

  it('still answers with what it has when a site cannot be reached', async () => {
    const settings = normalizeWordAudio({ online: true });
    const found = await findWordAudio({ lang: 'de', term: 'Hund', files: ['De-Hund.ogg'] }, settings, { fetch: fetchFor(['commons']) as unknown as typeof fetch });
    // The pack's recording without its credit, and Tatoeba's sentence.
    expect(found.clips.map((c) => [c.source, c.license])).toEqual([
      ['wiktionary', undefined],
      ['tatoeba', 'CC BY 4.0'],
    ]);
  });
});

describe('word-audio settings', () => {
  it('are off and in the default order at first, and take the older recordings switch as their start', async () => {
    expect(await loadWordAudio()).toEqual(DEFAULT_WORD_AUDIO);
    storage.set('dictionaries', { recordings: true });
    expect((await loadWordAudio()).online).toBe(true);
    await updateWordAudio(() => ({ online: false }));
    expect((await loadWordAudio()).online).toBe(false);
  });

  it('are turned on from the word panel through the background', async () => {
    await audioHandler({ type: 'audio:enable' }, {});
    expect((storage.get('wordAudio') as { online: boolean }).online).toBe(true);
    expect(audioHandler({ type: 'other:thing' }, {})).toBeUndefined();
  });

  it('move a source, list the active ones, and know which site a custom source needs', () => {
    expect(moveSource(['wiktionary', 'lingualibre', 'custom', 'tatoeba', 'voice'], 'voice', -1)).toEqual(['wiktionary', 'lingualibre', 'custom', 'voice', 'tatoeba']);
    expect(moveSource(['wiktionary', 'voice'], 'wiktionary', -1)).toEqual(['wiktionary', 'voice']);
    expect(activeSources(normalizeWordAudio({ off: ['tatoeba'] }))).toEqual(['wiktionary', 'lingualibre', 'voice']);
    expect(originPattern('http://localhost:5050/?term={term}')).toBe('http://localhost/*');
    expect(originPattern('https://x.example/{term}.mp3')).toBe('https://x.example/*');
    expect(originPattern('file:///a')).toBeNull();
    expect(originPattern('not a url')).toBeNull();
  });
});
