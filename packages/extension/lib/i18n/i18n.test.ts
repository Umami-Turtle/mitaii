import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { en, EN_AREAS } from './en/index.ts';
import { formatInterval, formatList, formatNumber, formatUntil, languageName } from './format.ts';
import { getLocale, loadLocaleTexts, LOCALES, resetI18n, resolveLocale, setLocale, t, type LocaleTexts } from './index.ts';
import { allManifestMessages } from './manifest.ts';
import type { Message, Plural } from './types.ts';

const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
const tags = (text: string) => [...text.matchAll(/<(\w+)>/g)].map((m) => m[1]).sort();
const forms = (m: Message): string[] => (typeof m === 'string' ? [m] : Object.values(m));
/** Placeholders a message uses in any of its forms (`count` may be left out of a form like "one"). */
const used = (m: Message) => [...new Set(forms(m).flatMap(placeholders))].filter((p) => p !== 'count').sort();

afterEach(async () => {
  await setLocale('en');
  vi.restoreAllMocks();
});

describe('catalogues', () => {
  it('no key is defined by two English areas', () => {
    const seen = new Map<string, string>();
    const twice: string[] = [];
    for (const [area, texts] of Object.entries(EN_AREAS)) {
      for (const key of Object.keys(texts)) {
        if (seen.has(key)) twice.push(`${key} (${seen.get(key)} and ${area})`);
        seen.set(key, area);
      }
    }
    expect(twice).toEqual([]);
  });

  for (const { code } of LOCALES.filter((l) => l.code !== 'en')) {
    describe(code, () => {
      it('has exactly the English keys', async () => {
        const texts = await loadLocaleTexts(code);
        const missing = Object.keys(en).filter((k) => !(k in texts));
        const extra = Object.keys(texts).filter((k) => !(k in en));
        // Missing keys show in English at runtime; listed here so they get translated.
        expect(missing, `${code} lacks these keys`).toEqual([]);
        expect(extra, `${code} has keys English does not`).toEqual([]);
      });

      it('uses the same placeholders and markup as English', async () => {
        const texts: LocaleTexts = await loadLocaleTexts(code);
        const wrong: string[] = [];
        for (const [key, message] of Object.entries(texts) as [keyof typeof en, Message][]) {
          const source = en[key] as Message;
          if (used(message).join() !== used(source).join()) wrong.push(`${key}: {${used(message)}} instead of {${used(source)}}`);
          for (const form of forms(message)) if (tags(form).join() !== tags(forms(source)[0]!).join()) wrong.push(`${key}: markup ${tags(form)} instead of ${tags(forms(source)[0]!)}`);
          if (typeof message === 'string' !== (typeof source === 'string')) wrong.push(`${key}: plural in one language only`);
        }
        expect(wrong).toEqual([]);
      });

      it('has every plural form the language needs', async () => {
        const texts: LocaleTexts = await loadLocaleTexts(code);
        const needed = new Intl.PluralRules(code).resolvedOptions().pluralCategories;
        const lacking: string[] = [];
        for (const [key, message] of Object.entries(texts)) {
          if (typeof message === 'string') continue;
          for (const category of needed) if (!(category in (message as Plural))) lacking.push(`${key}: ${category}`);
        }
        expect(lacking).toEqual([]);
      });
    });
  }

  it('English plurals have the forms English needs', () => {
    const lacking = Object.entries(en)
      .filter(([, m]) => typeof m !== 'string')
      .flatMap(([key, m]) => ['one', 'other'].filter((c) => !(c in (m as Plural))).map((c) => `${key}: ${c}`));
    expect(lacking).toEqual([]);
  });
});

describe('t', () => {
  it('fills placeholders and picks plural forms', async () => {
    expect(t('review.left', { n: 3 })).toBe('3 left');
    expect(t('review.newCards', { count: 1 })).toBe('1 new card');
    expect(t('review.newCards', { count: 2 })).toBe('2 new cards');
    expect(t('review.newCards', { count: 1234 })).toBe('1,234 new cards');
    await setLocale('de');
    expect(t('review.newCards', { count: 1 })).toBe('1 neue Karte');
    expect(t('review.newCards', { count: 1234 })).toBe('1.234 neue Karten');
  });

  it('shows English, once warned, for a key the language lacks', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await setLocale('de');
    const texts = await loadLocaleTexts('de');
    const saved = texts['review.heading'];
    delete texts['review.heading'];
    try {
      expect(t('review.heading')).toBe('Reviews');
      expect(t('review.heading')).toBe('Reviews');
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0]![0])).toContain('review.heading');
    } finally {
      texts['review.heading'] = saved;
    }
  });

  it('falls back to English for a language mitaii does not have', async () => {
    await setLocale('xx');
    expect(getLocale()).toBe('en');
    expect(t('common.cancel')).toBe('Cancel');
  });

  it('tells listeners when the language changes', async () => {
    const { onLocaleChange } = await import('./index.ts');
    const seen: string[] = [];
    const stop = onLocaleChange(() => seen.push(getLocale()));
    await setLocale('de');
    await setLocale('en');
    stop();
    await setLocale('de');
    expect(seen).toEqual(['de', 'en']);
  });

  it('checks keys and parameters at compile time', () => {
    // These lines only have to fail `tsc`; the calls themselves are harmless.
    // @ts-expect-error: no such key
    t('review.noSuchKey');
    // @ts-expect-error: `n` is required
    t('review.left');
    // @ts-expect-error: plurals need `count`
    t('review.newCards', { n: 1 });
    // @ts-expect-error: unknown parameter
    t('common.cancel', { n: 1 });
  });
});

