// @vitest-environment jsdom
/**
 * The converted pages drawn in German (UX-01): every text they show has a German translation (no
 * "no de text" warnings), and the German words are what the learner sees.
 */
import './setup-dom.ts';
import 'fake-indexeddb/auto';
import type { Outcome, Rating } from '@mitaii/engine';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Card } from '../lib/cards.ts';
import type { FrameSession } from '../lib/session-registry.ts';
import type { ModuleMessage } from '../lib/modules/types.ts';
import type { Request, Settings } from '../lib/protocol.ts';
import type { SessionPlan } from '../lib/review/messages.ts';

const DAY = 86_400_000;
const store = new Map<string, unknown>([['interfaceLanguage', 'de']]);
const sessions: FrameSession[] = [
  {
    frameId: 0,
    state: {
      title: 'Ein Film',
      pageUrl: 'https://example.com/film',
      sources: [{ id: 'a', label: 'Deutsch', lang: 'de', origin: 'site', lines: 120 }],
      subtitles: 'a',
      offsetMs: 500,
      translationOffsetMs: 0,
      otherVideos: 2,
    },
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
  },
  tabs: {
    get: vi.fn(async () => ({ title: 'Ein Film' })),
    sendMessage: vi.fn(async () => ({ ok: true, value: sessions[0]!.state })),
    query: vi.fn(async () => [{ id: 5, url: 'https://example.com/film' }]),
    create: vi.fn(async () => ({})),
  },
  scripting: { executeScript: vi.fn(async () => [{ result: [{ src: 'https://player.example.org/embed', big: true }] }]) },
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
let answered = false;
const plan = (): SessionPlan => ({
  ids: answered ? [] : ['w1'],
  due: 0,
  fresh: answered ? 0 : 1,
  waiting: 3,
  total: 1,
  reviewedToday: answered ? 1 : 0,
  nextDue: answered ? Date.now() + 2 * DAY : undefined,
  heldBack: 4,
  catchUpDays: 2,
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
    if (request.type === 'packStatus') return { state: 'none', pack: { lang: 'de', source: 'none', latest: '2026-12-01', downloadSize: 12_500_000, glossLangs: [], install: { state: 'idle', received: 0, total: 0 } } };
    if (request.type === 'reviewCounts') return { due: 1, fresh: 2, waiting: 3, total: 9, reviewedToday: 0 };
    if (request.type === 'openReviews' || request.type === 'setSite' || request.type === 'syncSites') return null;
    if (request.type === 'cardView') {
      const outcomes: Outcome[] = (['again', 'hard', 'good', 'easy'] as Rating[]).map((rating, i) => ({ rating, intervalDays: [0.001, 0.6, 4.8, 54][i]!, memory: undefined as never }));
      return { card, outcomes, frames: {} };
    }
    throw new Error(`unexpected ${request.type}`);
  },
  loadSettings: async () => ({ enabled: true, targetLang: 'de', nativeLang: 'en', showTranslation: true, retention: 0.9, newPerDay: 10, appearance: { scale: 1, bottom: 10, background: 0.5 } }) as unknown as Settings,
}));
vi.mock('../lib/modules/types.ts', () => ({
  callModule: async (message: ModuleMessage) => {
    switch (message.type) {
      case 'reviews:queue':
        return plan();
      case 'reviews:answer':
        answered = true;
        return { card: { ...card, status: 'review', due: Date.now() + 5 * DAY }, logId: 1 };
      case 'reviews:inbox':
        return [card];
      case 'reviews:held':
        return [{ ...card, status: 'suspended' }];
      case 'packs:list':
        return [{ lang: 'de', source: 'none', version: undefined, latest: '2026-12-01', downloadSize: 12_500_000, glossLangs: ['en', 'fr'], install: { state: 'idle', received: 0 } }];
      case 'packs:sources':
        return [{ lang: 'de', version: '2026-12-01', sources: [{ name: 'Wiktionary', url: 'https://example.org', license: 'CC BY-SA 4.0', usedFor: 'meanings', attribution: 'Wiktionary contributors' }], glosses: [] }];
      case 'onboarding:tiers':
        return (message.langs as string[]).map((lang) => (lang === 'de' ? { lang, tier: 'basic', withPack: 'full' } : { lang, tier: 'good' }));
      case 'onboarding:prepare':
        return { state: 'ready', pool: { lang: message.lang, bands: Array.from({ length: 5 }, (_, b) => Array.from({ length: 12 }, (_, i) => ({ text: `Wort${b}x${i}`, rank: 1 + b * 2000 + i }))), pseudo: Array.from({ length: 14 }, (_, i) => `Quatsch${i}`) } };
      case 'onboarding:seed':
        return { seeded: 1234, kept: 0, unseeded: 0, at: 1 };
      case 'onboarding:starter':
        return { added: 100, skipped: 1 };
      case 'ai:status':
        return { usage: { requests: 2, costUsd: 0.012 }, cache: { choices: 1, explanations: 0, glosses: 2 } };
      default:
        return undefined;
    }
  },
}));

