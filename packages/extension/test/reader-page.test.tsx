// @vitest-environment jsdom
/**
 * The reader page (W46) with a fake background: paste a text and read it, the typography remembered
 * for the text, back to the list, remove after confirming; and the UX-03 checks (every control
 * named, Tab through every control, headings in order, the learned language marked with `lang`).
 */
import './setup-dom.ts';
import 'fake-indexeddb/auto';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createAgent } from '@ui-sdk/react/agent';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AnalyzeResult, Request } from '../lib/protocol.ts';

const local = new Map<string, unknown>();
const sent: Request[] = [];
const fakeBrowser = {
  storage: {
    local: {
      get: vi.fn(async (keys?: string | string[] | null) => {
        const list = keys == null ? [...local.keys()] : Array.isArray(keys) ? keys : [keys];
        return Object.fromEntries(list.filter((k) => local.has(k)).map((k) => [k, structuredClone(local.get(k))]));
      }),
      set: vi.fn(async (items: Record<string, unknown>) => {
        for (const [k, v] of Object.entries(items)) local.set(k, structuredClone(v));
      }),
    },
    onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
  },
  runtime: {
    getURL: (p: string) => `chrome-extension://test${p}`,
    sendMessage: vi.fn(async (r: Request) => {
      sent.push(r);
      if (r.type === 'analyze') {
        const value: AnalyzeResult = { lines: r.lines.map((line) => [...line.matchAll(/\p{L}+|[^\p{L}]+/gu)].map((m) => ({ text: m[0], start: m.index!, end: m.index! + m[0].length, isWord: /\p{L}/u.test(m[0]), itemKey: m[0].toLowerCase() }))), states: {} };
        return { ok: true, value };
      }
      return { ok: true, value: (r.type as string) === 'dict:lookup' ? [] : null };
    }),
  },
  tabs: { create: vi.fn(async () => ({})) },
  i18n: { getUILanguage: () => 'en-US' },
};
vi.mock('wxt/browser', () => ({ browser: fakeBrowser }));
vi.stubGlobal(
  'IntersectionObserver',
  class {
    constructor(private cb: IntersectionObserverCallback) {}
    observe(el: Element) {
      this.cb([{ target: el, isIntersecting: true } as unknown as IntersectionObserverEntry], this as never);
    }
    disconnect() {}
    unobserve() {}
  },
);

const { Reader } = await import('../entrypoints/reader/Reader.tsx');
const { listDocs, loadReading, removeDoc, saveDoc } = await import('../lib/reader/store.ts');
const agent = createAgent();

const GERMAN = 'Der Hund läuft schnell über die Straße und ist nicht müde.\n\nDie Katze sitzt auf dem Dach, und sie ist auch nicht müde, aber sie schläft.';

async function settle(ms = 80) {
  await act(async () => new Promise((resolve) => setTimeout(resolve, ms)));
}

function everyControlNamed(): string[] {
  const entries = agent.snapshot().filter((e) => !e.offPage && e.component !== 'more' && e.component !== 'closed');
  expect(entries.filter((e) => !e.label?.trim()).map((e) => `${e.component} ${e.ref}`), 'controls without a name').toEqual([]);
  return entries.map((e) => e.label!);
}

const TABBABLE = 'a[href], button, input, select, textarea, [tabindex]';
function tabbable(): HTMLElement[] {
  return [...document.body.querySelectorAll<HTMLElement>(TABBABLE)].filter((el) => !(el as HTMLButtonElement).disabled && el.tabIndex >= 0 && !el.closest('[hidden], [inert], [aria-hidden="true"]') && !(el instanceof HTMLInputElement && el.type === 'hidden'));
}
async function tabThrough(user: ReturnType<typeof userEvent.setup>): Promise<number> {
  (document.activeElement as HTMLElement | null)?.blur();
  const expected = tabbable();
  const reached: Element[] = [];
  for (let i = 0; i < expected.length + 1; i++) {
    await user.tab();
    if (document.activeElement === document.body) break;
    reached.push(document.activeElement!);
  }
  expect(reached.length, 'every control is reached by Tab').toBe(expected.length);
  reached.forEach((el, i) => expect(el, `stop ${i}`).toBe(expected[i]));
  return reached.length;
}
function headingsInOrder() {
  const levels = [...document.querySelectorAll('h1, h2, h3, h4, h5, h6')].filter((h) => !h.closest('[hidden]')).map((h) => Number(h.tagName[1]));
  expect(levels[0]).toBe(1);
  expect(levels.flatMap((level, i) => (i && level > levels[i - 1]! + 1 ? [`h${levels[i - 1]} → h${level}`] : []))).toEqual([]);
}

beforeEach(async () => {
  local.clear();
  sent.length = 0;
  for (const d of await listDocs()) await removeDoc(d.id);
  history.replaceState(null, '', '/reader.html');
});
afterEach(() => {
  cleanup();
  document.querySelectorAll('[data-mitaii]').forEach((n) => n.remove());
});

