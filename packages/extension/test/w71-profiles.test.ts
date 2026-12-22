// @vitest-environment jsdom
// W71 (PLAT-11, SUB-65): site profiles as data: what a file has to be like, which one is used, and staying up to date.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SiteProfiles } from '../lib/adapters/profiles/types.ts';

const area = vi.hoisted(() => ({ data: {} as Record<string, unknown> }));
vi.mock('wxt/browser', () => ({
  browser: { storage: { local: { get: async (key: string) => ({ [key]: area.data[key] }), set: async (values: Record<string, unknown>) => void Object.assign(area.data, structuredClone(values)) } } },
}));
const { BUNDLED, loadProfiles, PageProfile, pathMatches, PROFILES_KEY, siteIn } = await import('../lib/adapters/profiles/use.ts');
const { ProfileError, readProfiles, selectorProblem } = await import('../lib/adapters/profiles/validate.ts');
const { CHECK_MS, refreshProfiles, refreshProfilesIfDue } = await import('../lib/adapters/profiles/update.ts');
const { learnedEntry, shareUrl } = await import('../lib/adapters/profiles/learned.ts');
const { PROFILE, pageEndpoints, tellPage } = await import('../lib/adapters/profiles/page.ts');
const { addressWithTime } = await import('../lib/adapters/moment.ts');
const { CaptionHider } = await import('../lib/hide-picker.ts');

const changed = (edit: (file: SiteProfiles) => void, version = BUNDLED.version + 1): SiteProfiles => {
  const file = structuredClone(BUNDLED);
  file.version = version;
  edit(file);
  return file;
};
const site = (file: SiteProfiles, id: string) => file.sites.find((s) => s.id === id)!;

beforeEach(() => { area.data = {}; });
afterEach(() => { vi.unstubAllGlobals(); document.head.replaceChildren(); document.body.replaceChildren(); });

describe('what a file has to be like', () => {
  it('takes the bundled file as it is', () => {
    expect(readProfiles(JSON.parse(JSON.stringify(BUNDLED)))).toEqual(BUNDLED);
  });

  it('leaves out what this build does not know', () => {
    const file = { ...changed(() => {}), note: 'x' } as SiteProfiles & { note: string };
    (site(file, 'vimeo') as unknown as Record<string, unknown>).theme = 'dark';
    const read = readProfiles(file) as SiteProfiles & { note?: string };
    expect(read.note).toBeUndefined();
    expect(site(read, 'vimeo')).toEqual(site(BUNDLED, 'vimeo'));
  });

  it.each<[string, (file: any) => void, string]>([
    ['another layout', (f) => (f.format = 2), 'format'],
    ['no version', (f) => delete f.version, 'version'],
    ['a version that would keep every later file out', (f) => (f.version = 9e15), 'version'],
    ['a rule in place of a name', (f) => (f.sites[0].captions = ['.a{} body{background:url(//x.test)}']), 'sites[0].captions[0]'],
    ['a name for the whole page', (f) => (f.sites[0].captions = ['body']), 'whole page'],
    ['names that are no list', (f) => (f.players[0].controls = '.bar'), 'players[0].controls'],
    ['a host with a path', (f) => (f.sites[0].hosts = ['youtube.com/watch']), 'sites[0].hosts[0]'],
    ['an address on someone else’s host', (f) => (f.sites[2].endpoints.tracks = 'https://evil.test/x'), 'own hosts'],
    ['an address that only looks like the site’s', (f) => (f.sites[2].endpoints.tracks = 'https://notbilibili.com/x'), 'own hosts'],
    ['an address without encryption', (f) => (f.sites[2].endpoints.tracks = 'http://api.bilibili.com/x'), 'own hosts'],
    ['two entries with one id', (f) => (f.sites[1].id = f.sites[0].id), 'one id'],
    ['something else altogether', (f) => (f.sites = 'none'), 'sites'],
  ])('refuses %s', (_, edit, where) => {
    const file = changed(edit);
    expect(() => readProfiles(file)).toThrow(ProfileError);
    expect(() => readProfiles(file)).toThrow(where);
  });

  it('knows a plain name of an element from anything else', () => {
    for (const good of ['.a > .b', '#movie_player.ad-showing', '[data-uia="controls-standard"]', 'media-controls-group:last-of-type', ':is(.a, .b) c']) expect(selectorProblem(good), good).toBeUndefined();
    for (const bad of ['', ' ', '*', 'html', ':root', '.a, body', '.a > *', '.a; }', '@import "x"', '.a /* x', '[a="b]', ':is(.a', '\\61', 3]) expect(selectorProblem(bad), String(bad)).toBeTruthy();
  });
});