history.replaceState(null, '', '/subtitles.html?tab=5');
const i18n = await import('../lib/i18n/index.ts');
const { Review } = await import('../entrypoints/review/Review.tsx');
const { Subtitles } = await import('../entrypoints/subtitles/Subtitles.tsx');
const { ReviewSection } = await import('../entrypoints/options/sections/Review.tsx');
const { DataSection } = await import('../entrypoints/options/sections/Data.tsx');
const { AiSection } = await import('../entrypoints/options/sections/Ai.tsx');
const { AboutSection } = await import('../entrypoints/options/sections/About.tsx');
const { LanguagePacks } = await import('../entrypoints/options/sections/LanguagePacks.tsx');
const { LanguageSetting } = await import('../lib/i18n/LanguageSetting.tsx');
const { Popup } = await import('../entrypoints/popup/Popup.tsx');
const { VideoEstimateView } = await import('../entrypoints/popup/VideoEstimate.tsx');
const { Onboarding } = await import('../entrypoints/onboarding/Onboarding.tsx');
const { GeneralSection } = await import('../entrypoints/options/sections/General.tsx');
const { DictionariesSection } = await import('../entrypoints/options/sections/Dictionaries.tsx');
const { Options } = await import('../entrypoints/options/Options.tsx');

const warnings: string[] = [];
beforeAll(async () => {
  // As a page does: read the stored choice ("de") before drawing.
  await i18n.ensureI18n();
  expect(i18n.getLocale()).toBe('de');
});
beforeEach(() => {
  warnings.length = 0;
  vi.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => void warnings.push(args.map(String).join(' ')));
  answered = false;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  // Nothing the page showed fell back to English.
  expect(warnings.filter((w) => w.includes('no de text'))).toEqual([]);
});
afterAll(() => i18n.setLocale('en'));

/** Waits for the page to settle, then gives its text (`Intl` puts no-break spaces in "0,01 $"). */
async function settled(): Promise<string> {
  await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));
  return (document.body.textContent ?? '').replace(/\u00a0/g, ' ');
}

