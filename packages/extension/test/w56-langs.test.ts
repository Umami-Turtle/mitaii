/**
 * W56, more languages: right-to-left lines and the word cursor (LANG-07), the romanisation shown over
 * words (LANG-11), language detection and the switch between the learner's languages (LANG-12), and
 * the level presets for the new languages.
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('wxt/browser', () => ({ browser: {} }));

const { cursorStep, hasRomanization, isRightToLeft, romanOver, textDirection } = await import('../lib/overlay/direction.ts');
const { detectContentLanguage, guessLanguage, normalizeLanguage, switchOffer } = await import('../lib/language-guess.ts');
const { nextLanguage, switchLanguage, switchToNext, withRecent, yourLanguages } = await import('../lib/language-switch.ts');
const { browser } = (await import('wxt/browser')) as unknown as { browser: Record<string, unknown> };
const { levelsFor } = await import('../lib/onboarding/levels.ts');
const { LANGUAGES } = await import('../lib/protocol.ts');

describe('LANG-07: direction', () => {
  it('knows the languages written right to left', () => {
    for (const lang of ['ar', 'ar-EG', 'he', 'fa', 'ur', 'ps', 'yi', 'ckb']) expect(isRightToLeft(lang), lang).toBe(true);
    for (const lang of ['de', 'ru', 'th', 'ko', 'ja', '', undefined]) expect(isRightToLeft(lang), String(lang)).toBe(false);
    expect(textDirection('ar')).toBe('rtl');
    expect(textDirection('es')).toBe('ltr');
  });

  it('lets a script subtag decide', () => {
    expect(isRightToLeft('az-Arab')).toBe(true);
    expect(isRightToLeft('ku-Latn')).toBe(false);
    expect(isRightToLeft('ug-Cyrl')).toBe(false);
  });

  it('moves the word cursor the way the keys point on screen', () => {
    // `]` means "right": the next word in a left-to-right line, the previous one in a right-to-left line.
    expect(cursorStep(1, 'ltr')).toBe(1);
    expect(cursorStep(-1, 'ltr')).toBe(-1);
    expect(cursorStep(1, 'rtl')).toBe(-1);
    expect(cursorStep(-1, 'rtl')).toBe(1);
    expect(cursorStep(1, undefined)).toBe(1);
  });
});

describe('LANG-11: romanisation over words', () => {
  const word = { text: 'привет', isWord: true, roman: 'privet' };

  it('shows only over words not known yet, while readings are on', () => {
    expect(romanOver(word, 'new', true)).toBe('privet');
    expect(romanOver(word, 'learning', true)).toBe('privet');
    expect(romanOver(word, 'known', true)).toBeUndefined();
    expect(romanOver(word, 'ignored', true)).toBeUndefined();
    expect(romanOver(word, 'new', false)).toBeUndefined();
    expect(romanOver(word, 'known', true, true)).toBe('privet');
  });

  it('leaves words without one, punctuation, and Han or kana alone', () => {
    expect(romanOver({ text: 'hola', isWord: true }, 'new', true)).toBeUndefined();
    expect(romanOver({ text: ', ', isWord: false, roman: 'x' }, 'new', true)).toBeUndefined();
    expect(romanOver({ text: '学校', isWord: true, roman: 'xuéxiào' }, 'new', true)).toBeUndefined();
  });

  it('knows which languages have one', () => {
    for (const lang of ['ru', 'ko', 'el', 'ar', 'th', 'he', 'uk']) expect(hasRomanization(lang), lang).toBe(true);
    for (const lang of ['es', 'de', 'fr', 'ja', 'zh']) expect(hasRomanization(lang), lang).toBe(false);
  });
});

describe('LANG-12: what language is this?', () => {
  it('tells scripts with one main language apart', () => {
    expect(guessLanguage('ภาษาไทยเป็นภาษาที่สวยงามมาก ฉันอยากเรียนภาษาไทยทุกวันครับ')).toBe('th');
    expect(guessLanguage('안녕하세요 저는 한국어를 공부하고 있어요 정말 재미있어요')).toBe('ko');
    expect(guessLanguage('Καλημέρα, τι κάνεις; Είμαι πολύ καλά, ευχαριστώ πολύ φίλε μου.')).toBe('el');
    expect(guessLanguage('שלום, מה שלומך? אני לומד עברית כל יום בבוקר עם חברים.')).toBe('he');
  });

  it('tells Arabic-script languages apart by their own letters', () => {
    expect(guessLanguage('مرحبا كيف حالك؟ أنا بخير والحمد لله، هذا الكتاب جميل جدا يا صديقي.')).toBe('ar');
    expect(guessLanguage('سلام، حال شما چطور است؟ من امروز به کتابخانه می‌روم و یک کتاب فارسی می‌خوانم.')).toBe('fa');
    expect(guessLanguage('آپ کیسے ہیں؟ میں ٹھیک ہوں، شکریہ۔ یہ کتاب بہت اچھی ہے اور میں اسے پڑھ رہا ہوں۔')).toBe('ur');
  });

  it('tells Cyrillic languages apart by letters, then by words', () => {
    expect(guessLanguage('Привет, как дела? Это очень интересный фильм, и мы его смотрим вместе.')).toBe('ru');
    expect(guessLanguage('Привіт, як справи? Це дуже цікавий фільм, і ми його дивимося разом із ними.')).toBe('uk');
    expect(guessLanguage('Здраво, како си? Ово је веома занимљив филм и ми га гледамо заједно, ђаче.')).toBe('sr');
    expect(guessLanguage('Здравей, как си? Аз съм добре, това е много хубав филм и ние го гледаме заедно, не е ли така?')).toBe('bg');
  });

  it('still tells the Latin-script languages apart, and German, Japanese and Chinese as before', () => {
    expect(guessLanguage('Hola, ¿qué tal? Yo no sé por qué la casa de los padres es tan grande, pero me gusta mucho con ellos y para ti.')).toBe('es');
    expect(guessLanguage('Bugün çok güzel bir gün, ama ben evde kalıyorum. Bu film için çok teşekkür ederim, evet gerçekten bir şey var.')).toBe('tr');
    expect(guessLanguage('Ich habe heute keine Zeit, aber wir sehen uns morgen. Das ist nicht so schlimm, du kannst auch mit dem Zug zu mir kommen, es ist nicht weit.')).toBe('de');
    expect(guessLanguage('今日は時間がないけど、明日また会いましょう。それは大丈夫です。')).toBe('ja');
    expect(guessLanguage('ok')).toBeUndefined();
  });

  it('reads language names and codes', () => {
    expect(normalizeLanguage('ara')).toBe('ar');
    expect(normalizeLanguage('iw')).toBe('he');
    expect(normalizeLanguage('Farsi')).toBe('fa');
    expect(normalizeLanguage('es-419')).toBe('es');
    expect(normalizeLanguage('th-TH')).toBe('th');
  });

  it('trusts the subtitle track, then the text, then the page', () => {
    expect(detectContentLanguage({ trackLang: 'es-MX', pageLang: 'en', text: 'Привет, как дела? Это очень интересный фильм.' })).toEqual({ lang: 'es', from: 'track' });
    expect(detectContentLanguage({ pageLang: 'en', text: 'Привет, как дела? Это очень интересный фильм, и мы его смотрим вместе.' })).toEqual({ lang: 'ru', from: 'text' });
    expect(detectContentLanguage({ pageLang: 'fr-FR', text: 'ok' })).toEqual({ lang: 'fr', from: 'page' });
    expect(detectContentLanguage({ pageLang: 'und' })).toBeUndefined();
  });

  it('offers a switch only when it helps', () => {
    const offered = LANGUAGES.map((l) => l.code);
    const es = { lang: 'es', from: 'track' as const };
    expect(switchOffer('de', es, { offered })).toBe('es');
    // Already learning it, it is the learner's own language (a translation track), or declined here.
    expect(switchOffer('es', es, { offered })).toBeUndefined();
    expect(switchOffer('de', { lang: 'en', from: 'page' }, { own: 'en', offered })).toBeUndefined();
    expect(switchOffer('de', es, { offered, declined: ['es'] })).toBeUndefined();
    // A language mitaii does not offer is not suggested.
    expect(switchOffer('de', { lang: 'xx', from: 'text' }, { offered })).toBeUndefined();
    expect(switchOffer('de', undefined, { offered })).toBeUndefined();
  });
});

describe('LANG-12: switching between your languages', () => {
  it('lists the active language, recent ones, then ones with something due', () => {
    expect(yourLanguages('de', ['ja', 'de', 'es'], { ko: { due: 3, fresh: 0, at: 0 }, ru: { due: 0, fresh: 0, at: 0 } })).toEqual(['de', 'ja', 'es', 'ko']);
    expect(yourLanguages('de', [])).toEqual(['de']);
  });

  it('moves to the next language in a fixed order, round', () => {
    const mine = ['es', 'de', 'ja'];
    expect(nextLanguage('de', mine)).toBe('ja');
    expect(nextLanguage('ja', mine)).toBe('es');
    expect(nextLanguage('es', mine)).toBe('de');
    // One language: nowhere to go.
    expect(nextLanguage('de', ['de'])).toBeUndefined();
  });

  it('remembers the language switched from, even when the page saved the new one first', async () => {
    const area: Record<string, unknown> = { settings: { targetLang: 'de' } };
    browser.storage = {
      local: {
        get: async (key: string) => (key in area ? { [key]: area[key] } : {}),
        set: async (values: Record<string, unknown>) => void Object.assign(area, values),
      },
    };
    // The popup's own list saves the choice at once, before the switch reads the settings.
    area.settings = { targetLang: 'es' };
    expect(await switchLanguage('es', 'de')).toEqual(['es', 'de']);
    expect((area.settings as { targetLang: string }).targetLang).toBe('es');
    // The shortcut then moves between the two.
    expect(await switchToNext()).toBe('de');
    expect((area.settings as { targetLang: string }).targetLang).toBe('de');
    expect(area['languages:recent']).toEqual(['de', 'es']);
    delete browser.storage;
  });

  it('keeps the recent list short and without repeats', () => {
    let recent: string[] = [];
    for (const l of ['de', 'ja', 'de', 'es', 'ko', 'ru', 'ar', 'th', 'fr', 'it']) recent = withRecent(recent, l);
    expect(recent[0]).toBe('it');
    expect(new Set(recent).size).toBe(recent.length);
    expect(recent.length).toBeLessThanOrEqual(8);
  });
});

describe('the language list', () => {
  it('offers the new languages, each once', () => {
    const codes = LANGUAGES.map((l) => l.code);
    for (const code of ['de', 'ja', 'zh', 'es', 'fr', 'ru', 'ko', 'ar', 'th', 'he', 'fa']) expect(codes).toContain(code);
    expect(new Set(codes).size).toBe(codes.length);
  });

  it('gives Wiktionary languages with frequency ranks levels, and others none', () => {
    expect(levelsFor('es').map((l) => l.name)).toEqual(['A1', 'A2', 'B1', 'B2', 'C1', 'C2']);
    expect(levelsFor('ko')[0]?.name).toBe('TOPIK 1');
    expect(levelsFor('lo')).toEqual([]);
    expect(levelsFor('ja')[0]?.name).toBe('N5');
  });
});

describe('LANG-08: Thai without a pack', () => {
  it('is split by the browser’s word breaker, not letter by letter', async () => {
    vi.doMock('@mitaii/engine', () => ({ splitWordsIn: () => [[]], onEngineReset: () => {}, MANIFEST_FILE: 'dictionary.json', PACK_FILE: 'dictionary.pack' }));
    const { segmentUnspaced } = await import('../lib/languages.ts');
    const line = 'ผมไม่เข้าใจ ok';
    const tokens = segmentUnspaced('th', line)!;
    const words = tokens.filter((t) => t.isWord).map((t) => t.text);
    expect(words).toEqual(['ผม', 'ไม่', 'เข้าใจ', 'ok']);
    for (const t of tokens) expect(line.slice(t.start, t.end)).toBe(t.text);
  });
});