describe('choosing the language', () => {
  it('takes the learner’s choice, then the browser’s languages, then English', () => {
    expect(resolveLocale('de', ['en-US'])).toBe('de');
    expect(resolveLocale('', ['de-AT', 'en'])).toBe('de');
    expect(resolveLocale(undefined, ['fr-FR', 'de_CH'])).toBe('de');
    expect(resolveLocale('xx', ['ja'])).toBe('en');
    expect(resolveLocale('', [])).toBe('en');
  });

  it('reads the stored choice once and follows later changes', async () => {
    resetI18n();
    const listeners: ((changes: Record<string, { newValue?: unknown }>, area: string) => void)[] = [];
    vi.doMock('wxt/browser', () => ({
      browser: {
        storage: { local: { get: async () => ({ interfaceLanguage: 'de' }) }, onChanged: { addListener: (l: (typeof listeners)[number]) => listeners.push(l), removeListener: () => {} } },
        i18n: { getUILanguage: () => 'en-US' },
      },
    }));
    vi.resetModules();
    const i18n = await import('./index.ts');
    await i18n.ensureI18n();
    expect(i18n.getLocale()).toBe('de');
    expect(i18n.t('common.cancel')).toBe('Abbrechen');
    listeners.forEach((l) => l({ interfaceLanguage: { newValue: 'en' } }, 'local'));
    await vi.waitFor(() => expect(i18n.getLocale()).toBe('en'));
    vi.doUnmock('wxt/browser');
    vi.resetModules();
  });
});

describe('formatting', () => {
  it('formats numbers, lists, language names and intervals for the language', async () => {
    expect(formatNumber(1.5)).toBe('1.5');
    expect(formatList(['German', 'Japanese', 'Chinese'])).toBe('German, Japanese, and Chinese');
    expect(languageName('de')).toBe('German');
    expect(formatInterval(4.78)).toBe('4.8 d');
    expect(formatInterval(60_000 / 86_400_000)).toBe('1 min');
    expect(formatInterval(0.6)).toBe('14 h');
    expect(formatInterval(53.9)).toBe('1.8 mo');
    expect(formatInterval(400)).toBe('1.1 y');
    expect(formatUntil(3 * 3_600_000, 0)).toBe('in 3 h');
    expect(formatUntil(1000, 2000)).toBe('now');
    await setLocale('de');
    expect(formatNumber(1.5)).toBe('1,5');
    expect(formatList(['Deutsch', 'Japanisch'])).toBe('Deutsch und Japanisch');
    expect(languageName('de')).toBe('Deutsch');
    expect(formatInterval(4.78)).toBe('4,8 T.');
    expect(formatUntil(3 * 3_600_000, 0)).toBe('in 3 Std.');
  });
});

describe('manifest name and description', () => {
  const root = fileURLToPath(new URL('../../public/_locales/', import.meta.url));

  it('public/_locales matches the catalogues (run `bun lib/i18n/write-manifest-locales.ts` after changing them)', async () => {
    for (const { folder, json } of await allManifestMessages()) {
      const file = `${root}${folder}/messages.json`;
      expect(existsSync(file), `${file} is missing`).toBe(true);
      expect(readFileSync(file, 'utf8')).toBe(json);
    }
  });

  it('fits the stores’ limits', async () => {
    // Chrome allows 45 characters for the name and 132 for the description.
    for (const { folder, json } of await allManifestMessages()) {
      const messages = JSON.parse(json) as { extName: { message: string }; extDescription: { message: string } };
      expect(messages.extName.message.length, folder).toBeLessThanOrEqual(45);
      expect(messages.extDescription.message.length, folder).toBeLessThanOrEqual(132);
    }
  });

  it('the manifest uses them', () => {
    const config = readFileSync(fileURLToPath(new URL('../../wxt.config.ts', import.meta.url)), 'utf8');
    expect(config).toContain("name: '__MSG_extName__'");
    expect(config).toContain("description: '__MSG_extDescription__'");
    expect(config).toContain("default_locale: 'en'");
  });
});
