// @vitest-environment jsdom
/**
 * W47: the settings search (UX-10), per-language settings (UX-11) and Settings → What you know.
 * The registry test is the guard for later settings: every labelled control a section draws must be
 * registered for the search, with an explanation, in English and German.
 */
import './setup-dom.ts';
import 'fake-indexeddb/auto';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

const store = new Map<string, unknown>();
const listeners = new Set<(changes: Record<string, { newValue?: unknown }>, area: string) => void>();
const fakeBrowser = {
  storage: {
    local: {
      get: vi.fn(async (keys?: string | string[] | null) => {
        const list = keys == null ? [...store.keys()] : Array.isArray(keys) ? keys : [keys];
        return Object.fromEntries(list.filter((k) => store.has(k)).map((k) => [k, structuredClone(store.get(k))]));
      }),
      set: vi.fn(async (items: Record<string, unknown>) => {
        for (const [k, v] of Object.entries(items)) store.set(k, structuredClone(v));
        for (const l of listeners) l(Object.fromEntries(Object.entries(items).map(([k, v]) => [k, { newValue: structuredClone(v) }])), 'local');
      }),
      remove: vi.fn(async () => {}),
    },
    session: { get: vi.fn(async () => ({})), set: vi.fn(async () => {}) },
    onChanged: { addListener: vi.fn((l) => listeners.add(l)), removeListener: vi.fn((l) => listeners.delete(l)), hasListener: vi.fn(() => false) },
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
    // No background here. The picture section leaves its status call unhandled, so that one never answers.
    sendMessage: vi.fn((message: { type?: string }) => (message?.type === 'ocr:status' ? new Promise(() => {}) : Promise.resolve(undefined))),
    getURL: (path: string) => `chrome-extension://test${path}`,
    getManifest: () => ({ version: '0.0.0', name: 'mitaii' }),
    onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
  },
  alarms: { create: vi.fn(), get: vi.fn(async () => undefined), onAlarm: { addListener: vi.fn() } },
};
vi.mock('wxt/browser', () => ({ browser: fakeBrowser }));

const { Options, SECTIONS, SETTINGS_INDEX } = await import('../entrypoints/options/Options.tsx');
const { GeneralSection } = await import('../entrypoints/options/sections/General.tsx');
const { searchSettings, normalize } = await import('../entrypoints/options/search/registry.ts');
const { findLabel } = await import('../entrypoints/options/search/jump.ts');
const { t, setLocale } = await import('../lib/i18n/index.ts');
const { en } = await import('../lib/i18n/en/index.ts');
const de = (await import('../lib/i18n/locales/de/index.ts')).default;
const { watchingFor, valueFor } = await import('../lib/per-language.ts');
const { normalizeWatching } = await import('../lib/watching.ts');

type Say = (key: string) => string;
const say = t as unknown as Say;

afterEach(async () => {
  cleanup();
  store.clear();
  listeners.clear();
  await setLocale('en');
  history.replaceState(null, '', '/options.html');
});

