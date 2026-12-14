import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makePackBrowser } from './packs/fake-browser.ts';

const fake = vi.hoisted(() => ({ current: undefined as unknown as ReturnType<typeof makePackBrowser> }));
vi.mock('wxt/browser', () => ({
  get browser() {
    return fake.current.browser;
  },
}));

const { browserGlossLanguage, GLOSS_SETTINGS_KEY, glossFileFor, glossLanguagesOf, loadGlossSettings, normalizeGlossSettings, ownLanguage, updateGlossSettings } = await import('./gloss-language.ts');

const manifest = {
  lang: 'de',
  glossLang: 'en',
  glosses: [
    { lang: 'de', file: 'glosses-de.pack', entryCount: 1, sources: [] },
    { lang: 'fr', file: 'glosses-fr.pack', entryCount: 1, sources: [] },
  ],
};

beforeEach(() => {
  fake.current = makePackBrowser();
});

describe('gloss language settings', () => {
  it('follows the browser when it can, English otherwise', () => {
    expect(browserGlossLanguage(['fr-CA', 'en'])).toBe('fr');
    expect(browserGlossLanguage(['ja-JP', 'pt-BR'])).toBe('pt');
    expect(browserGlossLanguage(['ja-JP'])).toBe('en');
    expect(browserGlossLanguage([])).toBe('en');
  });

  it('keeps only valid stored values', () => {
    expect(normalizeGlossSettings(undefined)).toEqual({ lang: '', monolingual: false });
    expect(normalizeGlossSettings({ lang: 'fr', monolingual: true })).toEqual({ lang: 'fr', monolingual: true });
    expect(normalizeGlossSettings({ lang: 'klingon', monolingual: 'yes' as never })).toEqual({ lang: '', monolingual: false });
  });

  it('stores changes under its own key, in order', async () => {
    await Promise.all([updateGlossSettings((s) => ({ ...s, lang: 'es' })), updateGlossSettings((s) => ({ ...s, monolingual: true }))]);
    expect(fake.current.store.get(GLOSS_SETTINGS_KEY)).toEqual({ lang: 'es', monolingual: true });
    expect(await loadGlossSettings()).toEqual({ lang: 'es', monolingual: true });
    expect(ownLanguage({ lang: 'es', monolingual: false })).toBe('es');
  });
});

describe('choosing a gloss file', () => {
  it('uses the learner’s language when the pack has it', () => {
    expect(glossFileFor(manifest, { lang: 'fr', monolingual: false })).toEqual({ lang: 'fr', file: 'glosses-fr.pack' });
    expect(glossFileFor(manifest, { lang: 'it', monolingual: false })).toBeUndefined();
    expect(glossFileFor(manifest, { lang: 'en', monolingual: false })).toBeUndefined();
  });

  it('prefers monolingual definitions only when asked', () => {
    expect(glossFileFor(manifest, { lang: 'fr', monolingual: true })).toEqual({ lang: 'de', file: 'glosses-de.pack' });
    expect(glossFileFor({ ...manifest, lang: 'ja' }, { lang: 'fr', monolingual: true })).toEqual({ lang: 'fr', file: 'glosses-fr.pack' });
    expect(glossFileFor({ lang: 'zh', glossLang: 'en' }, { lang: 'en', monolingual: true })).toBeUndefined();
  });

  it('lists what a pack offers', () => {
    expect(glossLanguagesOf(manifest)).toEqual(['de', 'fr']);
    expect(glossLanguagesOf({})).toEqual([]);
  });
});