describe('pages in German', () => {
  it('review page: question, answer, inbox and summary', async () => {
    const user = userEvent.setup();
    render(<Review />);
    expect(await screen.findByText('Neues Wort. Was bedeutet es hier?')).toBeTruthy();
    expect(document.body.textContent).toContain('1 neue Karte');
    expect(document.body.textContent).toContain('Aufholen: etwa 2 Tage. 4 überfällige Wiederholungen warten');
    await waitFor(() => expect(document.title).toBe('(1) Wiederholen · mitaii'));
    await user.click(screen.getByRole('button', { name: /Antwort zeigen/ }));
    expect(await screen.findByText('Gut')).toBeTruthy();
    expect(screen.getByText('4,8 T.')).toBeTruthy();
    expect(screen.getByRole('group', { name: 'Wie gut wusstest du es?' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: /Gut/ }));
    expect(await screen.findByText('Fertig für jetzt')).toBeTruthy();
    const text = await settled();
    expect(text).toContain('Deine nächste Wiederholung ist in 2 T. fällig.');
    expect(text).toContain('3 neue Karten warten auf einen anderen Tag.');
    expect(text).toContain('Heute 1 beantwortet');
    await user.click(screen.getByRole('tab', { name: /Eingang/ }));
    expect(await screen.findByText('Vielleicht doppelt.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'anrufen ist in Ordnung' })).toBeTruthy();
    await user.click(screen.getByRole('tab', { name: /Wiederholen/ }));
    await user.keyboard('?');
    expect(await screen.findByText('Wiederholen geht ganz ohne Maus.')).toBeTruthy();
  });

  it('subtitles page', async () => {
    render(<Subtitles />);
    expect(await screen.findByText('Untertitel (Deutsch)')).toBeTruthy();
    const text = await settled();
    expect(text).toContain('Auf dieser Seite gibt es noch 2 weitere Videos.');
    expect(text).toContain('Deutsch · Website · 120 Zeilen');
    expect(text).toContain('Übersetzungszeile (Englisch)');
    expect(text).toContain('Untertitelquellen und Schlüssel');
    expect(screen.getAllByText('Umschalt').length).toBeGreaterThan(0);
    await waitFor(() => expect(document.title).toBe('Untertitel: Ein Film · mitaii'));
  });

  it('settings: reviews, your data, AI help, about', async () => {
    render(
      <>
        <LanguageSetting />
        <ReviewSection />
        <DataSection />
        <AiSection />
        <LanguagePacks />
        <AboutSection />
      </>,
    );
    expect(await screen.findByText('Tägliche Zeit')).toBeTruthy();
    await waitFor(() => expect(document.body.textContent).toContain('Wörterbuch'));
    const text = await settled();
    for (const phrase of ['Sprache der Oberfläche', 'Zurückgelegte Karten', 'ausgesetzt', 'Bring mit, was du schon kannst', 'Sicherungen', 'KI-Hilfe verwenden', 'Heute: 2 Anfragen, etwa 0,01 $. Gespeicherte Antworten: 3.', 'Nicht heruntergeladen · 13 MB · Bedeutungen auf Englisch, Französisch', 'Lizenz:', 'Deutsch · Version 2026-12-01', 'Dank an: Wiktionary contributors']) {
      expect(text).toContain(phrase);
    }
  });

  it('the language setting switches the page at once', async () => {
    const user = userEvent.setup();
    render(
      <>
        <LanguageSetting />
        <ReviewSection />
      </>,
    );
    expect(await screen.findByText('Tägliche Zeit')).toBeTruthy();
    await user.click(screen.getByRole('combobox', { name: 'Sprache der Oberfläche' }));
    await user.click(await screen.findByRole('option', { name: 'English' }));
    expect(await screen.findByText('Daily time')).toBeTruthy();
    expect(store.get('interfaceLanguage')).toBe('en');
    await user.click(screen.getByRole('combobox', { name: 'Interface language' }));
    await user.click(await screen.findByRole('option', { name: 'Deutsch' }));
    expect(await screen.findByText('Tägliche Zeit')).toBeTruthy();
  });

  it('toolbar popup: site, reviews, settings, the language’s support and the dictionary', async () => {
    vi.stubGlobal('close', vi.fn());
    render(<Popup />);
    expect(await screen.findByText('3 Karten zu wiederholen')).toBeTruthy();
    expect(await screen.findByText('Grundlegende Unterstützung')).toBeTruthy();
    const text = await settled();
    for (const phrase of ['1 fällig · 2 neu', 'Interaktive Untertitel', 'Ich lerne', 'Übersetzungszeile', 'Volle Unterstützung, sobald das Wörterbuch heruntergeladen ist.', 'Wörterbuch herunterladen (13 MB)', 'Das Wörterbuch für diese Sprache ist noch nicht heruntergeladen', 'Ton dieses Tabs für Karten aufnehmen', 'Wortschatztest']) {
      expect(text).toContain(phrase);
    }
    expect(text).toMatch(/Aus für example\.com|An für example\.com/);
    expect(screen.getByRole('combobox', { name: 'Ich lerne' }).textContent).toContain('Deutsch');
    vi.unstubAllGlobals();
  });

  it('toolbar popup: the estimate for a video', async () => {
    const now = { known: 95, total: 100, ratio: 0.95, excluded: 0 };
    render(<VideoEstimateView estimate={{ state: 'ready', now, before: { ...now, known: 93, ratio: 0.93 } }} />);
    const text = await settled();
    expect(text).toContain('Du kennst 95 % der Wörter in diesem Video');
    expect(text).toContain('93 % → 95 %, seit du angefangen hast');
    expect(text).toContain('Mit Hilfe der Untertitel gut schaubar');
  });

  it('welcome page: languages, check, result and done', async () => {
    const user = userEvent.setup();
    history.replaceState(null, '', '/onboarding.html');
    try {
      render(<Onboarding seed={2} />);
      expect(await screen.findByText('Willkommen bei mitaii')).toBeTruthy();
      expect(await screen.findByText('Grundlegende Unterstützung')).toBeTruthy();
      expect(screen.getByRole('list', { name: 'Schritte der Einrichtung' }).textContent).toContain('Wortschatztest');
      expect(await screen.findByRole('combobox', { name: 'Deine Sprache' })).toBeTruthy();
      await waitFor(() => expect(document.title).toBe('Willkommen · mitaii'));
      await user.click(screen.getByRole('button', { name: 'Weiter' }));
      expect(await screen.findByText('Wörterbuch und Stimme')).toBeTruthy();
      await user.click(screen.getByRole('button', { name: 'Weiter' }));
      expect(await screen.findByText('Wie viele Wörter kennst du?')).toBeTruthy();
      await user.click(screen.getByRole('button', { name: 'Test starten' }));
      expect(await screen.findByText('Wort 1 von 50')).toBeTruthy();
      expect(document.body.textContent).toContain('Tasten: → oder J für Ja');
      // J answers yes on a German keyboard.
      for (let i = 0; i < 20; i++) await user.keyboard(i % 2 ? 'n' : 'j');
      expect(screen.getByText('Wort 21 von 50')).toBeTruthy();
      await user.click(screen.getByRole('button', { name: 'Aufhören und Ergebnis zeigen' }));
      expect(await screen.findByRole('heading', { name: 'Dein Ergebnis' })).toBeTruthy();
      await waitFor(() => expect(document.body.textContent).toContain('1.234 häufige Wörter gelten jetzt als bekannt'));
      expect(document.body.textContent).toMatch(/Du kennst etwa [\d.]+ der 10\.000 häufigsten Wörter\./);
      expect(await settled()).toMatch(/Das sind ungefähr \d+ % der Wörter/);
      await user.click(screen.getByRole('button', { name: 'Fertig' }));
      expect(await screen.findByText('Du bist startklar')).toBeTruthy();
    } finally {
      history.replaceState(null, '', '/subtitles.html?tab=5');
    }
  });

  for (const lang of ['ja', 'zh', 'de']) {
    it(`welcome page: the beginner path for ${lang}`, async () => {
      const user = userEvent.setup();
      history.replaceState(null, '', `/onboarding.html?step=beginner&lang=${lang}`);
      try {
        render(<Onboarding seed={1} />);
        expect(await screen.findByText('Hier geht’s los')).toBeTruthy();
        const heading = { ja: 'Hiragana und Katakana', zh: 'Pinyin und die vier Töne', de: 'Deutsche Laute, die anders sind als im Englischen' }[lang]!;
        expect(screen.getByRole('heading', { name: heading })).toBeTruthy();
        await user.click(screen.getByRole('button', { name: 'Diese Karten hinzufügen' }));
        expect(await screen.findByText('100 Karten zu deinen Wiederholungen hinzugefügt. 1 Wort wurde ausgelassen, weil du es kennst oder es schon eine Karte hat.')).toBeTruthy();
        if (lang === 'ja') {
          await user.click(within(screen.getByRole('group', { name: 'Teste dich selbst' })).getAllByRole('button')[0]!);
          expect(document.body.textContent).toMatch(/von 1 richtig/);
        }
        if (lang === 'zh') {
          expect(document.body.textContent).toContain('Erster Ton · Mutter.');
          await user.click(screen.getByRole('button', { name: '2. Ton' }));
          expect(document.body.textContent).toMatch(/von 1 richtig/);
        }
        if (lang === 'de') expect(document.body.textContent).toContain('b d g am Ende');
      } finally {
        history.replaceState(null, '', '/subtitles.html?tab=5');
      }
    });
  }

  it('settings: watching and dictionaries', async () => {
    render(
      <>
        <GeneralSection />
        <DictionariesSection />
      </>,
    );
    expect(await screen.findByText('Automatisch anhalten')).toBeTruthy();
    const text = await settled();
    for (const phrase of ['Lernmodus', 'Umschalt', 'Aussehen', 'Bedeutungen', 'Deine Sprache', 'Karten', 'Tastenkürzel', 'Wiedergabe', 'Auf einer Website ausgeschaltete Kürzel', 'Wörterbuch hinzufügen', 'Aussprache der Wörter', 'Nachschlagen auf Webseiten']) {
      expect(text).toContain(phrase);
    }
    // No dictionary is installed here (packStatus says none), so there is no built-in one to list (W47).
    expect(text).not.toContain('Eingebautes Wörterbuch');
    expect(screen.getAllByRole('button', { name: /^Taste für „.+“ ändern$/ }).length).toBeGreaterThan(20);
  });

  it('settings page frame', async () => {
    history.replaceState(null, '', '/options.html#dictionaries');
    try {
      render(<Options />);
      expect(await screen.findByRole('tab', { name: 'Schauen' })).toBeTruthy();
      expect(await screen.findByText('Grundlegende Unterstützung')).toBeTruthy();
      await waitFor(() => expect(document.title).toBe('Einstellungen · mitaii'));
      await settled();
    } finally {
      history.replaceState(null, '', '/subtitles.html?tab=5');
    }
  });
});
