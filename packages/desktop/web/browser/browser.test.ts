import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { alarms } from './alarms.ts';
import { remoteFetch, type Net, type NetPart, type NetRequest } from './fetch.ts';
import { hostOfPattern, isPrivateHost, matchesUrl } from './match.ts';
import { permissionsApi } from './permissions.ts';
import { isShortcut } from './runtime.ts';
import { tabsAndWindows } from './tabs.ts';
import type { Invoke, WindowRow } from './host.ts';

const BASE = 'mitaii://localhost';

describe('alarms', () => {
  beforeEach(() => void vi.useFakeTimers({ now: 1_000_000 }));
  afterEach(() => void vi.useRealTimers());

  it('fires once after a delay, and again and again with a period', async () => {
    const a = alarms();
    const heard = vi.fn();
    a.onAlarm.addListener((x) => heard(x.name, Date.now()));
    await a.create('once', { delayInMinutes: 1 });
    await a.create('often', { delayInMinutes: 1, periodInMinutes: 30 });
    await vi.advanceTimersByTimeAsync(61 * 60_000);
    expect(heard.mock.calls).toEqual([['once', 1_060_000], ['often', 1_060_000], ['often', 1_060_000 + 30 * 60_000], ['often', 1_060_000 + 60 * 60_000]]);
    expect(await a.get('once')).toBeUndefined();
    expect((await a.get('often'))?.periodInMinutes).toBe(30);
  });

  it('after the computer slept, fires what was missed once', async () => {
    const a = alarms();
    const heard = vi.fn();
    a.onAlarm.addListener(heard);
    await a.create('often', { periodInMinutes: 10 });
    vi.setSystemTime(1_000_000 + 65 * 60_000);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(heard).toHaveBeenCalledTimes(1);
    expect((await a.get('often'))!.scheduledTime).toBe(1_000_000 + 70 * 60_000);
  });

  it('is cleared, and replaced by one of the same name', async () => {
    const a = alarms();
    const heard = vi.fn();
    a.onAlarm.addListener(heard);
    await a.create('x', { delayInMinutes: 1 });
    await a.create('x', { delayInMinutes: 5 });
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    expect(heard).not.toHaveBeenCalled();
    expect(await a.clear('x')).toBe(true);
    expect(await a.clear('x')).toBe(false);
    expect(await a.getAll()).toEqual([]);
  });
});

describe('patterns', () => {
  it('fits addresses to match patterns', () => {
    expect(matchesUrl(`${BASE}/review.html`, `${BASE}/review.html#x`)).toBe(true);
    expect(matchesUrl(`${BASE}/review.html`, `${BASE}/review.html?a=1`)).toBe(false);
    expect(matchesUrl(`${BASE}/options.html*`, `${BASE}/options.html?a=1`)).toBe(true);
    expect(matchesUrl('*://*.example.org/*', 'https://www.example.org/a')).toBe(true);
    expect(matchesUrl('*://*.example.org/*', 'https://example.org/')).toBe(true);
    expect(matchesUrl('*://*.example.org/*', 'https://badexample.org/')).toBe(false);
    expect(matchesUrl('<all_urls>', 'https://a.b/')).toBe(true);
    expect(matchesUrl('<all_urls>', `${BASE}/a`)).toBe(false);
  });
  it('tells the learner’s own machines from public sites', () => {
    for (const h of ['127.0.0.1', 'localhost', '192.168.1.4', '10.1.1.1', '172.20.0.1', '[::1]', 'nas', 'nas.local', '100.100.1.1', 'fd00::1']) expect(isPrivateHost(h), h).toBe(true);
    for (const h of ['example.org', '1.1.1.1', '172.32.0.1', '192.169.0.1', '100.128.0.1', '2606:4700::1']) expect(isPrivateHost(h), h).toBe(false);
    expect(hostOfPattern('http://127.0.0.1/*')).toBe('127.0.0.1');
    expect(hostOfPattern('*://*.Example.org/*')).toBe('example.org');
    expect(hostOfPattern('*://*/*')).toBeUndefined();
  });
});

