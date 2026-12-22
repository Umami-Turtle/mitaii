// @vitest-environment jsdom
/**
 * UX-03: every extension page audited for keyboard use and screen readers (the checklist is in
 * docs/architecture.md, section 28). For each page and settings section:
 *
 * - every control has a name (ui-sdk's agent snapshot, as a screen reader or agent finds it);
 * - Tab reaches every control, in document order, and leaves the page again (no trap, no
 *   positive tabindex);
 * - headings go down one level at a time;
 * - text in the language being learned carries `lang`;
 * - dialogs take focus, keep it, and give it back when they close.
 *
 * Focus rings come from ui-sdk's stylesheet (`:focus-visible` on every part and link); the last
 * test makes sure none of our stylesheets takes them away. Layout, contrast and the visual order
 * need a real browser (see the checklist).
 */
import './setup-dom.ts';
import 'fake-indexeddb/auto';
import type { Outcome, Rating } from '@mitaii/engine';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createAgent } from '@ui-sdk/react/agent';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Card } from '../lib/cards.ts';
import type { FrameSession } from '../lib/session-registry.ts';
import type { ModuleMessage } from '../lib/modules/types.ts';
import type { Request, Settings } from '../lib/protocol.ts';
import type { SessionPlan } from '../lib/review/messages.ts';

const DAY = 86_400_000;
const store = new Map<string, unknown>();
const sessions: FrameSession[] = [
  {
    frameId: 0,
    state: { title: 'Ein Film', pageUrl: 'https://example.com/film', sources: [{ id: 'a', label: 'Deutsch', lang: 'de', origin: 'site', lines: 120 }], subtitles: 'a', offsetMs: 500, translationOffsetMs: 0, otherVideos: 0 },
  },
];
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
    session: { get: vi.fn(async () => ({ 'sessions:5': sessions })), set: vi.fn(async () => {}) },
    onChanged: { addListener: vi.fn(), removeListener: vi.fn(), hasListener: vi.fn(() => false) },
  },
  permissions: {
    getAll: vi.fn(async () => ({ origins: [], permissions: [] })),
    contains: vi.fn(async () => true),
    request: vi.fn(async () => true),
    remove: vi.fn(async () => true),
    onAdded: { addListener: vi.fn(), removeListener: vi.fn() },
    onRemoved: { addListener: vi.fn(), removeListener: vi.fn() },
  },
  runtime: {
    sendMessage: vi.fn(async () => undefined),
    getURL: (path: string) => `chrome-extension://test${path}`,
    getManifest: () => ({ version: '0.0.0', name: 'mitaii' }),
    onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
    openOptionsPage: vi.fn(async () => {}),
  },
  tabs: {
    get: vi.fn(async () => ({ title: 'Ein Film' })),
    sendMessage: vi.fn(async () => ({ ok: true, value: sessions[0]!.state })),
    query: vi.fn(async () => [{ id: 5, url: 'https://example.com/film' }]),
    create: vi.fn(async () => ({})),
  },
  scripting: { executeScript: vi.fn(async () => [{ result: { frames: [], video: false } }]) },
  i18n: { getUILanguage: () => 'en-US' },
  alarms: { create: vi.fn(), get: vi.fn(async () => undefined), onAlarm: { addListener: vi.fn() } },
};
vi.mock('wxt/browser', () => ({ browser: fakeBrowser }));

const card: Card = {
  id: 'w1',
  lang: 'de',
  kind: 'word',
  itemKey: 'w1',
  headword: 'anrufen',
  gloss: 'to call',
  scenes: [{ id: 'w1#1', sentence: 'Ich rufe dich an.', marks: [[4, 8], [14, 16]], translation: 'I will call you.', source: { site: 'youtube', id: 'v', title: 'A video', url: 'https://www.youtube.com/watch?v=v', startMs: 90_000, endMs: 93_000 }, hasFrame: false, at: 1 }],
  created: 1,
  status: 'new',
  due: 1,
  flags: ['duplicate'],
};
const plan = (): SessionPlan => ({
  ids: ['w1'],
  due: 0,
  fresh: 1,
  waiting: 3,
  total: 1,
  reviewedToday: 0,
  nextDue: undefined,
  heldBack: 0,
  catchUpDays: 0,
  minutes: 2,
  minutesPerDay: 20,
  spentMinutes: 0,
  secondsPerReview: 10,
  inbox: 1,
  simpleMode: false,
});

