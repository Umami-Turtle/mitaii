// @vitest-environment jsdom
/** W75 (LANG-13): one language learned through another: its meanings, its second subtitle line, and lookups inside the meanings. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const store: Record<string, unknown> = {};
vi.mock('wxt/browser', () => ({
  browser: {
    storage: {
      local: {
        get: async (keys: string | string[]) => Object.fromEntries([keys].flat().filter((k) => k in store).map((k) => [k, structuredClone(store[k])])),
        set: async (values: Record<string, unknown>) => void Object.assign(store, structuredClone(values)),
      },
      onChanged: { addListener: () => {} },
    },
    runtime: { sendMessage: async () => ({ ok: true, value: null }) },
  },
}));

const { glossFileFor, learnThrough, normalizeGlossSettings, ownLanguage } = await import('../lib/gloss-language.ts');
const { loadSettings, saveSettings } = await import('../lib/protocol.ts');
const { markNested, nestedText } = await import('../lib/dictionaries/nested-lookup.ts');

const japanese = { lang: 'ja', glossLang: 'en', glosses: [{ lang: 'de', file: 'glosses-de.pack', entryCount: 1, sources: [] }] };

beforeEach(() => {
  for (const key of Object.keys(store)) delete store[key];
});

describe('learning a language through another', () => {
  const settings = learnThrough({ lang: 'en', monolingual: false }, 'ja', 'de');

  it('gives that language its meanings in the other, and leaves the rest alone', () => {
    expect(ownLanguage(settings, 'ja')).toBe('de');
    expect(ownLanguage(settings, 'zh')).toBe('en');
    expect(ownLanguage(settings)).toBe('en');
    expect(glossFileFor(japanese, settings)).toEqual({ lang: 'de', file: 'glosses-de.pack' });
    expect(glossFileFor(japanese, learnThrough(settings, 'ja', undefined))).toBeUndefined();
  });

  it('is taken back without leaving anything, and refuses what no pack has', () => {
    expect(learnThrough(settings, 'ja', undefined)).toEqual({ lang: 'en', monolingual: false });
    expect(normalizeGlossSettings({ lang: 'en', through: { ja: 'xx', de: 'de', zh: 'fr' } })).toEqual({ lang: 'en', monolingual: false, through: { zh: 'fr' } });
  });

  it('shows the second subtitle line in it, without changing the stored own language', async () => {
    store.settings = { targetLang: 'ja', nativeLang: 'en' };
    store.glossLanguage = settings;
    expect((await loadSettings()).nativeLang).toBe('de');
    await saveSettings({ targetLang: 'zh' });
    expect((store.settings as { nativeLang: string }).nativeLang).toBe('en');
    expect((await loadSettings()).nativeLang).toBe('en');
  });

  it('looks words of the meaning up in the language they are written in', () => {
    const root = document.createElement('div');
    root.append(nestedText('der Hund', 'all', undefined, 'de'), nestedText('cf. 犬', 'script'));
    markNested(root, 'ja');
    const words = [...root.querySelectorAll('.nested-word')].map((b) => [b.textContent, b.closest('[lang]')!.getAttribute('lang')]);
    expect(words).toEqual([['der', 'de'], ['Hund', 'de'], ['犬', 'ja']]);
  });
});
