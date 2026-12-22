// @vitest-environment jsdom
/** W72: what the learner sees of the recap, the tutor, the retelling, the journal, the easier version and a page read by AI. */
import '../../test/setup-dom.ts';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createAgent } from '@ui-sdk/react/agent';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AiRequest, AiStatus } from './types.ts';
import type { Writing } from './writing.ts';

vi.setConfig({ testTimeout: 20_000 });

type Answers = Partial<Record<AiRequest['type'], unknown>>;
const estimate = { state: 'ok', estimate: { provider: 'anthropic', model: 'claude-opus-5-6', requests: 1, inputTokens: 900, outputTokens: 900, lines: 6, cachedLines: 0, words: 0, costUsd: 0.0216, spend: { monthUsd: 0, level: 'ok' } } };
const backend = vi.hoisted(() => ({ on: true, answers: {} as Record<string, unknown>, asked: [] as { type: string }[], sent: [] as { type: string }[], keys: [] as string[] }));
vi.mock('./client.ts', () => ({
  callAi: async (m: { type: string }) => {
    backend.asked.push(structuredClone(m));
    if (m.type === 'ai:status') return { enabled: backend.on } as AiStatus;
    const a = backend.answers[m.type];
    return structuredClone(typeof a === 'function' ? await a(m) : (a ?? null));
  },
}));
vi.mock('../protocol.ts', async (original) => ({
  ...(await original<object>()),
  loadSettings: async () => ({ targetLang: 'de', nativeLang: 'en' }),
  send: async (m: { type: string }) => {
    backend.sent.push(m);
    return m.type === 'analyze' ? { lines: [backend.keys.map((itemKey) => ({ text: itemKey, start: 0, end: 1, isWord: true, itemKey }))] } : {};
  },
}));
const { setLocale } = await import('../i18n/index.ts');
const { AfterWatching } = await import('./AfterWatching.tsx');
const { EasierPanel } = await import('./EasierPanel.tsx');
const { ReadPage } = await import('./ReadPage.tsx');
const { JournalPage } = await import('../../entrypoints/write/JournalPage.tsx');
const agent = createAgent();

const answer = (answers: Answers) => Object.assign(backend.answers, answers);
const asked = (type: string) => backend.asked.filter((m) => m.type === type);
const everyControlNamed = () => {
  const entries = agent.snapshot().filter((e) => !e.offPage && e.component !== 'closed');
  expect(entries.filter((e) => !e.label?.trim())).toEqual([]);
  return entries.map((e) => e.label);
};
const entry = (over: Partial<Writing> = {}): Writing => ({ key: 'journal|de|2026-12-22', kind: 'journal', lang: 'de', day: '2026-12-22', at: 5, text: '', words: [{ key: 'Hund|noun', headword: 'Hund', gloss: 'dog' }], ...over });

beforeEach(() => {
  Object.assign(backend, { on: true, answers: { 'ai:cost': estimate }, asked: [], sent: [], keys: [] });
});
afterEach(async () => {
  cleanup();
  await setLocale('en');
});