vi.mock('../lib/protocol.ts', async (original) => ({
  ...(await original<typeof import('../lib/protocol.ts')>()),
  send: async (request: Request) => {
    switch (request.type) {
      case 'packStatus':
        return { state: 'ready', pack: { lang: 'de', source: 'bundled', glossLangs: [], install: { state: 'idle', received: 0, total: 0 } } };
      case 'reviewCounts':
        return { due: 1, fresh: 2, waiting: 3, total: 9, reviewedToday: 0 };
      case 'cardView': {
        const outcomes: Outcome[] = (['again', 'hard', 'good', 'easy'] as Rating[]).map((rating, i) => ({ rating, intervalDays: [0.001, 0.6, 4.8, 54][i]!, memory: undefined as never }));
        return { card, outcomes, frames: {} };
      }
      default:
        return null;
    }
  },
  loadSettings: async () => ({ enabled: true, targetLang: 'de', nativeLang: 'en', showTranslation: true, retention: 0.9, newPerDay: 10, appearance: { scale: 1, bottom: 10, background: 0.5 } }) as unknown as Settings,
}));
vi.mock('../lib/modules/types.ts', () => ({
  callModule: async (message: ModuleMessage) => {
    switch (message.type) {
      case 'reviews:queue':
        return plan();
      case 'reviews:inbox':
        return [card];
      case 'reviews:held':
        return [{ ...card, status: 'suspended' }];
      case 'packs:list':
        return [{ lang: 'de', source: 'bundled', version: '2026-12-01', glossLangs: ['en'], install: { state: 'idle', received: 0, total: 0 } }];
      case 'packs:sources':
        return [{ lang: 'de', version: '2026-12-01', sources: [{ name: 'Wiktionary', url: 'https://example.org', license: 'CC BY-SA 4.0', usedFor: 'meanings' }], glosses: [] }];
      case 'onboarding:tiers':
        return (message.langs as string[]).map((lang) => ({ lang, tier: 'full' }));
      case 'onboarding:prepare':
        return { state: 'ready', pool: { lang: message.lang, bands: Array.from({ length: 5 }, (_, b) => Array.from({ length: 12 }, (_, i) => ({ text: `Wort${b}x${i}`, rank: 1 + b * 2000 + i }))), pseudo: Array.from({ length: 14 }, (_, i) => `Quatsch${i}`) } };
      case 'onboarding:seed':
        return { seeded: 10, kept: 0, unseeded: 0, at: 1 };
      case 'ai:status':
        return { usage: { requests: 0, costUsd: 0 }, cache: { choices: 0, explanations: 0, glosses: 0 } };
      default:
        return undefined;
    }
  },
}));

// The subtitle manager reads its tab from the address when it loads.
const MANAGER_URL = '/subtitles.html?tab=5';
history.replaceState(null, '', MANAGER_URL);
const { Review } = await import('../entrypoints/review/Review.tsx');
const { Subtitles } = await import('../entrypoints/subtitles/Subtitles.tsx');
const { Options } = await import('../entrypoints/options/Options.tsx');
const { Popup } = await import('../entrypoints/popup/Popup.tsx');
const { Onboarding } = await import('../entrypoints/onboarding/Onboarding.tsx');
const agent = createAgent();

beforeEach(() => {
  store.clear();
  vi.stubGlobal('close', vi.fn());
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  history.replaceState(null, '', MANAGER_URL);
});

async function settle() {
  await act(async () => new Promise((resolve) => setTimeout(resolve, 60)));
}

/** Every control a screen reader or an agent can reach has a name. Returns the names. */
function everyControlNamed(): string[] {
  const entries = agent.snapshot().filter((e) => !e.offPage && e.component !== 'more' && e.component !== 'closed');
  const unnamed = entries.filter((e) => !e.label?.trim()).map((e) => `${e.component} ${e.ref}`);
  expect(unnamed, 'controls without a name').toEqual([]);
  // Plain links are not ui-sdk parts: their text is their name.
  const links = [...document.querySelectorAll('a[href]')].filter((a) => !(a.textContent ?? '').trim() && !a.getAttribute('aria-label'));
  expect(links.map((a) => a.outerHTML)).toEqual([]);
  return entries.map((e) => e.label!);
}

