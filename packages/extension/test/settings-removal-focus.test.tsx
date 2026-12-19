// @vitest-environment jsdom
/**
 * UX-03: removing a language pack (Settings → About) or a dictionary (Settings → Dictionaries) takes
 * its button away; the focus moves to a sensible neighbour and the removal is said in a status line.
 */
import './setup-dom.ts';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DictionaryInfo } from '../lib/dictionaries/types.ts';
import type { ModuleMessage } from '../lib/modules/types.ts';
import type { PackInfo } from '../lib/packs/types.ts';

const packs = new Map<string, PackInfo>();
const pack = (lang: string, source: PackInfo['source']): PackInfo => ({ lang, source, version: source === 'none' ? undefined : '2026.12.1', glossLangs: [], install: { state: 'idle', received: 0, total: 0 } });
/** What a removed pack falls back to: the bundled one, or none in a store build. */
let fallback: PackInfo['source'] = 'bundled';

const fakeBrowser = {
  storage: { local: { get: vi.fn(async () => ({})), set: vi.fn(async () => {}) }, onChanged: { addListener: vi.fn(), removeListener: vi.fn() } },
  runtime: {
    sendMessage: vi.fn(async (m: ModuleMessage) => {
      if (m.type === 'packs:list') return { ok: true, value: [...packs.values()] };
      if (m.type === 'packs:sources') return { ok: true, value: [] };
      if (m.type === 'packs:remove') {
        packs.set(String(m.lang), pack(String(m.lang), fallback));
        return { ok: true, value: packs.get(String(m.lang)) };
      }
      if (m.type === 'onboarding:tiers') return { ok: true, value: [] };
      return { ok: false, error: 'not here' };
    }),
    getManifest: () => ({ version: '0.0.0' }),
  },
  permissions: { request: vi.fn(async () => true), contains: vi.fn(async () => true) },
};
vi.mock('wxt/browser', () => ({ browser: fakeBrowser }));

const dictionaries: DictionaryInfo[] = [];
const dict = (id: string, title: string): DictionaryInfo => ({ id, title, revision: '1', lang: 'de', format: 3, counts: { terms: 10, termMeta: 0, kanji: 0, kanjiMeta: 0 }, has: { freq: false, pitch: false, ipa: false }, status: 'ready', importedAt: 1, size: 1000 });
vi.mock('../lib/dictionaries/store.ts', () => ({
  listDictionaries: vi.fn(async () => dictionaries.slice()),
  deleteDictionary: vi.fn(async (id: string) => void dictionaries.splice(dictionaries.findIndex((d) => d.id === id), 1)),
  updateDictionary: vi.fn(async () => {}),
}));

const { LanguagePacks } = await import('../entrypoints/options/sections/LanguagePacks.tsx');
const { DictionariesSection } = await import('../entrypoints/options/sections/Dictionaries.tsx');

afterEach(() => {
  cleanup();
  packs.clear();
  dictionaries.length = 0;
});

describe('focus after a removal in settings (UX-03)', () => {
  it('Dictionaries: a pack that falls back to the bundled one leaves no button, so the status line takes the focus', async () => {
    packs.set('de', pack('de', 'installed'));
    packs.set('ja', pack('ja', 'none'));
    fallback = 'bundled';
    render(<LanguagePacks />);
    await userEvent.click(await screen.findByRole('button', { name: 'Remove German' }));
    const note = await screen.findByText('The German language pack was removed; the one that came with mitaii is used again.');
    await waitFor(() => expect(document.activeElement).toBe(note));
    expect(note.getAttribute('role')).toBe('status');
    expect(screen.queryByRole('button', { name: 'Remove German' })).toBeNull();
  });

  it('Dictionaries: in a build without bundled packs the focus lands on the row’s Download button', async () => {
    packs.set('de', pack('de', 'installed'));
    fallback = 'none';
    render(<LanguagePacks />);
    await userEvent.click(await screen.findByRole('button', { name: 'Remove German' }));
    expect(await screen.findByText('The German language pack was removed.')).toBeTruthy();
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Download'));
  });

  it('Dictionaries: the focus moves to the next row, or the one before, or the status line', async () => {
    dictionaries.push(dict('a', 'Erstes Wörterbuch'), dict('b', 'Zweites Wörterbuch'));
    render(<DictionariesSection />);
    await userEvent.click(await screen.findByRole('button', { name: /Remove.*Erstes Wörterbuch/ }));
    expect(await screen.findByText('“Erstes Wörterbuch” was removed.')).toBeTruthy();
    await waitFor(() => expect(document.activeElement?.getAttribute('aria-label')).toMatch(/Zweites Wörterbuch/));
    // The last one: the row before is the language pack's.
    await userEvent.click(screen.getByRole('button', { name: /Remove.*Zweites Wörterbuch/ }));
    expect(await screen.findByText('“Zweites Wörterbuch” was removed.')).toBeTruthy();
    await waitFor(() => expect(document.activeElement?.getAttribute('role')).toBe('switch'));
    expect(document.activeElement?.closest('li')?.textContent).toMatch(/Built-in dictionary/);
  });
});