describe('the settings registry', () => {
  const entries = SETTINGS_INDEX.flatMap((s) => s.entries.map((e) => ({ ...e, section: s.section })));

  it('names every section, with unique ids, and keys that exist in English and German without placeholders', () => {
    expect(SETTINGS_INDEX.map((s) => s.section)).toEqual(SECTIONS.map((s) => s.id));
    expect(new Set(entries.map((e) => e.id)).size).toBe(entries.length);
    for (const e of entries) {
      for (const key of [e.label, e.hint, e.synonyms].filter(Boolean) as string[]) {
        const english = (en as Record<string, unknown>)[key];
        expect(typeof english, key).toBe('string');
        expect(english as string, key).not.toMatch(/\{\w+\}/);
        expect(typeof (de as Record<string, unknown>)[key], `German ${key}`).toBe('string');
      }
      if (e.parent) expect(entries.some((p) => p.id === e.parent), e.parent).toBe(true);
    }
  });

  it('registers every labelled setting the sections draw', async () => {
    for (const { id, Component, settings } of SECTIONS) {
      const { container, unmount } = render(<Component />);
      await waitFor(() => expect(container.querySelector('[data-slot], h3, p')).not.toBeNull(), { timeout: 3000 });
      await act(() => new Promise((r) => setTimeout(r, 60)));
      const registered = new Set(settings.entries.map((e) => normalize(say(e.label)).trim()));
      const labels = [...container.querySelectorAll('[data-slot="field-label"]')].map((el) => normalize(el.textContent ?? '').trim()).filter(Boolean);
      const missing = labels.filter((l) => !registered.has(l));
      expect(missing, `section ${id}`).toEqual([]);
      unmount();
    }
  });

  it('finds settings by label, explanation and synonyms, best first, in the interface language', async () => {
    const top = (q: string) => searchSettings(SETTINGS_INDEX, q, say)[0]?.entry.id;
    expect(top('furigana')).toBe('watching.readings');
    expect(top('colour blind')).toBe('watching.monochrome');
    expect(top('pause')).toBe('watching.autoPause');
    expect(top('JLPT')).toBe('level.preset');
    expect(top('hotkeys')).toBe('watching.shortcuts');
    expect(searchSettings(SETTINGS_INDEX, 'p', say)).toEqual([]);
    expect(searchSettings(SETTINGS_INDEX, 'zzzzqq', say)).toEqual([]);
    await setLocale('de');
    expect(top('Schrift')).toBe('watching.font');
    expect(top('Genus')).toBe('watching.gender');
    expect(top('Ubersetzung')).toBeTruthy();
  });
});

describe('the settings search on the page', () => {
  it('jumps to a setting in another section and moves the focus to its control', async () => {
    const user = userEvent.setup();
    history.replaceState(null, '', '/options.html#about');
    render(<Options />);
    const search = await screen.findByRole('combobox', { name: 'Search settings' });
    await user.type(search, 'retention');
    const results = await screen.findByRole('listbox', { name: 'Matching settings' });
    expect(within(results).getByRole('option', { name: /Target retention/ })).toBeTruthy();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(location.hash).toBe('#review'));
    await waitFor(() => expect(document.activeElement?.closest('[data-found]')).not.toBeNull(), { timeout: 3000 });
    const field = document.activeElement!.closest('[data-slot="field"]')!;
    expect(findLabel(field, 'Target retention')).toBeTruthy();
  });

  it('says when nothing matches', async () => {
    const user = userEvent.setup();
    render(<Options />);
    await user.type(await screen.findByRole('combobox', { name: 'Search settings' }), 'zzzzqq');
    expect(await screen.findByText('No setting matches “zzzzqq”.')).toBeTruthy();
  });

  it('goes to the switch a hidden setting depends on', async () => {
    const user = userEvent.setup();
    store.set('watching', { overrides: { readings: false } });
    render(<Options />);
    await user.type(await screen.findByRole('combobox', { name: 'Search settings' }), 'zhuyin');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(document.activeElement?.getAttribute('role')).toBe('switch'), { timeout: 3000 });
    expect(document.activeElement?.closest('[data-slot="field"]')?.textContent).toContain('Readings over words');
  });
});