describe('permissions', () => {
  const native = () => {
    const hosts = new Set<string>();
    const invoke = vi.fn(async (command: string, args?: { hosts?: string[] }) => {
      if (command === 'grant') args!.hosts!.forEach((h) => hosts.add(h));
      if (command === 'revoke') args!.hosts!.forEach((h) => hosts.delete(h));
      return [...hosts];
    });
    return { invoke: invoke as unknown as Invoke, spy: invoke };
  };
  it('public sites are open, private ones only after a click', async () => {
    const { invoke, spy } = native();
    let clicked = false;
    const p = permissionsApi(invoke, () => clicked);
    expect(await p.contains({ origins: ['https://example.org/*'] })).toBe(true);
    expect(await p.request({ origins: ['https://example.org/*'] })).toBe(true);
    expect(spy).not.toHaveBeenCalled();
    const anki = { origins: ['http://127.0.0.1/*'] };
    expect(await p.contains(anki)).toBe(false);
    await expect(p.request(anki)).rejects.toThrow('user input');
    clicked = true;
    expect(await p.request(anki)).toBe(true);
    expect(await p.contains(anki)).toBe(true);
    expect(await p.contains({ origins: ['http://192.168.0.2/*'] })).toBe(false);
    await p.remove(anki);
    expect(await p.contains(anki)).toBe(false);
  });
  it('says no to what the app does not have', async () => {
    const p = permissionsApi(native().invoke, () => true);
    expect(await p.contains({ permissions: ['tabCapture'] })).toBe(false);
    expect(await p.request({ permissions: ['tabCapture'] })).toBe(false);
  });
});

describe('tabs and windows', () => {
  const rows: WindowRow[] = [
    { id: 1, url: `${BASE}/start.html`, title: 'mitaii', focused: true },
    { id: 2, url: `${BASE}/review.html#a`, title: 'Review', focused: false },
  ];
  const make = () => {
    const invoke = vi.fn(async (command: string) => (command === 'windows' ? rows : command === 'open_window' ? 3 : null));
    return { invoke, api: tabsAndWindows({ base: BASE, tab: 1, run: 'r', os: 'linux', arch: 'x86_64' }, invoke as unknown as Invoke, async () => 'sent') };
  };
  it('opens our pages in windows and other sites in the browser', async () => {
    const { invoke, api } = make();
    expect((await api.tabs.create({ url: '/reader.html?x' })).id).toBe(3);
    expect(invoke).toHaveBeenLastCalledWith('open_window', { url: `${BASE}/reader.html?x` });
    expect((await api.windows.create({ url: `${BASE}/subtitles.html`, type: 'popup', width: 460, height: 720 })).id).toBe(3);
    expect(invoke).toHaveBeenLastCalledWith('open_window', { url: `${BASE}/subtitles.html`, width: 460, height: 720 });
    await api.tabs.create({ url: 'https://example.org/a' });
    expect(invoke).toHaveBeenLastCalledWith('open_external', { url: 'https://example.org/a' });
    await api.tabs.create({ url: 'mitaii://localhost.evil.example/' });
    expect(invoke).toHaveBeenLastCalledWith('open_external', expect.anything());
  });
  it('finds windows by address, and says when there is none', async () => {
    const { api } = make();
    expect((await api.tabs.query({ url: `${BASE}/review.html` })).map((t) => t.id)).toEqual([2]);
    expect((await api.tabs.query({ active: true, currentWindow: true })).map((t) => t.id)).toEqual([1]);
    expect(await api.tabs.query({ url: ['https://*/*'] })).toEqual([]);
    await expect(api.tabs.get(9)).rejects.toThrow('Invalid tab ID');
  });
  it('tells when a window closes', () => {
    const { api } = make();
    const [tab, window] = [vi.fn(), vi.fn()];
    api.tabs.onRemoved.addListener(tab);
    api.windows.onRemoved.addListener(window);
    api.closed(2);
    expect(tab).toHaveBeenCalledWith(2, { windowId: 2, isWindowClosing: true });
    expect(window).toHaveBeenCalledWith(2);
  });
});