describe('which file is used', () => {
  it('uses an update only when it is newer than the one that came with mitaii', async () => {
    expect(await loadProfiles()).toBe(BUNDLED);
    const update = changed(() => {});
    area.data[PROFILES_KEY] = { profiles: update, checkedAt: 1 };
    expect((await loadProfiles()).version).toBe(update.version);
    area.data[PROFILES_KEY] = { profiles: changed(() => {}, BUNDLED.version - 1), checkedAt: 1 };
    expect(await loadProfiles()).toBe(BUNDLED);
  });

  it('finds a site by its host, the closest name first', () => {
    const file = changed((f) => f.sites.push({ id: 'studio', hosts: ['studio.youtube.com'] }));
    expect(siteIn(file, 'www.youtube.com')?.id).toBe('youtube');
    expect(siteIn(file, 'studio.youtube.com')?.id).toBe('studio');
    expect(siteIn(file, 'notyoutube.com')).toBeUndefined();
  });

  it('falls back to the bundled names where an update’s find nothing', () => {
    document.body.innerHTML = '<div id="movie_player"></div>';
    const wrong = new PageProfile(changed((f) => (site(f, 'youtube').player = ['#renamed'])), 'www.youtube.com');
    expect(wrong.find('player')?.id).toBe('movie_player');
    document.body.innerHTML += '<div id="renamed"></div>';
    expect(wrong.find('player')?.id).toBe('renamed');
    expect(new PageProfile(changed((f) => (site(f, 'youtube').player = ['[broken'])), 'www.youtube.com').find('player')?.id).toBe('movie_player');
  });

  it('matches paths with * for anything', () => {
    expect([pathMatches('/watch', '/watch'), pathMatches('/watch', '/watch/x'), pathMatches('/videos/*', '/videos/12'), pathMatches('/*/video/*', '/de/video/x'), pathMatches('/a*a', '/a'), pathMatches('*', '/x')]).toEqual([true, false, true, true, false, true]);
    const youtube = new PageProfile(BUNDLED, 'www.youtube.com');
    expect([youtube.watches('/watch'), youtube.watches('/feed')]).toEqual([true, false]);
    expect(new PageProfile(BUNDLED, 'example.org').watches('/anything')).toBe(true);
  });

  it('writes the moment as an update says', () => {
    const file = changed((f) => f.sites.push({ id: 'new', hosts: ['videos.example.org'], moment: [{ path: '/v/*', in: 'query', name: 'at', as: 'clock' }] }));
    expect(addressWithTime('https://videos.example.org/v/1', 75, file)).toBe('https://videos.example.org/v/1?at=1m15s');
    expect(addressWithTime('https://videos.example.org/news', 75, file)).toBeUndefined();
  });

  it('passes a site’s addresses on to the page’s half', () => {
    const endpoint = pageEndpoints(document, 'www.bilibili.com');
    expect(endpoint('tracks', 'x')).toBe('https://api.bilibili.com/x/v2/dm/view');
    expect(endpoint('unknown', 'x')).toBe('x');
    tellPage(new PageProfile(changed((f) => (site(f, 'bilibili').endpoints!.tracks = 'https://api.bilibili.com/x/v3/dm/view')), 'www.bilibili.com'));
    expect(endpoint('tracks', 'x')).toBe('https://api.bilibili.com/x/v3/dm/view');
    document.dispatchEvent(new CustomEvent(PROFILE, { detail: 'not json' }));
    expect(endpoint('season', 'x')).toBe('https://api.bilibili.com/pgc/view/web/season');
  });
});

