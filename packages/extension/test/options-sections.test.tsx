// @vitest-environment jsdom
/**
 * Every settings section draws without an error: a render error leaves the whole tab blank, and no
 * browser test opens the settings page (a bad `Intl.NumberFormat` unit once did exactly that).
 */
import './setup-dom.ts';
import 'fake-indexeddb/auto';
import { cleanup, render, waitFor } from '@testing-library/react';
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
const { ReviewSection } = await import('../entrypoints/options/sections/Review.tsx');
const { DictionariesSection } = await import('../entrypoints/options/sections/Dictionaries.tsx');
const { AiSection } = await import('../entrypoints/options/sections/Ai.tsx');
const { DataSection } = await import('../entrypoints/options/sections/Data.tsx');
const { AboutSection } = await import('../entrypoints/options/sections/About.tsx');

const SECTIONS = { GeneralSection, ReviewSection, DictionariesSection, AiSection, DataSection, AboutSection };

afterEach(() => {
  cleanup();
  store.clear();
  vi.restoreAllMocks();
});

describe('settings page', () => {
  for (const [name, Section] of Object.entries(SECTIONS)) {
    it(`draws ${name} without an error`, async () => {
      const errors: unknown[] = [];
      vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => void errors.push(args.map(String).join(' ')));
      const onError = (event: ErrorEvent) => errors.push(event.error ?? event.message);
      window.addEventListener('error', onError);
      try {
        const { container } = render(<Section />);
        // Sections load their settings first, then draw them.
        await waitFor(() => expect(container.querySelector('[data-slot], input, h3, p')).not.toBeNull(), { timeout: 3000 });
        await new Promise((resolve) => setTimeout(resolve, 50));
      } finally {
        window.removeEventListener('error', onError);
      }
      expect(errors.filter((e) => !/not wrapped in act/.test(String(e)))).toEqual([]);
    });
  }
});