describe('per-language settings', () => {
  it('a language’s own value wins over the value for all languages, for that language only', () => {
    const w = normalizeWatching({ colours: { gender: false } as never, languages: { de: { gender: true, blurTranslation: false } } } as never);
    expect(valueFor(w, 'gender', 'de')).toBe(true);
    expect(valueFor(w, 'gender', 'ja')).toBe(false);
    expect(watchingFor(w, 'de').colours.gender).toBe(true);
    expect(watchingFor(w, 'de').overrides.blurTranslation).toBe(false);
    expect(watchingFor(w, 'ja')).toBe(w);
    // An install from before keeps what it saw: no own values, the global ones.
    const old = normalizeWatching({ overrides: { readings: false } });
    expect(valueFor(old, 'readings', 'ja')).toBe(false);
    expect(watchingFor(old, 'ja')).toBe(old);
  });

  it('changing a setting for Japanese leaves German and all languages alone, and can be reset', async () => {
    const user = userEvent.setup();
    render(<GeneralSection />);
    const blur = await screen.findByRole('switch', { name: /Blur the translation/ }, { timeout: 3000 });
    expect(blur.getAttribute('aria-checked')).toBe('true');
    await user.click(screen.getByRole('combobox', { name: 'Settings for' }));
    await user.click(await screen.findByRole('option', { name: 'Japanese' }));
    await user.click(await screen.findByRole('switch', { name: /Blur the translation/ }));
    await waitFor(() => expect((store.get('watching') as { languages?: Record<string, unknown> }).languages).toEqual({ ja: { blurTranslation: false } }));
    const saved = normalizeWatching(store.get('watching') as never);
    expect(valueFor(saved, 'blurTranslation', 'ja')).toBe(false);
    expect(valueFor(saved, 'blurTranslation', 'de')).toBe(true);
    expect(valueFor(saved, 'blurTranslation', undefined)).toBe(true);
    // Gender colours are only offered where they exist.
    expect(screen.queryByRole('switch', { name: /Colour nouns by gender/ })).toBeNull();
    await user.click(screen.getByRole('button', { name: /Use the same as all languages for Japanese/ }));
    await waitFor(() => expect((store.get('watching') as { languages?: Record<string, unknown> }).languages).toEqual({}));
  });
});

describe('what you know', () => {
  it('offers the check, the level and a pasted text for the language learned', async () => {
    store.set('settings', { targetLang: 'ja' });
    const { LevelSection } = await import('../entrypoints/options/sections/Level.tsx');
    const user = userEvent.setup();
    render(<LevelSection />);
    expect(await screen.findByRole('heading', { name: 'Choose your level' })).toBeTruthy();
    await user.click(screen.getByRole('combobox', { name: 'Your level' }));
    expect(await screen.findByRole('option', { name: 'N3 (about 3,050 words)' })).toBeTruthy();
    expect(screen.getByRole('textbox', { name: 'Your text' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Start the check' }).getAttribute('href')).toBe('/onboarding.html?step=check&lang=ja');
  });
});

describe('Settings → Dictionaries', () => {
  it('lists the built-in dictionary only for a language whose dictionary is installed', async () => {
    const { DictionariesSection } = await import('../entrypoints/options/sections/Dictionaries.tsx');
    const sendMessage = fakeBrowser.runtime.sendMessage;
    const answer = (installed: boolean) =>
      sendMessage.mockImplementation(((message: { type?: string }) =>
        message?.type === 'packStatus' ? Promise.resolve({ ok: true, value: { state: installed ? 'ready' : 'none' } }) : message?.type === 'ocr:status' ? new Promise(() => {}) : Promise.resolve(undefined)) as never);
    try {
      store.set('settings', { targetLang: 'de' });
      answer(false);
      const first = render(<DictionariesSection />);
      expect(await screen.findByText('Add a dictionary')).toBeTruthy();
      await waitFor(() => expect(sendMessage).toHaveBeenCalledWith(expect.objectContaining({ type: 'packStatus', lang: 'de' })));
      await act(async () => {});
      expect(screen.queryByText('Built-in dictionary')).toBeNull();
      first.unmount();
      answer(true);
      render(<DictionariesSection />);
      expect(await screen.findByText('Built-in dictionary')).toBeTruthy();
    } finally {
      sendMessage.mockImplementation(((message: { type?: string }) => (message?.type === 'ocr:status' ? new Promise(() => {}) : Promise.resolve(undefined))) as never);
    }
  });
});
