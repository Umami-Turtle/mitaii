// @vitest-environment jsdom
/** W45 (DICT-20): Settings → Dictionaries → "Look up elsewhere": add, edit, reorder, remove and reset links. */
import '../setup-dom.ts';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { browserMock, resetBrowser, storage } from './helpers.ts';

vi.mock('wxt/browser', async () => ({ browser: (await import('./helpers.ts')).browserMock }));
(browserMock.storage.local as unknown as { remove: (key: string) => Promise<void> }).remove = async (key: string) => {
  storage.delete(key);
};

const { DictionaryLinks } = await import('../../entrypoints/options/sections/DictionaryLinks.tsx');
const { loadLinks } = await import('../../lib/dictionaries/links.ts');

beforeEach(() => resetBrowser());

const names = () => within(screen.getByRole('list', { name: 'Links to other dictionaries' })).getAllByRole('listitem').map((li) => li.querySelector('.link-name')!.textContent);

describe('links to other dictionaries in the settings', () => {
  it('adds a link, refusing an address without {word} and a link without a name', async () => {
    const user = userEvent.setup();
    render(<DictionaryLinks />);
    await screen.findByRole('list', { name: 'Links to other dictionaries' });
    expect(names()).toEqual(['Jisho', 'Weblio', 'MDBG', '汉典', 'Duden', 'DWDS', 'Wiktionary (Deutsch)', 'Wiktionary', 'Pictures']);
    await user.click(screen.getByRole('button', { name: 'Add link' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByRole('alert').textContent).toBe('Give the link a name.');
    await user.type(screen.getByRole('textbox', { name: 'Name' }), 'Forvo');
    await user.type(screen.getByRole('textbox', { name: 'Address' }), 'https://forvo.com/search/');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByRole('alert').textContent).toBe('The address must start with https:// or http:// and contain {word}.');
    await user.type(screen.getByRole('textbox', { name: 'Address' }), '{{word}');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(names().at(-1)).toBe('Forvo'));
    expect((await loadLinks()).at(-1)).toMatchObject({ name: 'Forvo', url: 'https://forvo.com/search/{word}', lang: '*' });
  });

  it('moves, edits and removes a link, then puts the usual ones back', async () => {
    const user = userEvent.setup();
    render(<DictionaryLinks />);
    await screen.findByRole('list', { name: 'Links to other dictionaries' });
    expect(screen.getByRole('button', { name: 'Move Jisho up' }).hasAttribute('disabled')).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Move Weblio up' }));
    await waitFor(() => expect(names().slice(0, 2)).toEqual(['Weblio', 'Jisho']));

    await user.click(screen.getByRole('button', { name: 'Edit Duden' }));
    const name = screen.getByRole('textbox', { name: 'Name' });
    await user.clear(name);
    await user.type(name, 'Duden online');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(names()).toContain('Duden online'));
    expect((await loadLinks()).find((l) => l.id === 'duden')).toMatchObject({ name: 'Duden online', lang: 'de' });

    // The picture search keeps its translated name when it is edited without renaming it.
    await user.click(screen.getByRole('button', { name: 'Edit Pictures' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(async () => expect((await loadLinks()).find((l) => l.id === 'images')?.name).toBe(''));

    await user.click(screen.getByRole('button', { name: 'Remove DWDS' }));
    await waitFor(() => expect(names()).not.toContain('DWDS'));
    expect(screen.getByText('Removed DWDS.')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Put back the usual links' }));
    await waitFor(() => expect(names()).toContain('DWDS'));
    expect(names().slice(0, 2)).toEqual(['Jisho', 'Weblio']);
  });
});