describe('fetch', () => {
  function native() {
    let part!: (p: NetPart) => void;
    let request!: NetRequest;
    let sent: Uint8Array | undefined;
    const stop = vi.fn();
    const net: Net = {
      async start(r, body, onPart) {
        [request, sent, part] = [r, body, onPart];
        started();
      },
      stop,
    };
    let started!: () => void;
    const begun = new Promise<void>((r) => (started = r));
    const plain = vi.fn(async () => new Response('own'));
    return { fetch: remoteFetch(net, plain as unknown as typeof fetch, BASE), plain, stop, begun, request: () => request, sent: () => sent, part: (p: NetPart) => part(p) };
  }
  const head = (status = 200) => ({ head: { status, statusText: '', headers: [['content-type', 'text/plain']] as [string, string][], url: 'https://b.example/', redirected: true } });
  const bytes = (text: string) => new TextEncoder().encode(text).buffer as ArrayBuffer;

  it('leaves mitaii’s own files, blobs and data to the engine', async () => {
    const n = native();
    for (const url of ['/packs/de.json', `${BASE}/a`, 'blob:x', 'data:,a']) await n.fetch(url);
    expect(n.plain).toHaveBeenCalledTimes(4);
  });

  it('sends method, headers and body, and hands the answer on as it comes', async () => {
    const n = native();
    const answer = n.fetch('https://a.example/x', { method: 'POST', headers: { 'User-Agent': 'mitaii', 'X-Key': 'k' }, body: '{"a":1}' });
    await n.begun;
    expect(n.request()).toMatchObject({ url: 'https://a.example/x', method: 'POST', redirect: 'follow' });
    expect(Object.fromEntries(n.request().headers)).toMatchObject({ 'user-agent': 'mitaii', 'x-key': 'k' });
    expect(new TextDecoder().decode(n.sent())).toBe('{"a":1}');
    n.part(head());
    const response = await answer;
    expect([response.status, response.url, response.redirected, response.headers.get('content-type')]).toEqual([200, 'https://b.example/', true, 'text/plain']);
    const reader = response.body!.getReader();
    n.part(bytes('one'));
    expect(new TextDecoder().decode((await reader.read()).value)).toBe('one');
    n.part(bytes('two'));
    n.part({ end: true });
    expect(new TextDecoder().decode((await reader.read()).value)).toBe('two');
    expect((await reader.read()).done).toBe(true);
  });

  it('fails as a browser’s does, before and during the answer', async () => {
    const n = native();
    const answer = n.fetch('https://a.example/');
    await n.begun;
    n.part({ error: 'offline' });
    await expect(answer).rejects.toThrow(TypeError);
    const m = native();
    const cut = m.fetch('https://a.example/');
    await m.begun;
    m.part(head());
    const text = (await cut).text();
    m.part({ error: 'cut off' });
    await expect(text).rejects.toThrow('cut off');
  });

  it('stops when asked to', async () => {
    const n = native();
    const control = new AbortController();
    const answer = n.fetch('https://a.example/', { signal: control.signal });
    await n.begun;
    control.abort();
    await expect(answer).rejects.toThrow(/abort/i);
    expect(n.stop).toHaveBeenCalledTimes(1);
    await expect(n.fetch('https://a.example/', { signal: control.signal })).rejects.toThrow(/abort/i);
  });

  it('an answer without a body', async () => {
    const n = native();
    const answer = n.fetch('https://a.example/', { method: 'DELETE' });
    await n.begun;
    n.part(head(204));
    n.part({ end: true });
    expect(await (await answer).text()).toBe('');
  });
});

it('knows its shortcuts whatever the keyboard writes', () => {
  const key = (o: Partial<KeyboardEvent>) => ({ altKey: false, shiftKey: false, ctrlKey: false, metaKey: false, code: '', key: '', ...o });
  expect(isShortcut('Alt+Shift+R', key({ altKey: true, shiftKey: true, code: 'KeyR', key: '®' }))).toBe(true);
  expect(isShortcut('Alt+Shift+R', key({ altKey: true, code: 'KeyR' }))).toBe(false);
  expect(isShortcut('Alt+Shift+R', key({ altKey: true, shiftKey: true, ctrlKey: true, code: 'KeyR' }))).toBe(false);
  expect(isShortcut('Ctrl+K', key({ metaKey: true, code: 'KeyK' }), true)).toBe(true);
});