const TABBABLE = 'a[href], button, input, select, textarea, [tabindex]';
function tabbable(root: ParentNode = document.body): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(TABBABLE)].filter((el) => {
    if ((el as HTMLButtonElement).disabled || el.tabIndex < 0) return false;
    if (el.closest('[hidden], [inert], [aria-hidden="true"]')) return false;
    return !(el instanceof HTMLInputElement && el.type === 'hidden');
  });
}

/**
 * Tab from the top to the end: each stop is the next control in document order, and the last Tab
 * leaves the page (no trap). Shift+Tab walks back the same way.
 */
async function tabThrough(user: ReturnType<typeof userEvent.setup>): Promise<number> {
  expect([...document.querySelectorAll('[tabindex]')].filter((el) => Number(el.getAttribute('tabindex')) > 0).map((el) => el.outerHTML.slice(0, 80)), 'positive tabindex').toEqual([]);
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
  // After the last control, Tab leaves the page (user-event wraps to the start; a browser goes to its own toolbar).
  await user.tab();
  expect([document.body, expected[0]], 'Tab moves on from the last control').toContain(document.activeElement);
  return reached.length;
}

/** Headings go down one level at a time, starting at `top`. */
function headingsInOrder(top = 1, root: ParentNode = document.body) {
  const levels = [...root.querySelectorAll('h1, h2, h3, h4, h5, h6')].filter((h) => !h.closest('[hidden]')).map((h) => Number(h.tagName[1]));
  expect(levels.length, 'the page has headings').toBeGreaterThan(0);
  expect(levels[0]).toBe(top);
  const skips = levels.flatMap((level, i) => (i && level > levels[i - 1]! + 1 ? [`h${levels[i - 1]} → h${level}`] : []));
  expect(skips, 'heading levels skipped').toEqual([]);
}

