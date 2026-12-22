// @vitest-environment jsdom
/**
 * The welcome page (ONB-01..03) and the popup's per-video estimate (DISC-01) in jsdom, with the
 * background replaced by stand-ins.
 */
import '../setup-dom.ts';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createAgent } from '@ui-sdk/react/agent';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TestPool } from '../../lib/onboarding/vocab-test.ts';
import type { Settings } from '../../lib/protocol.ts';

const storage = new Map<string, unknown>();
const session = new Map<string, unknown>();
const opened: string[] = [];
const trackReply = { value: null as unknown };
vi.mock('wxt/browser', () => ({
  browser: {
    storage: {
      local: {
        get: async (keys: string | string[]) => Object.fromEntries((Array.isArray(keys) ? keys : [keys]).filter((k) => storage.has(k)).map((k) => [k, structuredClone(storage.get(k))])),
        set: async (items: Record<string, unknown>) => {
          for (const [k, v] of Object.entries(items)) storage.set(k, structuredClone(v));
        },
      },
      session: { get: async (key: string) => (session.has(key) ? { [key]: session.get(key) } : {}) },
      onChanged: { addListener: () => {}, removeListener: () => {} },
    },
    runtime: { getURL: (path: string) => `chrome-extension://id${path}` },
    tabs: {
      create: async ({ url }: { url: string }) => opened.push(url),
      sendMessage: async () => ({ ok: true, value: trackReply.value }),
    },
    permissions: { request: async () => true },
  },
}));

const backend = {
  settings: { enabled: true, targetLang: 'de', nativeLang: 'en', showTranslation: true, retention: 0.9, newPerDay: 10 } as Settings,
  saved: [] as Partial<Settings>[],
  pool: undefined as TestPool | undefined,
  seeds: [] as { lang: string; seedRank: number }[],
  starters: [] as { lang: string; count: number }[],
  comprehension: { now: { known: 95, total: 100, ratio: 0.95, excluded: 3 }, before: { known: 93, total: 100, ratio: 0.93, excluded: 3 } },
  reviewsOpened: 0,
  /** Whether the language's dictionary is on this device (`packs:info`). */
  packSource: 'installed' as 'installed' | 'none',
};

vi.mock('../../lib/protocol.ts', async (original) => ({
  ...(await original<typeof import('../../lib/protocol.ts')>()),
  loadSettings: async () => backend.settings,
  saveSettings: async (patch: Partial<Settings>) => {
    backend.saved.push(patch);
    return (backend.settings = { ...backend.settings, ...patch });
  },
  send: async (request: { type: string }) => {
    if (request.type === 'openReviews') backend.reviewsOpened++;
    return null;
  },
}));
vi.mock('../../lib/onboarding/messages.ts', () => ({
  prepareCheck: async (lang: string) => (backend.pool ? { state: 'ready', pool: { ...backend.pool, lang } } : { state: 'noPack' }),
  seedFromCheck: async (lang: string, seedRank: number) => {
    backend.seeds.push({ lang, seedRank });
    return { seeded: 1234, kept: 0, unseeded: 0, at: 1 };
  },
  addStarter: async (lang: string, count: number) => {
    backend.starters.push({ lang, count });
    return { added: count, skipped: 2 };
  },
  comprehensionOfVideo: async () => backend.comprehension,
  // LANG-02: German has its pack, Japanese's is still to download.
  supportTiers: async (langs: string[]) => langs.map((lang) => (lang === 'de' ? { lang, tier: 'full' } : { lang, tier: 'basic', withPack: 'full' })),
}));
vi.mock('../../lib/modules/types.ts', () => ({
  callModule: async (m: { type: string; lang: string }) =>
    m.type === 'tts:status'
      ? { voices: [], settings: { preferBuiltIn: false }, storage: 0 }
      : { lang: m.lang, source: m.type === 'packs:install' ? 'none' : backend.packSource, glossLangs: [], install: { state: m.type === 'packs:install' ? 'downloading' : 'idle', received: 0, total: 0 } },
}));

const { Onboarding, initialStep } = await import('../../entrypoints/onboarding/Onboarding.tsx');
const { BANDS } = await import('../../lib/onboarding/vocab-test.ts');
const { t } = await import('../../lib/i18n/index.ts');
const { deckAdded } = await import('../../entrypoints/onboarding/Primer.tsx');
const { VideoEstimateView, estimateForTab } = await import('../../entrypoints/popup/VideoEstimate.tsx');
const { Suggestion } = await import('../../entrypoints/popup/Notices.tsx');
const agent = createAgent();