describe('staying up to date', () => {
  const offer = (body: unknown, status = 200) => {
    const fetcher = vi.fn(async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }));
    vi.stubGlobal('fetch', fetcher);
    return fetcher;
  };
  const kept = () => area.data[PROFILES_KEY] as { profiles?: SiteProfiles; error?: string; checkedAt: number };

  it('takes a newer file, once', async () => {
    offer(changed(() => {}));
    expect(await refreshProfiles('https://x.test/sites.json', 5)).toBe(true);
    expect(kept()).toMatchObject({ profiles: { version: BUNDLED.version + 1 }, checkedAt: 5 });
    expect(await refreshProfiles('https://x.test/sites.json', 6)).toBe(false);
  });

  it.each<[string, unknown, number]>([
    ['no file', 'not found', 404],
    ['a page instead of the file', '<!doctype html>', 200],
    ['a broken file', { ...changed(() => {}, BUNDLED.version + 5), sites: [{ id: 'x', hosts: [] }] }, 200],
    ['an older file', changed(() => {}, BUNDLED.version - 1), 200],
    ['a huge file', ' '.repeat(100_001), 200],
  ])('keeps the last good one over %s', async (_, body, status) => {
    offer(changed(() => {}));
    await refreshProfiles();
    offer(body, status);
    expect(await refreshProfiles()).toBe(false);
    expect((await loadProfiles()).version).toBe(BUNDLED.version + 1);
  });

  it('works without the net, with what came with mitaii', async () => {
    vi.stubGlobal('fetch', async () => { throw new TypeError('Failed to fetch'); });
    expect(await refreshProfiles()).toBe(false);
    expect(kept().error).toContain('Failed to fetch');
    expect(await loadProfiles()).toBe(BUNDLED);
  });

  it('asks once a day', async () => {
    const fetcher = offer('no', 404);
    const day = 1_800_000_000_000;
    await Promise.all([refreshProfilesIfDue(day), refreshProfilesIfDue(day)]);
    await refreshProfilesIfDue(day + CHECK_MS - 1);
    expect(fetcher).toHaveBeenCalledTimes(1);
    await refreshProfilesIfDue(day + CHECK_MS);
    expect(fetcher).toHaveBeenCalledTimes(2);
    // A clock that was wrong and is right again.
    await refreshProfilesIfDue(day - CHECK_MS);
    expect(fetcher).toHaveBeenCalledTimes(3);
  });
});

describe('learned from the learner', () => {
  const profile = { profiles: BUNDLED };
  it('offers what they pointed at, for a site nobody described yet', () => {
    const entry = learnedEntry('www.mediathek.example.org', '.player > .subs', profile)!;
    expect(entry).toEqual({ id: 'mediathek-example-org', hosts: ['mediathek.example.org'], captions: ['.player > .subs'] });
    expect(readProfiles(changed((f) => f.sites.push(entry))).sites.at(-1)).toEqual(entry);
    expect(decodeURIComponent(shareUrl(entry))).toContain('mediathek.example.org');
  });
  it('says nothing about known sites, machines at home or names that only fit this page', () => {
    expect(learnedEntry('www.youtube.com', '.x', profile)).toBeUndefined();
    expect(learnedEntry('nas.local', '.x', profile)).toBeUndefined();
    expect(learnedEntry('127.0.0.1', '.x', profile)).toBeUndefined();
    expect(learnedEntry('example.org', '.a\\:b', profile)).toBeUndefined();
    expect(learnedEntry('example.org', undefined, profile)).toBeUndefined();
  });
});

describe('the site’s own subtitles', () => {
  it('are hidden where the profile knows them, and the learner’s own pick as before', () => {
    document.body.innerHTML = '<div class="player"><video></video><div class="shaka-text-container">Hallo</div></div>';
    const hider = new CaptionHider();
    const css = () => document.querySelector('style[data-mitaii="hide-captions"]')?.textContent ?? '';
    hider.setKnown(['.shaka-text-container', '.player', '!broken']);
    expect(css()).toBe('');
    hider.setOn(true);
    expect(css()).toContain('.shaka-text-container');
    // Never the player itself.
    expect(css()).not.toContain('.player {');
    expect(css()).not.toContain('broken');
    hider.setSelector('.mine');
    expect(css()).toContain('.mine');
    hider.setOn(false);
    expect(css()).toBe('');
  });
});
