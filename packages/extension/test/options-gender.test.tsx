// @vitest-environment jsdom
/** The "Colour nouns by gender" setting (LANG-23): off at first, saved under `watching.colours.gender`. */
import './setup-dom.ts';
import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const store = new Map<string, unknown>();
const fakeBrowser = {
  storage: {
    local: {
      get: vi.fn(async (keys?: string | string[] | null) => {
        const list = keys == null ? [...store.keys()] : Array.isArray(keys) ? keys : [keys];
        return Object.fromEntries(list.filter((k) => store.has(k)).map((k) => [k, structuredClone(store.get(k))]));
      }),
      set: vi.fn(async (items: Record<string, unknown>) => {
        for (const [k, v] of Object.entries(items)) store.set(k, structuredClone(v));
      }),
      remove: vi.fn(async () => {}),
    },
    session: { get: vi.fn(async () => ({})), set: vi.fn(async () => {}) },
    onChanged: { addListener: vi.fn(), removeListener: vi.fn(), hasListener: vi.fn(() => false) },
  },
  permissions: {
    getAll: vi.fn(async () => ({ origins: [], permissions: [] })),
    contains: vi.fn(async () => false),
    request: vi.fn(async () => true),
    remove: vi.fn(async () => true),
    onAdded: { addListener: vi.fn(), removeListener: vi.fn() },
    onRemoved: { addListener: vi.fn(), removeListener: vi.fn() },
  },
  runtime: {
    // Background messages have no answer here; sections must cope with that, not crash.
    sendMessage: vi.fn(async () => undefined),
    getURL: (path: string) => `chrome-extension://test${path}`,
    getManifest: () => ({ version: '0.0.0', name: 'mitaii' }),
    onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
  },
  alarms: { create: vi.fn(), get: vi.fn(async () => undefined), onAlarm: { addListener: vi.fn() } },
};
vi.mock('wxt/browser', () => ({ browser: fakeBrowser }));

const { GeneralSection } = await import('../entrypoints/options/sections/General.tsx');

afterEach(() => {
  cleanup();
  store.clear();
});

describe('colour nouns by gender', () => {
  it('starts off, turns on, and survives "Default colours"', async () => {
    render(<GeneralSection />);
    const toggle = await screen.findByRole('switch', { name: /Colour nouns by gender/ }, { timeout: 3000 });
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(toggle);
    await waitFor(() => expect((store.get('watching') as { colours: { gender: boolean } } | undefined)?.colours.gender).toBe(true));
    fireEvent.click(screen.getByRole('button', { name: /Default colours/i }));
    await waitFor(() => expect((store.get('watching') as { colours: { fresh: string } }).colours.fresh).toBe('#6cb6ff'));
    expect((store.get('watching') as { colours: { gender: boolean } }).colours.gender).toBe(true);
  });
});