function makePool(): TestPool {
  return {
    lang: 'de',
    bands: BANDS.map(([lo], b) => Array.from({ length: 12 }, (_, i) => ({ text: `wort${b}x${i}`, rank: lo + i }))),
    pseudo: Array.from({ length: 14 }, (_, i) => `fake${i}`),
  };
}

/** Every control must have a name, or neither a screen reader nor an agent can find it. */
function namedControls(): string[] {
  const entries = agent.snapshot().filter((entry) => !entry.offPage && entry.component !== 'more' && entry.component !== 'closed');
  for (const entry of entries) expect(entry.label, `${entry.component} ${entry.ref} has no name: ${JSON.stringify(entry)}`).toBeTruthy();
  return entries.map((entry) => entry.label!);
}

beforeEach(() => {
  storage.clear();
  session.clear();
  opened.length = 0;
  backend.settings = { ...backend.settings, targetLang: 'de' };
  backend.saved = [];
  backend.pool = makePool();
  backend.packSource = 'installed';
  backend.seeds = [];
  backend.starters = [];
  backend.reviewsOpened = 0;
  trackReply.value = null;
  window.history.replaceState(null, '', '/onboarding.html');
});

describe('the welcome page', () => {
  it('starts at the languages, or at the check from the popup', () => {
    expect(initialStep('')).toBe('languages');
    expect(initialStep('?step=check')).toBe('choose');
    expect(initialStep('?step=beginner')).toBe('beginner');
  });

  it('picks the languages, runs the check and shows the result with a next step', async () => {
    const user = userEvent.setup();
    render(<Onboarding seed={3} />);
    await screen.findByText(t('onboarding.welcome'));
    await screen.findByRole('combobox', { name: 'Your language' });
    // The chosen language's support tier, in plain words (LANG-02).
    expect((await screen.findByText('Full support')).closest('p')?.textContent).toContain('a tool made for this language');
    const labels = namedControls();
    for (const label of [t('onboarding.targetLabel'), 'Your language', t('onboarding.next'), t('onboarding.skipAll')]) expect(labels).toContain(label);
    const result = await agent.act({ steps: [{ ref: t('onboarding.targetLabel'), action: 'setValue', args: ['Japanese'] }] });
    expect(result.ok, result.error?.message).toBe(true);
    await waitFor(() => expect(backend.saved).toContainEqual({ targetLang: 'ja' }));
    expect((await screen.findByText('Basic support')).closest('p')?.textContent).toContain('Full support once its dictionary is downloaded.');

    await user.click(screen.getByRole('button', { name: t('onboarding.next') }));
    // The Downloads step: the dictionary is here already.
    expect(await screen.findByText(t('onboarding.packReady'))).toBeTruthy();
    await user.click(screen.getByRole('button', { name: t('onboarding.next') }));
    await user.click(await screen.findByRole('button', { name: t('onboarding.checkStart') }));
    // A learner who knows the 2,000 most common words and rejects made-up ones.
    const ranks = new Map(backend.pool!.bands.flat().map((w) => [w.text, w.rank]));
    for (let i = 0; i < 60; i++) {
      const word = document.querySelector('.test-word')?.textContent;
      if (!word) break;
      const rank = ranks.get(word);
      await user.click(screen.getByRole('button', { name: rank !== undefined && rank <= 2000 ? t('onboarding.know') : t('onboarding.dontKnow') }));
    }
    expect(await screen.findByRole('heading', { name: t('onboarding.resultTitle') })).toBeTruthy();
    expect(screen.getByText(/You know about [\d,]+ of the 10,000 most common words\./)).toBeTruthy();
    await waitFor(() => expect(screen.getByText(t('onboarding.seeded', { count: 1234 }))).toBeTruthy());
    expect(backend.seeds).toHaveLength(1);
    expect(backend.seeds[0]!.lang).toBe('ja');
    expect(backend.seeds[0]!.seedRank).toBeGreaterThan(1000);
    const saved = storage.get('onboarding') as { results: Record<string, { known: number }> };
    expect(saved.results.ja!.known).toBeGreaterThan(1000);
    // The next step: a YouTube search at about this level.
    const link = screen.getByRole('link', { name: t('onboarding.suggestionSearch') });
    expect(link.getAttribute('href')).toMatch(/^https:\/\/www\.youtube\.com\/results\?search_query=/);
    namedControls();
  });

  it('answers with the keyboard and can stop early', async () => {
    render(<Onboarding seed={5} />);
    window.history.replaceState(null, '', '/onboarding.html');
    fireEvent.click(await screen.findByRole('button', { name: t('onboarding.next') }));
    await screen.findByRole('heading', { name: t('onboarding.setupTitle') });
    fireEvent.click(screen.getByRole('button', { name: t('onboarding.next') }));
    fireEvent.click(await screen.findByRole('button', { name: t('onboarding.checkStart') }));
    await screen.findByText(t('onboarding.progress', { n: 1, total: 50 }));
    for (let i = 0; i < 20; i++) act(() => void fireEvent.keyDown(window, { key: i % 2 ? 'ArrowLeft' : 'y' }));
    expect(screen.getByText(t('onboarding.progress', { n: 21, total: 50 }))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: t('onboarding.stopEarly') }));
    expect(await screen.findByRole('heading', { name: t('onboarding.resultTitle') })).toBeTruthy();
  });

  it('offers the dictionary when the language has none yet', async () => {
    backend.pool = undefined;
    backend.packSource = 'none';
    render(<Onboarding />);
    fireEvent.click(await screen.findByRole('button', { name: t('onboarding.next') }));
    await screen.findByRole('heading', { name: t('onboarding.setupTitle') });
    fireEvent.click(screen.getByRole('button', { name: t('onboarding.next') }));
    fireEvent.click(await screen.findByRole('button', { name: t('onboarding.checkStart') }));
    // Off until the page knows which dictionary there is; a click before that does nothing.
    const download = await screen.findByRole('button', { name: t('onboarding.downloadPack') });
    await waitFor(() => expect(download.getAttribute('aria-disabled')).not.toBe('true'));
    fireEvent.click(download);
    expect(await screen.findByText(t('onboarding.downloading'))).toBeTruthy();
  });

  it('starts the dictionary download by itself in the Downloads step', async () => {
    backend.packSource = 'none';
    const calls: string[] = [];
    const types = await import('../../lib/modules/types.ts');
    const spy = vi.spyOn(types, 'callModule').mockImplementation(async (m) => {
      const message = m as { type: string; lang: string };
      calls.push(message.type);
      if (message.type === 'tts:status') return { voices: [], settings: { preferBuiltIn: false }, storage: 0 };
      return { lang: message.lang, source: 'none', latest: '1', glossLangs: [], install: { state: message.type === 'packs:install' ? 'downloading' : 'idle', received: 0, total: 0 } };
    });
    render(<Onboarding />);
    fireEvent.click(await screen.findByRole('button', { name: t('onboarding.next') }));
    expect(await screen.findByText(t('onboarding.downloading'))).toBeTruthy();
    expect(calls).toContain('packs:install');
    spy.mockRestore();
  });

  it('offers the dictionary before the starter deck when it is missing', async () => {
    backend.packSource = 'none';
    window.history.replaceState(null, '', '/onboarding.html?step=beginner');
    render(<Onboarding />);
    expect(await screen.findByText(t('onboarding.deckNeedsPack'))).toBeTruthy();
    expect(screen.queryByRole('button', { name: t('onboarding.deckAdd') })).toBeNull();
  });

  it('can be skipped from the first step', async () => {
    render(<Onboarding />);
    fireEvent.click(await screen.findByRole('button', { name: t('onboarding.skipAll') }));
    expect(await screen.findByText(t('onboarding.doneTitle'))).toBeTruthy();
    await waitFor(() => expect(storage.get('onboarding')).toMatchObject({ skipped: true }));
  });

  it('shows the Japanese primer and adds a starter deck of the chosen size', async () => {
    backend.settings = { ...backend.settings, targetLang: 'ja' };
    window.history.replaceState(null, '', '/onboarding.html?step=beginner');
    render(<Onboarding />);
    expect(await screen.findByText('Hiragana and katakana')).toBeTruthy();
    expect(screen.getAllByText('あ').length).toBeGreaterThan(0);
    const result = await agent.act({ steps: [{ ref: t('onboarding.deckSize'), action: 'setValue', args: ['300'] }] });
    expect(result.ok, result.error?.message).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: t('onboarding.deckAdd') }));
    expect(await screen.findByText(deckAdded({ added: 300, skipped: 2 }))).toBeTruthy();
    expect(backend.starters).toEqual([{ lang: 'ja', count: 300 }]);
    // The kana self-check answers.
    const choice = screen.getByRole('group', { name: 'Check yourself' }).querySelectorAll('button')[0]!;
    fireEvent.click(choice);
    expect(screen.getByText(/of 1 right/)).toBeTruthy();
    namedControls();
  });

  it('plays Chinese tones and German sounds with the synthesised voice', async () => {
    const spoken: { text: string; lang: string }[] = [];
    vi.stubGlobal('SpeechSynthesisUtterance', class {
      lang = '';
      rate = 1;
      constructor(public text: string) {}
    });
    vi.stubGlobal('speechSynthesis', {
      getVoices: () => [{ lang: 'zh-CN' }, { lang: 'de-DE' }],
      speak: (u: { text: string; lang: string }) => spoken.push({ text: u.text, lang: u.lang }),
      cancel: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
    });
    backend.settings = { ...backend.settings, targetLang: 'zh' };
    window.history.replaceState(null, '', '/onboarding.html?step=beginner');
    const { unmount } = render(<Onboarding />);
    fireEvent.click(await screen.findByRole('button', { name: 'Hear mǎ' }));
    expect(spoken).toEqual([{ text: '马', lang: 'zh-CN' }]);
    expect(screen.getByText(/synthesised voice/)).toBeTruthy();
    unmount();

    backend.settings = { ...backend.settings, targetLang: 'de' };
    render(<Onboarding />);
    fireEvent.click(await screen.findByRole('button', { name: 'Hear “Käse”' }));
    expect(spoken.at(-1)).toEqual({ text: 'Käse', lang: 'de-DE' });
    vi.unstubAllGlobals();
  });
});