describe('the reader page', () => {
  it('start screen: named controls, Tab order, headings', async () => {
    const user = userEvent.setup();
    render(<Reader search="" />);
    await screen.findByText('Nothing here yet. Paste a text or choose a file above.');
    expect(everyControlNamed()).toEqual(expect.arrayContaining(['Paste a text', 'Read this text', 'Choose a file']));
    expect(await tabThrough(user)).toBeGreaterThanOrEqual(3);
    headingsInOrder();
  });

  it('another chapter is the place at once, before anything is scrolled (W65)', async () => {
    const user = userEvent.setup();
    const now = Date.now();
    await saveDoc({ id: 'two', kind: 'article', title: 'Zwei Tage', lang: 'de', created: now, opened: now, toc: [], chars: 40, chapters: [{ title: 'Eins', chars: 20 }, { title: 'Zwei', chars: 20 }] }, ['<p>Der erste Tag war lang.</p>', '<p>Der zweite Tag war kurz.</p>']);
    render(<Reader search="?doc=two" />);
    const text = () => document.querySelector('.reader-content')?.textContent ?? '';
    await waitFor(() => expect(text()).toContain('erste'), { timeout: 4000 });
    await settle(500);
    await user.click(screen.getByRole('button', { name: 'Next chapter' }));
    await waitFor(() => expect(text()).toContain('zweite'), { timeout: 4000 });
    await settle(40);
    expect((await loadReading('two')).position).toMatchObject({ chapter: 1, block: 0 });
  });

  it('paste German, read it with its words analysed, change the look; back in the list, remove it', async () => {
    const user = userEvent.setup();
    render(<Reader search="" />);
    await user.click(screen.getByRole('textbox', { name: 'Paste a text' }));
    await user.paste(GERMAN);
    await user.click(screen.getByRole('button', { name: 'Read this text' }));
    await screen.findByRole('region', { name: 'Text' });
    const content = document.querySelector<HTMLElement>('.reader-content')!;
    const t0 = performance.now();
    await waitFor(() => expect(content.querySelectorAll('span.w').length).toBeGreaterThan(10), { timeout: 4000 });
    console.log('opened and analysed in', Math.round(performance.now() - t0), 'ms');
    expect(content.lang).toBe('de');
    expect(content.querySelectorAll('p.rblock')).toHaveLength(2);
    expect(content.querySelectorAll('span.w').length).toBeGreaterThan(10);
    expect(sent.find((r) => r.type === 'analyze')).toMatchObject({ lang: 'de' });
    expect(document.querySelector('.reader-title')?.getAttribute('lang')).toBe('de');

    // Every control named, reachable, the headings in order, with the text settings open too.
    await user.click(screen.getByRole('button', { name: 'Text settings' }));
    await settle();
    expect(everyControlNamed()).toEqual(expect.arrayContaining(['Back to your books and texts', 'Mark page as read', 'Text size', 'Line spacing', 'Line length', 'Language of this text']));
    expect(await tabThrough(user)).toBeGreaterThanOrEqual(8);
    headingsInOrder();

    // A theme for this text: remembered with it, and as the start for the next new text.
    await user.click(screen.getByRole('radio', { name: 'Sepia' }));
    await settle(100);
    const [doc] = await listDocs();
    expect((await loadReading(doc!.id)).look?.theme).toBe('sepia');
    expect(local.get('reader')).toMatchObject({ lastLook: { theme: 'sepia' } });
    expect(document.querySelector('main.reader')!.className).toContain('theme-sepia');

    await user.click(screen.getByRole('button', { name: 'Back to your books and texts' }));
    await screen.findByText('Der Hund läuft schnell über die Straße und ist nicht müde.');
    await user.click(screen.getByRole('button', { name: 'Remove “Der Hund läuft schnell über die Straße und ist nicht müde.”' }));
    await user.click(await screen.findByRole('button', { name: 'Remove it' }));
    await screen.findByText('Nothing here yet. Paste a text or choose a file above.');
    expect(await listDocs()).toEqual([]);
  });

  it('says plainly when a file cannot be read', async () => {
    const user = userEvent.setup();
    render(<Reader search="" />);
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    const user2 = userEvent.setup({ pointerEventsCheck: 0, applyAccept: false });
    await user2.upload(input, new File(['PK'], 'brief.docx', { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/^mitaii cannot read this kind of file\. Choose a \.txt, \.md, \.html, \.epub or \.pdf file\.$/));
  });

  it('a removed text says so, with a way back', async () => {
    render(<Reader search="?doc=gone" />);
    await screen.findByText('This text is no longer here. It may have been removed.');
    expect(screen.getByRole('button', { name: 'Back to your books and texts' })).toBeTruthy();
  });
});
