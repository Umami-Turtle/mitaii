// @vitest-environment jsdom
/**
 * W74: the settings page's side of the sync and of the profiles: what is asked, what is refused, and what is
 * never shown; and where the learner's name, password, token and passphrase may be.
 */
import '../setup-dom.ts';
import 'fake-indexeddb/auto';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SyncView } from '../../lib/sync/messages.ts';

const store = new Map<string, unknown>();
const sent: { type: string; [k: string]: unknown }[] = [];
let answers: Record<string, (m: Record<string, unknown>) => unknown> = {};
let allow: () => Promise<boolean> = async () => true;
const asked: unknown[] = [];
vi.mock('wxt/browser', () => ({
  browser: {
    storage: {
      local: {
        get: async (keys: string | string[] | null) => Object.fromEntries((keys === null ? [...store.keys()] : [keys].flat()).filter((k) => store.has(k)).map((k) => [k, structuredClone(store.get(k))])),
        set: async (o: Record<string, unknown>) => Object.entries(o).forEach(([k, v]) => store.set(k, structuredClone(v))),
        remove: async (keys: string | string[]) => [keys].flat().forEach((k) => store.delete(k)),
      },
      onChanged: { addListener() {}, removeListener() {} },
    },
    permissions: { request: (p: unknown) => (asked.push(p), allow()), contains: async () => false, getAll: async () => ({ origins: [], permissions: [] }) },
    runtime: {
      getURL: (p: string) => `chrome-extension://x${p}`,
      sendMessage: async (m: { type: string }) => {
        sent.push(m);
        try {
          return { ok: true, value: (await answers[m.type]?.(m)) ?? null };
        } catch (e) {
          return { ok: false, error: (e as Error).message };
        }
      },
    },
    i18n: { getUILanguage: () => 'en' },
  },
}));
vi.mock('../../lib/languages.ts', () => ({ engineReady: async () => undefined }));

const { SyncPanel } = await import('../../lib/sync/ui/SyncPanel.tsx');
const { ProfilesPanel } = await import('../../lib/profiles/ui/ProfilesPanel.tsx');
const { cleanUrl, isOpenHttp, loadSync, originOf, placeOf } = await import('../../lib/sync/settings.ts');
const { dataSyncHandler } = await import('../../lib/sync/handler.ts');
const { dumpMain } = await import('../../lib/portability/snapshot.ts');

afterEach(() => {
  cleanup();
  store.clear();
  sent.length = 0;
  asked.length = 0;
  answers = {};
  allow = async () => true;
});
const nothing: SyncView = { status: {}, running: false };

describe('addresses', () => {
  it('are made whole, and never keep a name or password', () => {
    expect(cleanUrl(' cloud.example.org/dav/ ')).toBe('https://cloud.example.org/dav');
    expect(cleanUrl('localhost:8484')).toBe('http://localhost:8484');
    expect(cleanUrl('https://ada:secret@cloud.example.org/dav?token=x#y')).toBe('https://cloud.example.org/dav');
    expect(['', 'ftp://x.org', 'javascript:alert(1)', 'http://'].map(cleanUrl)).toEqual([undefined, undefined, undefined, undefined]);
    expect(originOf('http://127.0.0.1:8484/x')).toBe('http://127.0.0.1/*');
    expect([isOpenHttp('http://127.0.0.1:1'), isOpenHttp('http://nas.local'), isOpenHttp('https://nas.local')]).toEqual([false, true, false]);
  });
});

