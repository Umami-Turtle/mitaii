// @vitest-environment jsdom
// The "Your data" section as a learner (or an agent) uses it: notes, a pasted word list, backups.
import '../setup-dom.ts';
import 'fake-indexeddb/auto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { initEngine, type Token } from '@mitaii/engine';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createAgent } from '@ui-sdk/react/agent';
import { IDBFactory } from 'fake-indexeddb';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeMain, knowledgeFor } from '../../lib/db.ts';
import { closeBackups, listBackups } from '../../lib/portability/backups.ts';
import { getNote, setNote } from '../../lib/portability/notes-db.ts';
import type { Request, Settings } from '../../lib/protocol.ts';

vi.mock('wxt/browser', () => {
  const store: Record<string, unknown> = {};
  return {
    browser: {
      runtime: { getURL: (path: string) => path },
      storage: {
        local: {
          get: async (key: string) => (key in store ? { [key]: store[key] } : {}),
          set: async (values: Record<string, unknown>) => Object.assign(store, values),
        },
      },
    },
  };
});

const settings = { enabled: true, targetLang: 'de', nativeLang: 'en', showTranslation: true, retention: 0.9, newPerDay: 10 } as Settings;

vi.mock('../../lib/protocol.ts', async (original) => ({
  ...(await original<typeof import('../../lib/protocol.ts')>()),
  loadSettings: async () => settings,
  // The background's analysis: each line is one word, keyed by its lower-case form.
  send: async (request: Request) => {
    if (request.type !== 'analyze') throw new Error(`unexpected request ${request.type}`);
    return { lines: request.lines.map((line): Token[] => [{ text: line, start: 0, end: line.length, isWord: true, lemma: line, itemKey: `${line.toLowerCase()}|noun` }]) };
  },
}));

const { DataSection } = await import('../../entrypoints/options/sections/Data.tsx');
const agent = createAgent();

beforeAll(async () => {
  await initEngine(await readFile(resolve(import.meta.dirname, '../../../engine/pkg/mitaii_wasm_bg.wasm')));
});
beforeEach(() => {
  closeMain();
  closeBackups();
  globalThis.indexedDB = new IDBFactory();
});

describe('the "Your data" section', () => {
  it('names every control, so screen readers and agents can reach them', async () => {
    render(<DataSection />);
    await screen.findByText('Back up every day');
    const entries = agent.snapshot().filter((entry) => !entry.offPage && entry.component !== 'more');
    for (const entry of entries) expect(entry.label, `${entry.component} ${entry.ref} has no name`).toBeTruthy();
    const labels = entries.map((entry) => entry.label);
    for (const label of ['Choose an Anki file…', 'Or paste words, one per line', 'Download everything (.zip)', 'Back up now', 'Search notes'])
      expect(labels, `${label} is missing`).toContain(label);
    expect(screen.getByText(/never uploads or shares them/)).toBeTruthy();
  });

  it('lists, searches and edits notes on words', async () => {
    const user = userEvent.setup();
    await setNote({ lang: 'de', key: 'gehen|verb', word: 'gehen', text: 'ging, gegangen', tags: ['verbs'] });
    await setNote({ lang: 'de', key: 'haus|noun', word: 'Haus', text: 'plural Häuser', tags: ['nouns'] });
    render(<DataSection />);
    const list = await screen.findByRole('list', { name: 'Your notes on words' });
    await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(2));

    await user.type(screen.getByRole('searchbox', { name: 'Search notes' }), 'Häuser');
    await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(1));
    const row = within(list).getByRole('listitem');
    expect(within(row).getByText('Haus')).toBeTruthy();

    await user.click(within(row).getByRole('button', { name: 'Edit: Haus' }));
    const text = within(row).getByRole('textbox', { name: 'Note' });
    await user.clear(text);
    await user.type(text, 'das Haus, die Häuser');
    await user.click(within(row).getByRole('button', { name: 'Save' }));
    await waitFor(async () => expect((await getNote('de', 'haus|noun'))?.text).toBe('das Haus, die Häuser'));
  });

  it('brings in a pasted word list after backing up, and restores the backup on request', async () => {
    const user = userEvent.setup();
    render(<DataSection />);
    await user.type(await screen.findByRole('textbox', { name: 'Or paste words, one per line' }), 'Hund{Enter}Katze{Enter}Hund');
    expect(await screen.findByText('3 known, 0 learning, 0 ignored.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Bring in 3 words' }));
    expect(await screen.findByText(/Words now known: 2; learning: 0; ignored: 0/)).toBeTruthy();
    const known = await knowledgeFor('de', ['hund|noun', 'katze|noun']);
    expect([...known.values()].map((k) => k.state)).toEqual(['known', 'known']);

    // The import took a backup of the empty profile first; restoring it undoes the import.
    const backups = await screen.findByRole('list', { name: 'Backups' });
    const before = await within(backups).findByText(/Before an import/);
    await user.click(within(before.closest('li')!).getByRole('button', { name: 'Restore…' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Replace your data with this backup?' });
    await user.click(within(dialog).getByRole('button', { name: 'Restore' }));
    expect(await screen.findByText(/^Restored\./)).toBeTruthy();
    expect((await knowledgeFor('de', ['hund|noun', 'katze|noun'])).size).toBe(0);
    expect((await listBackups()).map((b) => b.reason).sort()).toEqual(['before-import', 'before-restore']);
  });

  it('backs up on request and keeps the setting for daily backups', async () => {
    const user = userEvent.setup();
    render(<DataSection />);
    await user.click(await screen.findByRole('button', { name: 'Back up now' }));
    const backups = await screen.findByRole('list', { name: 'Backups' });
    expect(within(backups).getByText(/Taken by you/)).toBeTruthy();
    await user.click(screen.getByRole('switch', { name: 'Back up every day' }));
    const { loadBackupSettings } = await import('../../lib/portability/backup-schedule.ts');
    await waitFor(async () => expect((await loadBackupSettings()).auto).toBe(false));
  });
});
