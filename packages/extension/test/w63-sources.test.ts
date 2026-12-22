// W63 (ACQ-25, LEGAL-05): the OpenSubtitles account and what is left today, and Assrt, against answers as
// their documentation gives them (no live account was available).
import { beforeEach, describe, expect, it, vi } from 'vitest';

const store = new Map<string, unknown>();
const local = {
  get: vi.fn(async (keys?: string | string[]) => {
    const list = keys == null ? [...store.keys()] : [keys].flat();
    return Object.fromEntries(list.filter((k) => store.has(k)).map((k) => [k, structuredClone(store.get(k))]));
  }),
  set: vi.fn(async (items: Record<string, unknown>) => {
    for (const [k, v] of Object.entries(items)) store.set(k, structuredClone(v));
  }),
  remove: vi.fn(async (keys: string | string[]) => {
    for (const k of [keys].flat()) store.delete(k);
  }),
};
vi.mock('wxt/browser', () => ({
  browser: { storage: { local, onChanged: { addListener: vi.fn(), removeListener: vi.fn() } }, permissions: { contains: async () => true, getAll: async () => ({}) }, runtime: { getURL: (p: string) => p }, i18n: { getUILanguage: () => 'en' } },
}));

const { ACCOUNT_KEY, LEFT_KEY, leftNow, loadAccount, signedIn, signIn, signOut, tokenEnds } = await import('../lib/sources/account.ts');
const { downloadSubtitle, searchSubtitles } = await import('../lib/sources/search.ts');
const { assrtFile, assrtNet } = await import('../lib/sources/providers.ts');
const { clockTime } = await import('../lib/sources/reset-time.ts');

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string;
}
/** Answers per part of the address, first match; each call is kept. */
function answers(routes: [string, (call: Call) => Response][]) {
  const calls: Call[] = [];
  const fetch = vi.fn(async (url: string, init: RequestInit = {}) => {
    const call = { url: String(url), method: init.method ?? 'GET', headers: (init.headers ?? {}) as Record<string, string>, body: init.body as string | undefined };
    calls.push(call);
    const route = routes.find(([part]) => call.url.includes(part));
    if (!route) throw new Error(`no answer for ${call.url}`);
    return route[1](call);
  });
  vi.stubGlobal('fetch', fetch);
  return calls;
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const jwt = (exp: number) => `eyJ0eXAiOiJKV1QifQ.${btoa(JSON.stringify({ iss: 'x', exp }))}.signature`;
// The documented login and download answers (OpenAPI spec 1.0.1).
const LOGIN = (token: string, base = 'api.opensubtitles.com') => ({ user: { allowed_downloads: 100, allowed_translations: 5, level: 'Sub leecher', user_id: 66, ext_installed: false, vip: false }, base_url: base, token, status: 200 });
const RESET = '2026-12-22T00:00:00.000Z';
const DOWNLOAD = (remaining: number) => ({ link: 'https://www.opensubtitles.com/download/A1/subfile/a.srt', file_name: 'a.srt', requests: 3, remaining, message: 'Your quota will be renewed in 07 hours and 30 minutes', reset_time: '07 hours and 30 minutes', reset_time_utc: RESET });
const RESULT = { provider: 'opensubtitles', id: '123', name: 'a', lang: 'de' };
const NOW = Date.parse('2026-12-21T16:30:00Z');

beforeEach(() => {
  store.clear();
  store.set('sourceKeys', { opensubtitles: 'app', assrt: 'tok' });
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
});

describe('the OpenSubtitles account', () => {
  it('signs in once with the password, and keeps the token but never the password', async () => {
    const token = jwt(NOW / 1000 + 86_400);
    const calls = answers([['/login', () => json(LOGIN(token))]]);
    const account = await signIn('mia', 'geheim', 'app', globalThis.fetch);
    expect(calls[0]).toMatchObject({ url: 'https://api.opensubtitles.com/api/v1/login', method: 'POST', body: JSON.stringify({ username: 'mia', password: 'geheim' }) });
    expect(account).toMatchObject({ name: 'mia', allowed: 100, vip: false, host: 'api.opensubtitles.com', expires: NOW + 86_400_000 });
    expect(JSON.stringify([...store])).not.toContain('geheim');
    expect(signedIn(await loadAccount())).toBe(true);
    expect(signedIn(await loadAccount(), NOW + 86_400_001)).toBe(false);
  });

  it('says so when the name or password is wrong, and keeps nothing', async () => {
    answers([['/login', () => json({ message: 'Error, invalid username/password', status: 401 }, 401)]]);
    await expect(signIn('mia', 'x', 'app', globalThis.fetch)).rejects.toThrow('does not know this name');
    expect(store.has(ACCOUNT_KEY)).toBe(false);
  });

  it('sends the token only to OpenSubtitles, whatever server the answer names', async () => {
    answers([['/login', () => json(LOGIN('t', 'evil.example'))]]);
    expect((await signIn('mia', 'x', 'app', globalThis.fetch)).host).toBe('api.opensubtitles.com');
    answers([['/login', () => json(LOGIN('t', 'vip-api.opensubtitles.com'))]]);
    expect((await signIn('mia', 'x', 'app', globalThis.fetch)).host).toBe('vip-api.opensubtitles.com');
  });

  it('takes a day for a token it cannot read', () => {
    expect(tokenEnds('opaque', NOW)).toBe(NOW + 86_400_000);
  });

  it('downloads as the learner, and keeps what is left with the time it starts again', async () => {
    store.set(ACCOUNT_KEY, { name: 'mia', token: 'T', host: 'vip-api.opensubtitles.com', allowed: 100, vip: true, expires: NOW + 1000 });
    const calls = answers([['/api/v1/download', () => json(DOWNLOAD(97))], ['/subfile/', () => new Response('1')]]);
    await downloadSubtitle(RESULT);
    expect(calls[0]!.url).toBe('https://vip-api.opensubtitles.com/api/v1/download');
    expect(calls[0]!.headers).toMatchObject({ 'api-key': 'app', authorization: 'Bearer T' });
    // The file itself is fetched without the token.
    expect(calls[1]!.headers).toEqual({});
    expect(store.get(LEFT_KEY)).toEqual({ left: 97, resetAt: Date.parse(RESET), account: true });
  });

  it('goes on without the account when the session is over, and remembers to ask again', async () => {
    store.set(ACCOUNT_KEY, { name: 'mia', token: 'old', host: 'api.opensubtitles.com', allowed: 20, vip: false, expires: NOW + 1000 });
    const calls = answers([['/api/v1/download', (c) => (c.headers.authorization ? json({ message: 'invalid token' }, 401) : json(DOWNLOAD(4)))], ['/subfile/', () => new Response('1')]]);
    await downloadSubtitle(RESULT);
    expect(calls.map((c) => Boolean(c.headers.authorization))).toEqual([true, false, false]);
    expect(store.get(ACCOUNT_KEY)).toEqual({ name: 'mia', host: 'api.opensubtitles.com', allowed: 20, vip: false, expires: 0 });
    expect(store.get(LEFT_KEY)).toMatchObject({ left: 4, account: false });
  });

  it('says when the downloads are used up and when they come back', async () => {
    answers([['/api/v1/download', () => json({ requests: 6, remaining: -1, message: 'You have downloaded your allowed 5 subtitles for 24h.', reset_time_utc: RESET }, 406)]]);
    await expect(downloadSubtitle(RESULT)).rejects.toThrow(/used up\. New ones: .*A free account gives more/);
    const left = store.get(LEFT_KEY) as { left: number; resetAt: number; account: boolean };
    expect(left).toEqual({ left: 0, resetAt: Date.parse(RESET), account: false });
    expect(leftNow(left, undefined, NOW)).toEqual(left);
    // A new day, or another counter after signing in: the old number says nothing.
    expect(leftNow(left, undefined, Date.parse(RESET))).toBeUndefined();
    expect(leftNow(left, { name: 'mia', token: 'T', host: 'h', allowed: 20, vip: false, expires: NOW + 1000 }, NOW)).toBeUndefined();
  });

  it('signs out here even when OpenSubtitles cannot be reached', async () => {
    store.set(ACCOUNT_KEY, { name: 'mia', token: 'T', host: 'api.opensubtitles.com', allowed: 20, vip: false, expires: NOW + 1000 });
    const calls = answers([]);
    await signOut('app', globalThis.fetch);
    expect(calls[0]).toMatchObject({ method: 'DELETE', url: 'https://api.opensubtitles.com/api/v1/logout' });
    expect(store.has(ACCOUNT_KEY)).toBe(false);
  });

  it('names the day of a time that is not today', () => {
    expect(clockTime(NOW + 60_000, NOW)).toMatch(/^\d/);
    expect(clockTime(NOW + 36 * 3_600_000, NOW)).toMatch(/Wednesday|Thursday/);
  });
});

describe('Assrt', () => {
  const ctx = () => ({ key: 'tok', fetch: globalThis.fetch });
  // As in assrt.net/api/doc, cut short.
  const FOUND = {
    status: 0,
    sub: {
      subs: [
        { native_name: '老大哥（美版） 第17季第26集 / Big Brother US S17E26', videoname: 'big.brother.us.s17e26.720p.hdtv.x264-bajskorv', revision: 0, subtype: 'VobSub', id: 594897, lang: { langlist: { langdou: true, langkor: true }, desc: '韩 双语' } },
        { native_name: '老大哥（美版） 第17季第24集 / Big Brother US S14E24', videoname: 'big.brother.us.s17e24.720p.hdtv.x264-bajskorv', subtype: 'Subrip(srt)', id: 594867, lang: { langlist: { langdou: true }, desc: '双语' } },
        { native_name: 'Big Brother', videoname: 'big.brother.en', subtype: 'Subrip(srt)', id: 5, lang: { langlist: { langeng: true }, desc: '英' } },
      ],
      action: 'search',
      result: 'succeed',
    },
  };

  it('finds Chinese text subtitles with the learner’s token, and has its credit', async () => {
    const calls = answers([['/sub/search', () => json(FOUND)]]);
    const results = await assrtNet.search({ title: 'Big Brother', season: 17, episode: 24, lang: 'zh' }, ctx());
    expect(calls[0]!.url).toContain(`q=${encodeURIComponent('Big Brother S17E24')}`);
    expect(calls[0]!.headers.authorization).toBe('Bearer tok');
    expect(calls[0]!.url).not.toContain('tok');
    expect(results).toEqual([{ provider: 'assrt', id: '594867:24', name: 'big.brother.us.s17e24.720p.hdtv.x264-bajskorv', lang: 'zh', title: '老大哥（美版） 第17季第24集 / Big Brother US S14E24 · 双语', format: 'srt' }]);
    expect(assrtNet.credit).toEqual({ text: '字幕服务由 assrt.net 提供', lang: 'zh-Hans', url: 'https://assrt.net/' });
  });

  it('takes the episode’s file out of a pack, over https', async () => {
    const detail = { status: 0, sub: { subs: [{ id: 594867, filename: 'pack.rar', url: 'http://file0.assrt.net/download/594867/pack.rar?_=1', filelist: [
      { url: 'http://file0.assrt.net/onthefly/594867/-/1/a.S17E24.cht.srt?_=1', f: 'a.S17E24.cht.srt', s: '52KB' },
      { url: 'http://file0.assrt.net/onthefly/594867/-/2/a.S17E24.chs.srt?_=1', f: 'a.S17E24.chs.srt', s: '52KB' },
      { url: 'http://file0.assrt.net/onthefly/594867/-/3/a.S17E25.chs.srt?_=1', f: 'a.S17E25.chs.srt', s: '52KB' },
      { url: 'http://file0.assrt.net/onthefly/594867/-/4/a.S17E24.idx?_=1', f: 'a.S17E24.idx', s: '52KB' },
    ] }] } };
    const calls = answers([['/sub/detail?id=594867', () => json(detail)], ['file0.assrt.net', () => new Response('x')]]);
    const file = await assrtNet.download({ provider: 'assrt', id: '594867:24', name: 'a', lang: 'zh' }, ctx());
    expect(file.name).toBe('a.S17E24.chs.srt');
    expect(calls[1]!.url).toMatch(/^https:\/\/file0\.assrt\.net\/onthefly\/594867\/-\/2\//);
    expect(calls[1]!.headers).toEqual({});
  });

  it('chooses among the names files have', () => {
    const f = (name: string) => ({ url: name, f: name });
    expect(assrtFile([f('狂飙 第02集.简.ass'), f('狂飙 第12集.简.ass')], 2)?.f).toBe('狂飙 第02集.简.ass');
    expect(assrtFile([f('film.繁.srt'), f('film.简.ass')])?.f).toBe('film.简.ass');
    expect(assrtFile([f('film.idx'), f('film.sub')])).toBeUndefined();
  });

  it('tells a wrong token and a full minute apart, and nothing found is not an error', async () => {
    answers([['/sub/search', () => json({ status: 20001, errmsg: 'invalid token' }, 400)]]);
    await expect(assrtNet.search({ title: '狂飙啊', lang: 'zh' }, ctx())).rejects.toThrow(/invalid token/);
    answers([['/sub/search', () => json({ status: 30900, errmsg: 'you are exceeding request limits' }, 509)]]);
    await expect(assrtNet.search({ title: '狂飙啊', lang: 'zh' }, ctx())).rejects.toThrow(/too many/);
    answers([['/sub/search', () => json({ status: 20900, errmsg: 'subtitle not found' }, 404)]]);
    await expect(assrtNet.search({ title: '狂飙啊', lang: 'zh' }, ctx())).resolves.toEqual([]);
  });

  it('is asked for Chinese only', async () => {
    answers([['', () => json({})]]);
    expect((await searchSubtitles({ title: 'Dark', lang: 'de' })).skipped).toContainEqual({ provider: 'assrt', reason: 'unsupported' });
  });
});
