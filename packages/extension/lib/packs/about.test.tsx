// @vitest-environment jsdom
import '../../test/setup-dom.ts';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makePackBrowser } from './fake-browser.ts';
import type { PackCredits } from './handler.ts';
import type { PackInfo } from './types.ts';

const fake = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof makePackBrowser> }));
fake.current = makePackBrowser();
vi.mock('wxt/browser', () => ({
  get browser() {
    return fake.current.browser;
  },
}));

const { AboutSection } = await import('../../entrypoints/options/sections/About.tsx');
const { LanguagePacks } = await import('../../entrypoints/options/sections/LanguagePacks.tsx');
const { GlossLanguageSetting, MonolingualSetting } = await import('../gloss-language-setting.tsx');
const { GLOSS_SETTINGS_KEY } = await import('../gloss-language.ts');

const idle = { state: 'idle' as const, received: 0, total: 0 };
let packs: PackInfo[] = [];
const credits: PackCredits[] = [
  {
    lang: 'ja',
    version: '3.6.2+abc',
    sources: [
      { name: 'JMdict', license: 'CC BY-SA 4.0 (EDRDG licence)', licenseUrl: 'https://www.edrdg.org/edrdg/licence.html', url: 'https://www.edrdg.org/', usedFor: 'Japanese words', attribution: 'This publication has included material from the JMdict' },
    ],
    glosses: [{ lang: 'de', file: 'glosses-de.pack', entryCount: 3, sources: [{ name: 'JMdict', license: 'CC BY-SA 4.0 (EDRDG licence)', url: 'https://www.edrdg.org/', usedFor: 'Japanese words' }] }],
  },
];
const calls: Record<string, unknown>[] = [];

beforeEach(() => {
  fake.current.store.clear();
  fake.current.granted.clear();
  calls.length = 0;
  packs = [
    { lang: 'de', source: 'bundled', version: '2026-12-14+1', glossLangs: ['de', 'fr'], install: idle },
    { lang: 'zh', source: 'none', latest: '2', downloadSize: 63_000_000, glossLangs: [], install: idle },
  ];
  fake.current.browser.runtime.sendMessage.mockImplementation(async (message: Record<string, unknown>) => {
    calls.push(message);
    switch (message.type) {
      case 'packs:list':
        return { ok: true, value: packs };
      case 'packs:sources':
        return { ok: true, value: credits };
      case 'packs:install':
        packs = packs.map((p) => (p.lang === message.lang ? { ...p, install: { state: 'downloading', received: 10, total: 100 } } : p));
        return { ok: true, value: packs.find((p) => p.lang === message.lang) };
      default:
        return { ok: false, error: `unexpected ${String(message.type)}` };
    }
  });
});

describe('About and licences', () => {
  it('lists the dictionaries in Settings → Dictionaries', async () => {
    render(<LanguagePacks />);
    expect(await screen.findByText('German')).toBeTruthy();
    expect(screen.getByText(/Included with mitaii/).textContent).toContain('Meanings in German, French');
    expect(screen.getByText(/Not downloaded/).textContent).toContain('63 MB');
  });

  it('credits every source once, with its licence', async () => {
    render(<AboutSection />);
    const japanese = await screen.findByRole('region', { name: 'Japanese' });
    expect(within(japanese).getAllByRole('link', { name: 'JMdict' })).toHaveLength(1);
    expect(within(japanese).getByRole('link', { name: 'CC BY-SA 4.0 (EDRDG licence)' }).getAttribute('href')).toBe('https://www.edrdg.org/edrdg/licence.html');
    expect(within(japanese).getByText(/This publication has included material from the JMdict/)).toBeTruthy();
  });

  it('downloads without asking for any permission, and shows progress', async () => {
    render(<LanguagePacks />);
    await userEvent.click(await screen.findByRole('button', { name: 'Download' }));
    await waitFor(() => expect(calls).toContainEqual({ type: 'packs:install', lang: 'zh' }));
    expect(fake.current.granted.size).toBe(0);
    const bar = await screen.findByRole('progressbar', { name: 'Downloading the Chinese dictionary' });
    expect(bar.getAttribute('aria-valuenow')).toBe('10');
  });
});

describe('gloss language controls', () => {
  it('saves the learner’s language and the monolingual switch', async () => {
    render(
      <>
        <GlossLanguageSetting />
        <MonolingualSetting />
      </>,
    );
    await userEvent.click(await screen.findByRole('combobox', { name: 'Your language' }));
    await userEvent.click(await screen.findByRole('option', { name: 'French (Français)' }));
    await waitFor(() => expect(fake.current.store.get(GLOSS_SETTINGS_KEY)).toEqual({ lang: 'fr', monolingual: false }));
    await userEvent.click(screen.getByRole('switch', { name: 'Definitions in the language you are learning' }));
    await waitFor(() => expect(fake.current.store.get(GLOSS_SETTINGS_KEY)).toEqual({ lang: 'fr', monolingual: true }));
  });
});
