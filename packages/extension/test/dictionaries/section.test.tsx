// @vitest-environment jsdom
import '../setup-dom.ts';
import 'fake-indexeddb/auto';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { initEngine } from '@mitaii/engine';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createAgent } from '@ui-sdk/react/agent';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { permissions, resetBrowser, sampleDictionary, storage } from './helpers.ts';

vi.mock('wxt/browser', async () => ({ browser: (await import('./helpers.ts')).browserMock }));
vi.mock('../../lib/protocol.ts', async (original) => ({
  ...(await original<typeof import('../../lib/protocol.ts')>()),
  loadSettings: async () => ({ targetLang: 'de', enabled: true }),
}));

const { DictionariesSection, siteFrom } = await import('../../entrypoints/options/sections/Dictionaries.tsx');
const { closeStore, DB_NAME, listDictionaries } = await import('../../lib/dictionaries/store.ts');
const { engineArchive, importDictionary } = await import('../../lib/dictionaries/importer.ts');
const agent = createAgent();

beforeAll(async () => {
  await initEngine(await readFile(join(dirname(fileURLToPath(import.meta.url)), '../../../engine/pkg/mitaii_wasm_bg.wasm')));
});

beforeEach(async () => {
  resetBrowser();
  closeStore();
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = req.onerror = req.onblocked = () => resolve();
  });
});

function namedControls(): string[] {
  const entries = agent.snapshot().filter((entry) => !entry.offPage && entry.component !== 'more');
  for (const entry of entries) expect(entry.label, `${entry.component} ${entry.ref} has no name`).toBeTruthy();
  return entries.map((entry) => entry.label!);
}

describe('dictionaries settings', () => {
  it('lists the built-in and imported dictionaries per language, every control named', async () => {
    const zip = sampleDictionary();
    await importDictionary(engineArchive(zip), { size: zip.length, fallbackLang: 'de' });
    render(<DictionariesSection />);
    expect(await screen.findByText('Test JMdict')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'German' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Japanese' })).toBeTruthy();
    expect(screen.getByText(/4 entries · frequency · pitch accent · 1 character/)).toBeTruthy();
    expect(screen.getByText('CC BY-SA 4.0 test data')).toBeTruthy();
    const labels = namedControls();
    expect(labels).toEqual(expect.arrayContaining(['Move Test JMdict up', 'Remove Test JMdict', 'Language of Test JMdict', 'Show in the word panel: Test JMdict']));
  });

  it('reorders, hides and removes dictionaries', async () => {
    const user = userEvent.setup();
    const zip = sampleDictionary();
    const info = await importDictionary(engineArchive(zip), { size: zip.length, fallbackLang: 'de' });
    render(<DictionariesSection />);
    await user.click(await screen.findByRole('button', { name: 'Move Test JMdict up' }));
    await waitFor(() => expect((storage.get('dictionaries') as { order: string[] }).order).toEqual([info.id, 'pack']));
    await user.click(screen.getByRole('switch', { name: 'Show in the word panel: Test JMdict' }));
    await waitFor(() => expect((storage.get('dictionaries') as { disabled: string[] }).disabled).toEqual([info.id]));
    await user.click(screen.getByRole('button', { name: 'Remove Test JMdict' }));
    await waitFor(() => expect(screen.queryByText('Test JMdict')).toBeNull());
    expect(await listDictionaries()).toEqual([]);
    expect(storage.get('dictionaries')).toMatchObject({ order: ['pack'], disabled: [] });
  });

  it('imports a dictionary from a file and reports it', async () => {
    // The file input itself is hidden behind the drop zone's button, as ui-sdk renders it.
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const { container } = render(<DictionariesSection />);
    await screen.findByRole('heading', { name: 'German' });
    const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
    const zip = sampleDictionary();
    await user.upload(input, new File([zip], 'jmdict.zip', { type: 'application/zip' }));
    expect(await screen.findByText(/Added “Test JMdict”/, undefined, { timeout: 5000 })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Japanese' })).toBeTruthy();
    expect((await listDictionaries())[0]).toMatchObject({ title: 'Test JMdict', lang: 'ja', size: zip.length });
  });

  it('turns recordings on with one switch (no browser permission needed), and orders the sources', async () => {
    const user = userEvent.setup();
    render(<DictionariesSection />);
    const recordings = await screen.findByRole('switch', { name: 'Recordings of native speakers' });
    await user.click(recordings);
    await waitFor(() => expect((storage.get('wordAudio') as { online: boolean }).online).toBe(true));
    expect(permissions.requested).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Move Computer voice up' }));
    await waitFor(() => expect((storage.get('wordAudio') as { order: string[] }).order).toEqual(['wiktionary', 'lingualibre', 'custom', 'voice', 'tatoeba']));
    await user.click(screen.getByRole('switch', { name: 'Use Tatoeba' }));
    await waitFor(() => expect((storage.get('wordAudio') as { off: string[] }).off).toEqual(['tatoeba']));
  });

  it('adds a custom audio source; a list source asks for its site first', async () => {
    const user = userEvent.setup();
    render(<DictionariesSection />);
    await user.type(await screen.findByRole('textbox', { name: 'Name' }), 'Local');
    await user.type(screen.getByRole('textbox', { name: 'Address' }), 'not an address');
    await user.click(screen.getByRole('button', { name: 'Add source' }));
    expect((await screen.findByRole('alert')).textContent).toContain('https://');
    await user.clear(screen.getByRole('textbox', { name: 'Address' }));
    await user.type(screen.getByRole('textbox', { name: 'Address' }), 'https://audio.example/{{term}.mp3');
    await user.click(screen.getByRole('button', { name: 'Add source' }));
    await waitFor(() => expect((storage.get('wordAudio') as { custom: unknown[] }).custom).toMatchObject([{ name: 'Local', url: 'https://audio.example/{term}.mp3', type: 'audio' }]));
    expect(permissions.requested).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Remove Local' }));
    await waitFor(() => expect((storage.get('wordAudio') as { custom: unknown[] }).custom).toEqual([]));
  });

  it('adds and removes always-on sites', async () => {
    const user = userEvent.setup();
    render(<DictionariesSection />);
    await user.type(await screen.findByPlaceholderText('example.com'), 'https://News.Example.com/article{Enter}');
    await waitFor(() => expect((storage.get('dictionaries') as { alwaysOn: string[] }).alwaysOn).toEqual(['news.example.com']));
    await user.click(await screen.findByRole('button', { name: 'Stop instant lookup on news.example.com' }));
    await waitFor(() => expect((storage.get('dictionaries') as { alwaysOn: string[] }).alwaysOn).toEqual([]));
    expect(siteFrom('localhost')).toBe('localhost');
    expect(siteFrom('not a site')).toBeUndefined();
  });
});