describe('setting up', () => {
  it('asks the browser for that address, looks, and sends the passphrase only with the start', async () => {
    const user = userEvent.setup();
    answers = { 'datasync:view': () => nothing, 'datasync:look': () => ({ exists: false, encrypted: false }) };
    render(<SyncPanel />);
    await user.click(await screen.findByRole('button', { name: 'Set up sync' }));
    await user.click(screen.getByRole('button', { name: 'Connect' }));
    expect(screen.getByText('This is not a web address.')).toBeTruthy();
    expect(asked).toEqual([]);
    await user.type(screen.getByLabelText('Address'), 'http://nas.local/dav');
    expect(screen.getByText(/starts with http/)).toBeTruthy();
    await user.type(screen.getByLabelText('User name'), 'ada');
    await user.type(screen.getByLabelText('Password'), 'pw');
    await user.click(screen.getByRole('button', { name: 'Connect' }));
    expect(asked).toMatchObject([{ origins: ['http://nas.local/*'] }]);
    await screen.findByText(/No mitaii data is there yet/);
    await user.click(screen.getByRole('switch', { name: 'Encrypt the copy with a passphrase' }));
    expect(screen.getByText(/nobody can open the copy again/)).toBeTruthy();
    await user.type(screen.getByLabelText('Passphrase'), 'long enough');
    await user.type(screen.getByLabelText('The passphrase once more'), 'not the same');
    await user.click(screen.getByRole('button', { name: 'Start syncing' }));
    expect(screen.getByText('The two are not the same.')).toBeTruthy();
    expect(sent.some((m) => m.type === 'datasync:start')).toBe(false);
    await user.clear(screen.getByLabelText('The passphrase once more'));
    await user.type(screen.getByLabelText('The passphrase once more'), 'long enough');
    await user.click(screen.getByRole('button', { name: 'Start syncing' }));
    await waitFor(() => expect(sent.find((m) => m.type === 'datasync:start')).toMatchObject({ passphrase: 'long enough', settings: { kind: 'webdav', url: 'http://nas.local/dav', user: 'ada', password: 'pw' } }));
    expect(JSON.stringify(sent.filter((m) => m.type !== 'datasync:start'))).not.toContain('long enough');
  });

  it('sends nothing when the browser may not reach the address', async () => {
    const user = userEvent.setup();
    answers = { 'datasync:view': () => nothing };
    allow = async () => false;
    render(<SyncPanel />);
    await user.click(await screen.findByRole('button', { name: 'Set up sync' }));
    await user.type(screen.getByLabelText('Address'), 'nas.local');
    await user.click(screen.getByRole('button', { name: 'Connect' }));
    await screen.findByText(/not allowed to reach this address/);
    expect(sent.some((m) => m.type === 'datasync:look')).toBe(false);
  });

  it('a held sync offers the two ways on, and nothing else that writes', async () => {
    const user = userEvent.setup();
    answers = { 'datasync:view': () => ({ place: { kind: 'server', url: 'https://s.example', name: 'A', mediaLimit: null }, status: { hold: { why: 'missing' } }, running: false }) };
    render(<SyncPanel />);
    await screen.findByText(/suddenly gone/);
    expect(screen.queryByRole('button', { name: 'Sync now' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Get the synced data back' }));
    expect(sent).toContainEqual({ type: 'datasync:choose', mode: 'merge' });
  });
});

describe('what is secret', () => {
  const secrets = { kind: 'webdav', url: 'https://cloud.example.org', user: 'ada-user', password: 'the-password', name: 'Laptop', mediaLimit: 0 } as const;
  it('is not in what the page gets, nor in a backup', async () => {
    store.set('dataSync', secrets);
    expect(JSON.stringify(placeOf((await loadSync())!))).not.toContain('the-password');
    const view = await dataSyncHandler({ type: 'datasync:view' }, {} as never);
    expect(JSON.stringify(view)).not.toContain('the-password');
    const snapshot = JSON.stringify(await dumpMain());
    expect(snapshot).not.toContain('the-password');
    expect(snapshot).not.toContain('ada-user');
  });

  it('is gone when the learner stops syncing', async () => {
    store.set('dataSync', secrets);
    await dataSyncHandler({ type: 'datasync:leave' }, {} as never);
    expect([...store.keys()]).toEqual([]);
  });
});

describe('people on this computer (DATA-12)', () => {
  it('is one button for one person; with two, only the other one can be deleted, after a question', async () => {
    const user = userEvent.setup();
    answers = { 'profiles:list': () => ({ active: '', list: [{ id: '', name: '', created: 0 }] }) };
    const first = render(<ProfilesPanel />);
    await user.click(await screen.findByRole('button', { name: 'Add a person' }));
    await user.type(screen.getByLabelText('Name of the new person'), 'Mia');
    await user.click(screen.getByRole('button', { name: 'Add and switch' }));
    expect(sent).toContainEqual({ type: 'profiles:add', name: 'Mia', own: '' });
    first.unmount();
    const both = { active: '', list: [{ id: '', name: 'Ada', created: 0 }, { id: 'mia00000', name: 'Mia', created: 1 }] };
    answers = { 'profiles:list': () => both, 'profiles:remove': () => ({ ...both, list: both.list.slice(0, 1) }) };
    render(<ProfilesPanel />);
    const list = await screen.findByRole('list', { name: 'People on this computer' });
    expect(within(list).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['Switch to Mia', 'Delete Mia']);
    await user.click(screen.getByRole('button', { name: 'Delete Mia' }));
    expect(sent.some((m) => m.type === 'profiles:remove')).toBe(false);
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(sent).toContainEqual({ type: 'profiles:remove', id: 'mia00000' }));
  });
});