describe('after watching (AI-13, AI-11, OUT-03)', () => {
  it('shows nothing while AI help is off, and sends nothing until asked', async () => {
    backend.on = false;
    const { container, unmount } = render(<AfterWatching episode="e" lang="de" />);
    await waitFor(() => expect(asked('ai:status')).toHaveLength(1));
    expect(container.textContent).toBe('');
    unmount();
    backend.on = true;
    render(<AfterWatching episode="e" lang="de" />);
    await screen.findByRole('button', { name: 'Recap at your level' });
    expect(backend.asked.filter((m) => m.type !== 'ai:status')).toEqual([]);
  });

  it('tells what a recap sends and costs, writes it, labelled, in the language learned', async () => {
    answer({ 'ai:recap': (m: { cachedOnly?: boolean }) => (m.cachedOnly ? { state: 'none' } : { state: 'ok', recap: { text: 'Anna geht.\n\nSie kommt zurück.', words: [{ word: 'zurück', meaning: 'back' }] }, cached: false }) });
    const user = userEvent.setup();
    render(<AfterWatching episode="e" lang="de" />);
    await user.click(await screen.findByRole('button', { name: 'Recap at your level' }));
    await screen.findByText('Sends the 6 lines you watched to claude-opus-5-6 (about $0.022).');
    expect(asked('ai:recap').every((m) => 'cachedOnly' in m)).toBe(true);
    everyControlNamed();
    await user.click(screen.getByRole('button', { name: 'Write a recap' }));
    expect((await screen.findByText('Sie kommt zurück.')).getAttribute('lang')).toBe('de');
    screen.getByText('AI');
    expect(screen.getByText('zurück').nextSibling!.textContent).toBe('back');
    // the button is gone; the focus is on the text
    expect(document.activeElement?.textContent).toContain('Anna geht.');
  });

  it('can be stopped, and says why it cannot be asked', async () => {
    let end!: (a: unknown) => void;
    answer({ 'ai:recap': (m: { cachedOnly?: boolean }) => (m.cachedOnly ? { state: 'none' } : new Promise((r) => (end = r))), 'ai:stop': () => (end({ state: 'error', error: 'Stopped.' }), null) });
    const user = userEvent.setup();
    const { unmount } = render(<AfterWatching episode="e" lang="de" />);
    await user.click(await screen.findByRole('button', { name: 'Recap at your level' }));
    await screen.findByText(/^Sends the 6 lines/);
    await user.click(screen.getByRole('button', { name: 'Write a recap' }));
    await user.click(await screen.findByRole('button', { name: 'Stop' }));
    expect(asked('ai:stop')).toEqual([{ type: 'ai:stop', task: 'recap:e' }]);
    await screen.findByRole('button', { name: 'Write a recap' });
    unmount();

    answer({ 'ai:cost': { ...estimate, estimate: { ...estimate.estimate, spend: { monthUsd: 10, capUsd: 10, level: 'over' } } } });
    render(<AfterWatching episode="e" lang="de" />);
    await user.click(await screen.findByRole('button', { name: 'Recap at your level' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Write a recap' }).getAttribute('aria-disabled')).toBe('true'));
    expect(screen.queryByText(/^Sends the 6 lines/)).toBeNull();
  });

  it('talks with the tutor; a refused message comes back into the field; Start over has an Undo', async () => {
    const turn = { q: 'Ich mag der Hund.', a: 'Ich auch! Wie heißt er?', fix: 'Ich mag den Hund.', at: 1 };
    answer({ 'ai:tutorThread': (m: { turns?: unknown[] }) => ({ turns: m.turns ?? [] }), 'ai:tutor': { state: 'ok', turns: [turn] } });
    const user = userEvent.setup();
    render(<AfterWatching episode="e" lang="de" />);
    await user.click(await screen.findByRole('button', { name: 'Talk about it' }));
    const field = await screen.findByRole('textbox', { name: 'Your message' });
    await screen.findByText(/a message\)\.$/);
    await user.type(field, 'Ich mag der Hund.{Enter}');
    expect((await screen.findByText('Ich mag den Hund.')).getAttribute('lang')).toBe('de');
    expect(screen.getByText('Ich auch! Wie heißt er?').getAttribute('lang')).toBe('de');
    expect(field).toHaveProperty('value', '');
    everyControlNamed();
    await user.click(screen.getByRole('button', { name: 'Start over' }));
    await screen.findByText('Conversation removed.');
    expect(screen.queryByText('Ich mag den Hund.')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    await screen.findByText('Ich mag den Hund.');
    expect(asked('ai:tutorThread').at(-1)).toMatchObject({ turns: [turn] });
    answer({ 'ai:tutor': { state: 'error', error: 'No answer came.' } });
    await user.type(field, 'Und du?{Enter}');
    await screen.findByText('No answer came.');
    expect(field).toHaveProperty('value', 'Und du?');
  });

  it('corrects a retelling with its notes, and counts the words used well', async () => {
    const own = entry({ key: 'retell|de|e', kind: 'retell', title: 'Film' });
    const text = 'Der Hund lauft.';
    answer({ 'ai:writing': own, 'ai:checkWriting': (m: { writing: Writing }) => ({ state: 'ok', count: ['Hund|noun'], writing: { ...m.writing, check: { text, correct: false, corrected: 'Der Hund läuft.', notes: [{ wrote: 'lauft', better: 'läuft', why: 'The vowel changes.' }], right: ['Hund|noun'] } } }) });
    const user = userEvent.setup();
    render(<AfterWatching episode="e" lang="de" />);
    await user.click(await screen.findByRole('button', { name: 'Retell it in a few lines' }));
    const field = await screen.findByRole('textbox', { name: 'What happened, in your own words' });
    expect(field.getAttribute('lang')).toBe('de');
    await user.type(field, text);
    await user.click(screen.getByRole('button', { name: 'Check with AI help' }));
    expect((await screen.findByText('Der Hund läuft.')).getAttribute('lang')).toBe('de');
    screen.getByText(/The vowel changes\./);
    screen.getByText('One word counts as met once more.');
    expect(backend.sent).toEqual([{ type: 'exposures', lang: 'de', keys: ['Hund|noun'] }]);
    // The correction belongs to the text it was made for.
    await user.type(field, ' Ja.');
    expect(screen.queryByText('Der Hund läuft.')).toBeNull();
  });
});

describe('the journal (OUT-02)', () => {
  it('keeps what is typed, and works without AI help', async () => {
    backend.on = false;
    backend.keys = ['Hund|noun'];
    answer({ 'ai:writing': entry(), 'ai:writings': [] });
    const user = userEvent.setup();
    render(<JournalPage />);
    await user.type(await screen.findByRole('textbox', { name: 'Three sentences about your day' }), 'Mein Hund schläft.');
    await waitFor(() => expect(asked('ai:saveWriting').at(-1)).toMatchObject({ writing: { text: 'Mein Hund schläft.' } }));
    await user.click(screen.getByRole('button', { name: 'Look for the words' }));
    await screen.findByText('✓ in your text');
    expect(asked('ai:checkWriting')).toEqual([]);
    // Being in the text is not being used rightly: nothing is counted.
    expect(backend.sent.filter((m) => m.type === 'exposures')).toEqual([]);
    everyControlNamed();
  });

  it('lists earlier entries, and brings a removed one back', async () => {
    const old = entry({ key: 'journal|de|2026-12-20', day: '2026-12-20', at: 2, text: 'Es regnet.', check: { text: 'Es regnet.', correct: true, corrected: 'Es regnet.', notes: [], right: [] } });
    const kept = new Map([[old.key, old]]);
    answer({ 'ai:writing': entry(), 'ai:writings': () => [...kept.values()], 'ai:saveWriting': (m: { writing: Writing }) => (m.writing.text ? kept.set(m.writing.key, m.writing) : kept.delete(m.writing.key), null) });
    const user = userEvent.setup();
    render(<JournalPage />);
    expect((await screen.findByText('Es regnet.')).getAttribute('lang')).toBe('de');
    await user.click(screen.getByRole('button', { name: 'Remove the entry of Sunday, December 20, 2026' }));
    await waitFor(() => expect(screen.queryByText('Es regnet.')).toBeNull());
    expect(document.activeElement?.textContent).toBe('Undo');
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    await screen.findByText('Es regnet.');
  });
});

describe('the easier version (AI-12)', () => {
  it('stands beside the original; Escape puts it away', async () => {
    answer({ 'ai:easier': { state: 'ok', easier: { text: 'Er ging weg.', words: [] }, cached: false } });
    const close = vi.fn();
    const user = userEvent.setup();
    const { unmount } = render(<EasierPanel lang="de" text="Er begab sich hinfort." onClose={close} />);
    expect((await screen.findByText('Er ging weg.')).getAttribute('lang')).toBe('de');
    expect(screen.getByText('Er begab sich hinfort.').getAttribute('lang')).toBe('de');
    screen.getByText('AI');
    everyControlNamed();
    await user.keyboard('{Escape}');
    expect(close).toHaveBeenCalledOnce();
    unmount();
    expect(asked('ai:stop')).toEqual([{ type: 'ai:stop', task: 'easier:Er begab sich hinfort.' }]);
  });
});

describe('a page read by AI (AI-16)', () => {
  it('is sent only after a click that says so', async () => {
    const text = { width: 1, height: 1, blocks: [], source: 'ocr' };
    answer({ 'ai:readPage': { state: 'ok', text } });
    const read = vi.fn();
    const user = userEvent.setup();
    render(<ReadPage lang="de" volume="v" page={3} onRead={read} />);
    expect(asked('ai:cost')).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Read this page with AI help…' }));
    await screen.findByText(/^The picture of page 4 is sent to .+ \(claude-opus-5-6, about \$0\.022\)\.$/);
    expect(asked('ai:readPage')).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Not now' }));
    await user.click(screen.getByRole('button', { name: 'Read this page with AI help…' }));
    await screen.findByText(/^The picture of page 4/);
    await user.click(screen.getByRole('button', { name: 'Send the picture' }));
    await waitFor(() => expect(read).toHaveBeenCalledWith(text));
    expect(asked('ai:readPage')).toHaveLength(1);
  });
});

describe('in German', () => {
  it('every text is there', async () => {
    const warn = vi.spyOn(console, 'warn');
    await setLocale('de');
    answer({ 'ai:recap': { state: 'none' }, 'ai:tutorThread': { turns: [{ q: 'a', a: 'b', fix: 'c', at: 1 }] }, 'ai:writing': entry({ text: 'x' }), 'ai:writings': [entry({ key: 'k', kind: 'retell', title: 'Film', text: 'Es regnet.' })], 'ai:easier': { state: 'ok', easier: { text: 'y', words: [] } } });
    const user = userEvent.setup();
    render(<AfterWatching episode="e" lang="de" />);
    for (const name of ['Zusammenfassung', 'reden|sprechen|Unterhal', 'erzählen|Nacherz']) await user.click(await screen.findByRole('button', { name: new RegExp(name, 'i') }));
    await screen.findAllByRole('textbox');
    cleanup();
    render(<JournalPage />);
    await screen.findByText('Es regnet.');
    expect(within(screen.getByRole('main')).getByRole('heading', { level: 1 }).textContent).toBe('Tagebuch');
    cleanup();
    render(<EasierPanel lang="de" text="t" onClose={() => {}} />);
    await screen.findByText('y');
    cleanup();
    render(<ReadPage lang="de" volume="v" page={0} onRead={() => {}} />);
    await user.click(screen.getByRole('button'));
    await act(async () => {});
    expect(warn.mock.calls.map((c) => String(c[0])).filter((m) => /no de text/.test(m))).toEqual([]);
  });
});