describe('the popup’s estimate for a video', () => {
  it('says how much of the video is known, what it means, and the change since starting', () => {
    render(<VideoEstimateView estimate={{ state: 'ready', ...backend.comprehension }} />);
    expect(screen.getByText(t('popup.estimate.known', { percent: '95%' }))).toBeTruthy();
    expect(screen.getByText(t('popup.estimate.change', { from: '93%', to: '95%' }))).toBeTruthy();
    expect(screen.getByText(/Good to watch/)).toBeTruthy();
  });

  it('leaves the change out when nothing changed, and says when there is nothing to count', () => {
    const same = { known: 99, total: 100, ratio: 0.99, excluded: 0 };
    const { unmount } = render(<VideoEstimateView estimate={{ state: 'ready', now: same, before: same }} />);
    expect(screen.getByText(t('popup.estimate.known', { percent: '99%' }))).toBeTruthy();
    expect(screen.queryByText(/since you started watching/)).toBeNull();
    expect(screen.getByText(/Comfortable/)).toBeTruthy();
    unmount();
    const empty = { known: 0, total: 0, ratio: 0, excluded: 0 };
    render(<VideoEstimateView estimate={{ state: 'ready', now: empty, before: empty }} />);
    expect(screen.getByText(t('popup.estimate.noWords'))).toBeTruthy();
  });

  it('asks the tab’s session for its lines', async () => {
    expect(await estimateForTab(4, 'de')).toEqual({ state: 'none' });
    session.set('sessions:4', [{ frameId: 0, state: { subtitles: 's1', sources: [] } }]);
    trackReply.value = { id: 's1', label: 'Deutsch', lang: 'de-DE', lines: ['Hallo'], startedAt: 1 };
    expect(await estimateForTab(4, 'de')).toEqual({ state: 'ready', ...backend.comprehension });
    trackReply.value = { id: 's1', label: 'English', lang: 'en', lines: ['Hello'], startedAt: 1 };
    expect(await estimateForTab(4, 'de')).toEqual({ state: 'otherLanguage' });
  });

  it('invites to the vocabulary check until it is taken or put off', async () => {
    const first = render(<Suggestion lang="de" />);
    fireEvent.click(await screen.findByRole('button', { name: t('popup.checkStart') }));
    await waitFor(() => expect(opened).toEqual(['chrome-extension://id/onboarding.html?step=check']));
    fireEvent.click(screen.getByRole('button', { name: t('langSwitch.notNow') }));
    await waitFor(() => expect(storage.get('popup:later')).toMatchObject({ 'check:de': expect.any(Number) }));
    first.unmount();
    // Put off for this language only, and gone for good once taken.
    const later = render(<Suggestion lang="de" />);
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByRole('button', { name: t('popup.checkStart') })).toBeNull();
    later.unmount();
    storage.set('popup:later', {});
    storage.set('onboarding', { results: { de: { at: 1, known: 3000 } } });
    render(<Suggestion lang="de" />);
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByRole('button', { name: t('popup.checkStart') })).toBeNull();
  });
});