describe('UX-03: pages for keyboard and screen readers', () => {
  it('toolbar popup', async () => {
    const user = userEvent.setup();
    render(<Popup />);
    await screen.findByText('3 cards to review');
    await settle();
    expect(everyControlNamed()).toEqual(expect.arrayContaining(['Subtitles', "I'm learning", 'Translation', 'Review', 'Settings', 'Search words, pages and settings', 'More']));
    expect(await tabThrough(user)).toBeGreaterThanOrEqual(6);
    headingsInOrder();
  });

  it('welcome page: every step, the check by keyboard alone', async () => {
    const user = userEvent.setup();
    history.replaceState(null, '', '/onboarding.html');
    render(<Onboarding seed={4} />);
    await screen.findByText('Full support');
    await screen.findByRole('combobox', { name: 'Your language' });
    everyControlNamed();
    await tabThrough(user);
    headingsInOrder();
    // Next, the Downloads step, Next again, then the check, with Enter and the answer keys only.
    screen.getByRole('button', { name: 'Next' }).focus();
    await user.keyboard('{Enter}');
    // Focus follows to the new step's title, so a screen reader says where the learner is.
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Dictionary and voice' })));
    everyControlNamed();
    headingsInOrder();
    screen.getByRole('button', { name: 'Next' }).focus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'How many words do you know?' })));
    everyControlNamed();
    await tabThrough(user);
    screen.getByRole('button', { name: 'Start the check' }).focus();
    await user.keyboard('{Enter}');
    await screen.findByText('Word 1 of 50');
    await waitFor(() => expect(document.activeElement?.id).toBe('check-title'));
    // The word being tested is in the language learned.
    expect(document.querySelector('.test-word')?.getAttribute('lang')).toBe('de');
    // The progress bar is named and says where the learner is.
    expect(screen.getByRole('progressbar', { name: 'How many words do you know?' })).toBeTruthy();
    everyControlNamed();
    headingsInOrder();
    for (let i = 0; i < 20; i++) await user.keyboard(i % 2 ? '{ArrowLeft}' : '{ArrowRight}');
    screen.getByRole('button', { name: 'Stop and show my result' }).focus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Your result' })));
    await settle();
    everyControlNamed();
    await tabThrough(user);
    headingsInOrder();
  });

  for (const lang of ['ja', 'zh', 'de']) {
    it(`welcome page: the beginner path for ${lang}`, async () => {
      const user = userEvent.setup();
      history.replaceState(null, '', `/onboarding.html?step=beginner&lang=${lang}`);
      render(<Onboarding />);
      await screen.findByRole('heading', { name: 'Start here' });
      await settle();
      everyControlNamed();
      await tabThrough(user);
      headingsInOrder();
      // Kana, characters and German example words are marked with their language.
      const foreign = { ja: '.kana-table', zh: '.sound-main', de: '.sound-main' }[lang]!;
      const marked = [...document.querySelectorAll(foreign)].filter((el) => !el.closest('[lang]')?.getAttribute('lang')?.startsWith(lang));
      expect(marked.map((el) => el.textContent)).toEqual(lang === 'de' ? ['b d g at the end'] : []);
    });
  }

  for (const section of ['general', 'review', 'dictionaries', 'ai', 'data', 'about']) {
    it(`settings: ${section}`, async () => {
      const user = userEvent.setup();
      history.replaceState(null, '', `/options.html#${section}`);
      render(<Options />);
      await screen.findByRole('tab', { name: 'Watching' });
      await settle();
      await settle();
      everyControlNamed();
      await tabThrough(user);
      headingsInOrder();
    });
  }

  it('settings: changing a shortcut by keyboard keeps focus on its button', async () => {
    const user = userEvent.setup();
    history.replaceState(null, '', '/options.html#general');
    render(<Options />);
    const change = await screen.findByRole('button', { name: 'Change the key for “Replay this line”' });
    change.focus();
    await user.keyboard('{Enter}');
    await screen.findByText('Press a key…');
    expect(document.activeElement).toBe(change);
    await user.keyboard('j');
    await waitFor(() => expect(screen.queryByText('Press a key…')).toBeNull());
    expect(document.activeElement).toBe(change);
    // Reset, pressed with the keyboard, keeps focus too (it becomes unavailable, not gone).
    const reset = screen.getByRole('button', { name: 'Reset the key for “Replay this line”' });
    reset.focus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(reset.getAttribute('aria-disabled')).toBe('true'));
    expect(document.activeElement).toBe(reset);
  });

  it('settings: the section list works with arrow keys', async () => {
    const user = userEvent.setup();
    history.replaceState(null, '', '/options.html#general');
    render(<Options />);
    (await screen.findByRole('tab', { name: 'Watching' })).focus();
    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Reviews' }));
    await user.keyboard('{Enter}');
    await waitFor(() => expect(location.hash).toBe('#review'));
  });

  it('review page, and its dialogs give focus back', async () => {
    const user = userEvent.setup();
    history.replaceState(null, '', '/review.html');
    render(<Review />);
    const show = await screen.findByRole('button', { name: /Show answer/ });
    await settle();
    everyControlNamed();
    await tabThrough(user);
    headingsInOrder();
    expect([...document.querySelectorAll('.sentence, .prompt-word, .headline')].every((el) => el.closest('[lang="de"]'))).toBe(true);
    // The shortcut help: opens on "?", holds focus, Escape closes it and focus comes back.
    show.focus();
    await user.keyboard('?');
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
    for (let i = 0; i < 6; i++) {
      await user.tab();
      expect(dialog.contains(document.activeElement), 'focus stays in the dialog').toBe(true);
    }
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(show));
    // Showing the answer by keyboard puts focus on the main answer, not nowhere.
    await user.keyboard('{Enter}');
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: /Good/ })));
  });

  it('subtitle manager', async () => {
    const user = userEvent.setup();
    render(<Subtitles />);
    await screen.findByText('Subtitles (German)');
    await settle();
    everyControlNamed();
    await tabThrough(user);
    headingsInOrder();
  });

  it('no stylesheet of ours takes the focus ring away', () => {
    const root = process.cwd();
    expect(statSync(join(root, 'entrypoints')).isDirectory()).toBe(true);
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (path.endsWith('.css')) files.push(path);
      }
    };
    for (const dir of ['entrypoints', 'ui', 'lib']) walk(join(root, dir));
    const offenders = files.filter((file) => /outline\s*:\s*(none|0)\b/.test(readFileSync(file, 'utf8')));
    expect(offenders).toEqual([]);
  });
});
