// @vitest-environment jsdom
import type { Entry, Token } from '@mitaii/engine/view';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DictionaryHit } from '../../lib/dictionaries/types.ts';
import { messages, resetBrowser, storage } from './helpers.ts';

vi.mock('wxt/browser', async () => ({ browser: (await import('./helpers.ts')).browserMock }));
vi.mock('../../lib/protocol.ts', async () => ({
  send: (request: { type: string }) => (async () => (await import('./helpers.ts')).messages.route(request))(),
}));

const { WordPopup, lookupKeys } = await import('../../lib/word-popup.ts');
const { activeSense, nounGrammar, rankText } = await import('../../lib/dictionaries/render.ts');

const hund: Entry = {
  id: 1,
  headword: 'Hund',
  reading: '/hʊnt/',
  pos: ['noun'],
  senses: [{ glosses: ['dog, hound'] }, { glosses: ['scoundrel'], tags: ['figurative'] }],
  keys: [],
  freq: 900,
  info: { gender: 'm', plural: 'Hunde', genitive: 'Hundes' },
};
const hundToken: Token = { text: 'Hund', start: 0, end: 4, isWord: true, lemma: 'Hund', pos: 'noun', entryIds: [1], gloss: 'scoundrel', itemKey: 'Hund|noun' };

const hashi: Entry = { id: 7, headword: '橋', reading: 'はし', pos: ['noun'], senses: [{ glosses: ['bridge'] }], keys: [], freq: 4000 };
const hashiToken: Token = { text: '橋', start: 0, end: 1, isWord: true, lemma: '橋', reading: 'ハシ', pos: 'noun', entryIds: [7], gloss: 'bridge', itemKey: '橋|はし' };
const hit: DictionaryHit = {
  id: 'y1',
  title: 'Test JMdict',
  terms: [{ term: '橋', reading: 'はし', tags: ['P'], senses: [{ tags: ['n'], glosses: ['bridge', 'pontoon'] }] }],
  freqs: [{ term: '橋', reading: 'はし', freq: { value: 1500, display: '1500㋕' } }],
  pitches: [{ term: '橋', reading: 'はし', pitches: [{ position: 2 }] }],
  ipa: [],
  kanji: [{ dict: 'y1', i: 0, char: '橋', onyomi: ['キョウ'], kunyomi: ['はし'], tags: [], meanings: ['bridge'], stats: {} }],
  kanjiFreqs: [],
};

const asked: { type: string; [k: string]: unknown }[] = [];
let recording: unknown = null;
let savedNote: { lang: string; key: string; text: string; tags: string[]; word?: string } | null = null;

function routeFor(entries: Entry[], hits: DictionaryHit[] = []) {
  messages.route = async (m) => {
    asked.push(m);
    if (m.type === 'entries') return entries.filter((e) => (m.ids as number[]).includes(e.id));
    if (m.type === 'dict:lookup') return hits;
    if (m.type === 'dict:chars') return { 橋: [hashi] };
    if (m.type === 'dict:audio') return recording;
    if (m.type === 'notes:get') return savedNote;
    if (m.type === 'notes:set') {
      const note = m.note as { lang: string; key: string; text: string; tags: string[]; word?: string };
      return (savedNote = note.text ? { ...note } : null);
    }
    throw new Error(`unexpected ${m.type}`);
  };
}

function popupFor(lang: string) {
  const bounds = document.createElement('div');
  document.body.append(bounds);
  const popup = new WordPopup(lang, bounds);
  bounds.append(popup.el);
  const anchor = document.createElement('span');
  bounds.append(anchor);
  return { popup, anchor, el: popup.el };
}

const text = (el: Element) => el.textContent ?? '';

beforeEach(() => {
  resetBrowser();
  asked.length = 0;
  recording = null;
  savedNote = null;
});

describe('quick popup', () => {
  it('shows the article, plural and frequency band of a German noun in the headline', async () => {
    routeFor([hund]);
    const { popup, anchor, el } = popupFor('de');
    popup.show({ token: hundToken, pinned: false, state: 'new' }, anchor);
    await vi.waitFor(() => expect(el.querySelector('.article')?.textContent).toBe('der'));
    expect(el.querySelector('.article')!.className).toContain(' m');
    expect(text(el.querySelector('.head')!)).toContain('plural die Hunde');
    expect(el.querySelector('.band')?.textContent).toBe('Very common');
    expect(text(el.querySelector('.gloss')!)).toBe('scoundrel');
    // The quick look asks only for the best entry and nothing else.
    expect(asked.map((m) => m.type)).toEqual(['entries']);
    expect(el.classList.contains('pinned')).toBe(false);
  });
});

describe('full panel', () => {
  it('marks the sense the line uses and shows noun grammar and the exact rank', async () => {
    routeFor([hund]);
    const { popup, anchor, el } = popupFor('de');
    popup.show({ token: hundToken, pinned: true, state: 'learning' }, anchor);
    await vi.waitFor(() => expect(el.querySelector('.entry')).toBeTruthy());
    const senses = [...el.querySelectorAll('.entry li')];
    expect(senses.map((li) => li.className)).toEqual(['', 'active']);
    expect(text(el.querySelector('.grammar')!)).toBe('plural die Hundegenitive des Hundes');
    expect(text(el.querySelector('.rank')!)).toBe('the 900th most frequent word');
    expect(el.querySelector('.play')?.getAttribute('aria-label')).toBe('Play the word');
    await vi.waitFor(() => expect(asked.some((m) => m.type === 'dict:lookup')).toBe(true));
    expect(asked.find((m) => m.type === 'dict:lookup')).toMatchObject({ lang: 'de', keys: ['Hund'] });
  });

  it('shows the learner’s note with its tags', async () => {
    savedNote = { lang: 'de', key: 'Hund|noun', text: 'like hound', tags: ['animals'] };
    routeFor([hund]);
    const { popup, anchor, el } = popupFor('de');
    popup.show({ token: hundToken, pinned: true, state: 'new' }, anchor);
    await vi.waitFor(() => expect(el.querySelector('.note-text')?.textContent).toBe('like hound'));
    expect(el.querySelector('.note-tags')!.textContent).toBe('#animals');
    expect(asked.find((m) => m.type === 'notes:get')).toMatchObject({ lang: 'de', key: 'Hund|noun' });
  });

  it('adds a note in the panel; typing is not taken as shortcuts', async () => {
    routeFor([hund]);
    const { popup, anchor, el } = popupFor('de');
    popup.show({ token: hundToken, pinned: true, state: 'new' }, anchor);
    const add = await vi.waitFor(() => {
      const b = [...el.querySelectorAll<HTMLButtonElement>('.note .text-button')].find((x) => x.textContent === 'Add a note');
      expect(b).toBeTruthy();
      return b!;
    });
    add.click();
    const input = el.querySelector<HTMLTextAreaElement>('.note-input')!;
    expect(input.getAttribute('aria-label')).toBe('Your note on this word');
    const seen: string[] = [];
    document.addEventListener('keydown', (e) => seen.push(e.key));
    input.value = 'sounds like hound';
    // A redraw while writing (dictionary results arriving) keeps the box and what was typed.
    popup.show({ token: hundToken, pinned: true, state: 'known' }, anchor);
    expect(el.querySelector('.note-input')).toBe(input);
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', bubbles: true, composed: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, composed: true }));
    expect(seen).toEqual([]);
    await vi.waitFor(() => expect(el.querySelector('.note-text')?.textContent).toBe('sounds like hound'));
    expect(savedNote).toEqual({ lang: 'de', key: 'Hund|noun', word: 'Hund', text: 'sounds like hound', tags: [] });
    expect([...el.querySelectorAll('.note .text-button')].map(text)).toEqual(['Edit note']);
  });

  it('stacks imported dictionaries in the learner’s order, with pitch, frequency and characters', async () => {
    storage.set('dictionaries', { order: ['y1', 'pack'] });
    routeFor([hashi], [hit]);
    const { popup, anchor, el } = popupFor('ja');
    popup.show({ token: hashiToken, pinned: true, state: 'new' }, anchor);
    await vi.waitFor(() => expect(el.querySelectorAll('section.dict')).toHaveLength(3));
    const titles = [...el.querySelectorAll('.section-head')].map(text);
    expect(titles).toEqual(['▾Test JMdict', '▾Built-in dictionary', '▾Characters']);
    // Pitch from the imported dictionary replaces the plain reading in the headline: は (high) し, drop after 2.
    const pitch = el.querySelector('.panel-head .pitch')!;
    expect([...pitch.querySelectorAll('.mora')].map((m) => m.className)).toEqual(['mora lo', 'mora hi drop']);
    expect(text(el.querySelector('section.dict .meta-line.freq')!)).toContain('はし 1500㋕');
    expect(text(el.querySelector('.char')!)).toContain('キョウ');
    expect(text(el.querySelector('.char')!)).toContain('bridge');
    // Katakana reading from the tokeniser became a hiragana key for Yomitan dictionaries.
    expect(asked.find((m) => m.type === 'dict:lookup')).toMatchObject({ lang: 'ja', keys: ['橋', 'ハシ', 'はし'], chars: ['橋'] });
  });

  it('folds a dictionary away on click and remembers it', async () => {
    routeFor([hashi], [hit]);
    const { popup, anchor, el } = popupFor('ja');
    popup.show({ token: hashiToken, pinned: true, state: 'new' }, anchor);
    await vi.waitFor(() => expect(el.querySelectorAll('section.dict').length).toBeGreaterThan(1));
    const head = [...el.querySelectorAll<HTMLButtonElement>('.section-head')].find((b) => text(b).includes('Test JMdict'))!;
    expect(head.getAttribute('aria-expanded')).toBe('true');
    head.click();
    const folded = [...el.querySelectorAll<HTMLButtonElement>('.section-head')].find((b) => text(b).includes('Test JMdict'))!;
    expect(folded.getAttribute('aria-expanded')).toBe('false');
    expect(folded.parentElement!.querySelector('.section-body')).toBeNull();
    await vi.waitFor(() => expect((storage.get('dictionaries') as { collapsed: string[] }).collapsed).toEqual(['y1']));
  });

  it('leaves out dictionaries the learner turned off', async () => {
    storage.set('dictionaries', { disabled: ['y1'] });
    routeFor([hashi], [hit]);
    const { popup, anchor, el } = popupFor('ja');
    popup.show({ token: hashiToken, pinned: true, state: 'new' }, anchor);
    await vi.waitFor(() => expect(el.querySelector('.char')).toBeTruthy());
    expect([...el.querySelectorAll('.section-head')].map(text)).toEqual(['▾Built-in dictionary', '▾Characters']);
  });

  it('labels monolingual meanings', async () => {
    routeFor([{ ...hund, glossLang: 'de', senses: [{ glosses: ['Haustier'] }] }]);
    const { popup, anchor, el } = popupFor('de');
    popup.show({ token: hundToken, pinned: true, state: 'new' }, anchor);
    await vi.waitFor(() => expect(el.querySelector('.mono')?.textContent).toBe('Meanings in German'));
  });
});

describe('word audio', () => {
  const played: string[] = [];
  let refuse = false;
  const stubAudio = () =>
    vi.stubGlobal('Audio', class {
      constructor(public src: string) {}
      play() {
        if (refuse) return Promise.reject(new DOMException('blocked', 'NotSupportedError'));
        played.push(this.src);
        return Promise.resolve();
      }
      pause() {}
    });
  const spoken: { text: string; lang: string }[] = [];
  const stubVoice = () => {
    vi.stubGlobal('SpeechSynthesisUtterance', class {
      lang = '';
      voice: unknown;
      rate = 1;
      constructor(public text: string) {}
    });
    vi.stubGlobal('speechSynthesis', {
      getVoices: () => [
        { name: 'English', lang: 'en-US', localService: true, default: true },
        { name: 'Anna', lang: 'de-DE', localService: true, default: false },
      ],
      cancel() {},
      speak: (u: { text: string; lang: string }) => spoken.push({ text: u.text, lang: u.lang }),
    });
  };
  const ll = { source: 'lingualibre', kind: 'word', url: 'https://upload.wikimedia.org/x.wav', file: 'LL-Q188 (deu)-Natschoba-der Hund.wav', page: 'https://commons.wikimedia.org/wiki/File:x.wav', author: 'Natschoba', license: 'CC BY-SA 4.0' };
  /** Answers `audio:find` with `clips` (status `ok` when recordings are on). */
  function routeAudio(entries: Entry[], clips: unknown[], extra: (m: { type: string; [k: string]: unknown }) => unknown = () => undefined) {
    routeFor(entries);
    const base = messages.route;
    messages.route = async (m) => {
      if (m.type === 'audio:find') {
        asked.push(m);
        const on = (storage.get('wordAudio') as { online?: boolean } | undefined)?.online;
        return { status: on ? 'ok' : 'off', clips: on ? clips : [] };
      }
      if (m.type === 'audio:enable') {
        asked.push(m);
        storage.set('wordAudio', { ...(storage.get('wordAudio') as object), online: true });
        return storage.get('wordAudio');
      }
      const answer = extra(m);
      if (answer !== undefined) return answer;
      // No built-in voice downloaded (lib/tts/handler.ts answers null).
      if (m.type === 'tts:speak' || m.type === 'tts:warm') return m.type === 'tts:warm' ? false : null;
      return base(m);
    };
  }
  const pinned = async (token: Token = hundToken) => {
    const { popup, anchor, el } = popupFor('de');
    popup.show({ token, pinned: true, state: 'new' }, anchor);
    // The entry (and the recordings the pack lists for it) loaded.
    await vi.waitFor(() => expect(el.querySelector('.entry')).toBeTruthy());
    return el;
  };
  const settled = (el: HTMLElement) => vi.waitFor(() => expect(el.querySelector('.audio-label:not(.loading)')).toBeTruthy());

  beforeEach(() => {
    played.length = 0;
    spoken.length = 0;
    refuse = false;
    stubAudio();
    stubVoice();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('plays the best recording and credits it with speaker, licence and source', async () => {
    storage.set('wordAudio', { online: true });
    routeAudio([hund], [ll]);
    const el = await pinned();
    el.querySelector<HTMLButtonElement>('.play')!.click();
    await settled(el);
    expect(played).toEqual(['https://upload.wikimedia.org/x.wav']);
    expect(el.querySelector('.audio-label')!.className).toContain('recording');
    expect(text(el.querySelector('.audio-label')!)).toBe('Recording by Natschoba · CC BY-SA 4.0 · Lingua Libre');
    expect(el.querySelector('.audio-label a')!.getAttribute('href')).toBe('https://commons.wikimedia.org/wiki/File:x.wav');
    expect(asked.find((m) => m.type === 'audio:find')).toMatchObject({ lang: 'de', term: 'Hund', files: [] });
  });

  it('plays a recording the pack lists at once, then shows its credit from the search', async () => {
    storage.set('wordAudio', { online: true });
    let answer!: (v: unknown) => void;
    const withAudio: Entry = { ...hund, info: { ...hund.info, audio: ['De-~.ogg', 'De-at-~.ogg'] } };
    routeAudio([withAudio], []);
    const base = messages.route;
    messages.route = (m) => (m.type === 'audio:find' ? new Promise((resolve) => (answer = resolve)) : base(m));
    const el = await pinned();
    el.querySelector<HTMLButtonElement>('.play')!.click();
    await vi.waitFor(() => expect(played).toHaveLength(1));
    expect(played[0]).toMatch(/^https:\/\/upload\.wikimedia\.org\/wikipedia\/commons\/[0-9a-f]\/[0-9a-f]{2}\/De-Hund\.ogg$/);
    await settled(el);
    expect(text(el.querySelector('.audio-label')!)).toBe('Recording · Wiktionary');
    answer({ status: 'ok', clips: [{ source: 'wiktionary', kind: 'word', url: played[0], file: 'De-Hund.ogg', page: 'https://commons.wikimedia.org/wiki/File:De-Hund.ogg', author: 'Jeuwre', license: 'CC BY-SA 4.0' }] });
    await vi.waitFor(() => expect(text(el.querySelector('.audio-label')!)).toBe('Recording by Jeuwre · CC BY-SA 4.0 · Wiktionary'));
  });

  it('when recordings are off: plays the computer voice, labelled, and offers to turn recordings on', async () => {
    const withAudio: Entry = { ...hund, info: { ...hund.info, audio: ['De-~.ogg'] } };
    routeAudio([withAudio], [ll]);
    const el = await pinned();
    el.querySelector<HTMLButtonElement>('.play')!.click();
    await settled(el);
    expect(spoken).toEqual([{ text: 'Hund', lang: 'de-DE' }]);
    expect(played).toEqual([]);
    expect(el.querySelector('.audio-label')!.className).toContain('voice');
    expect(text(el.querySelector('.audio-label')!)).toBe('Computer voice (Anna), not a recording');
    // It does not say no recording exists: it says one does, and offers them.
    expect(text(el.querySelector('.audio-offer')!)).toContain('This word has a recording on Wikimedia Commons. Recordings are off.');
    el.querySelector<HTMLButtonElement>('.audio-on')!.click();
    await vi.waitFor(() => expect(el.querySelector('.audio-label.recording')).toBeTruthy());
    expect(asked.some((m) => m.type === 'audio:enable')).toBe(true);
    expect(played).toHaveLength(1);
    expect(el.querySelector('.audio-offer')).toBeNull();
  });

  it('says so when turning recordings on fails, instead of doing nothing', async () => {
    const withAudio: Entry = { ...hund, info: { ...hund.info, audio: ['De-~.ogg'] } };
    routeAudio([withAudio], [ll]);
    const base = messages.route;
    messages.route = async (m) => {
      if (m.type === 'audio:enable') throw new Error('The current transaction exceeded its quota limitations');
      return base(m);
    };
    const el = await pinned();
    el.querySelector<HTMLButtonElement>('.play')!.click();
    await settled(el);
    el.querySelector<HTMLButtonElement>('.audio-on')!.click();
    await vi.waitFor(() => expect(text(el.querySelector('.audio-label')!)).toBe('Recordings could not be turned on. Try again, or turn them on in Settings → Dictionaries.'));
    expect(played).toEqual([]);
  });

  it('says plainly when there is no recording and no voice, without claiming none exist while off', async () => {
    vi.stubGlobal('speechSynthesis', { getVoices: () => [], cancel() {}, speak() {} });
    routeAudio([hund], []);
    const el = await pinned();
    el.querySelector<HTMLButtonElement>('.play')!.click();
    await settled(el);
    // It points to the built-in voice's download (W21).
    expect(text(el.querySelector('.audio-label')!)).toBe('No computer voice for this language on this device. You can download one in Settings → Dictionaries → Computer voices.');
    expect(text(el.querySelector('.audio-offer')!)).toContain('Recordings of native speakers are off.');
  });

  it('lists the other recordings and the voice in a menu; choosing one plays it', async () => {
    storage.set('wordAudio', { online: true });
    const second = { ...ll, url: 'https://upload.wikimedia.org/y.wav', file: 'LL-Q188 (deu)-Other-Hund.wav', author: 'Other', license: 'CC0' };
    const sentence = { source: 'tatoeba', kind: 'sentence', url: 'https://api.tatoeba.org/v1/audios/1/file', page: 'https://tatoeba.org/sentences/show/1', author: 'Speaker', license: 'CC BY 4.0', text: 'Der Hund bellt.' };
    routeAudio([hund], [ll, second, sentence]);
    const el = await pinned();
    el.querySelector<HTMLButtonElement>('.play-more')!.click();
    await vi.waitFor(() => expect(el.querySelectorAll('.audio-choice').length).toBe(4));
    const items = [...el.querySelectorAll('.audio-choice')].map((b) => text(b));
    expect(items).toEqual([
      '▶ Recording by Natschoba · CC BY-SA 4.0 · Lingua Libre',
      '▶ Recording by Other · CC0 · Lingua Libre',
      '▶ Example sentence: Der Hund bellt. — Recording by Speaker · CC BY 4.0 · Tatoeba',
      '▶ Computer voice · Computer voice, not a recording',
    ]);
    el.querySelectorAll<HTMLButtonElement>('.audio-choice')[1]!.click();
    await vi.waitFor(() => expect(played).toEqual(['https://upload.wikimedia.org/y.wav']));
    expect(text(el.querySelector('.audio-label')!)).toBe('Recording by Other · CC0 · Lingua Libre');
  });

  it('keeps the keyboard focus on ▾ while the menu opens, and returns it there after a choice', async () => {
    storage.set('wordAudio', { online: true });
    routeAudio([hund], [ll]);
    const el = await pinned();
    const more = el.querySelector<HTMLButtonElement>('.play-more')!;
    more.focus();
    more.click();
    await vi.waitFor(() => expect(el.querySelectorAll('.audio-choice').length).toBe(2));
    // The panel was drawn again, with a new ▾: the focus moved to it.
    expect(document.activeElement).toBe(el.querySelector('.play-more'));
    expect(el.querySelector('.play-more')!.getAttribute('aria-expanded')).toBe('true');
    const item = el.querySelector<HTMLButtonElement>('.audio-choice')!;
    item.focus();
    item.click();
    await vi.waitFor(() => expect(played).toEqual([ll.url]));
    await vi.waitFor(() => expect(el.querySelector('.audio-menu')).toBeNull());
    expect(document.activeElement).toBe(el.querySelector('.play-more'));
    // With the mouse, the redraw does not hold on to the focus (the page's keys stay the overlay's).
    const mouse = el.querySelector<HTMLButtonElement>('.play-more')!;
    mouse.blur();
    mouse.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    mouse.focus();
    mouse.click();
    await vi.waitFor(() => expect(el.querySelector('.audio-menu')).toBeTruthy());
    expect(document.activeElement).not.toBe(el.querySelector('.play-more'));
  });

  it('choosing the computer voice where there is none says only that, not that no recording exists', async () => {
    vi.stubGlobal('speechSynthesis', { getVoices: () => [], cancel() {}, speak() {} });
    storage.set('wordAudio', { online: true });
    routeAudio([hund], [ll]);
    const el = await pinned();
    el.querySelector<HTMLButtonElement>('.play')!.click();
    await vi.waitFor(() => expect(el.querySelector('.audio-label.recording')).toBeTruthy());
    el.querySelector<HTMLButtonElement>('.play-more')!.click();
    await vi.waitFor(() => expect(el.querySelector('.audio-choice.voice')).toBeTruthy());
    el.querySelector<HTMLButtonElement>('.audio-choice.voice')!.click();
    await vi.waitFor(() => expect(text(el.querySelector('.audio-label')!)).toBe('No computer voice for this language on this device. You can download one in Settings → Dictionaries → Computer voices.'));
  });

  it('plays the learner’s own source even while online recordings are off', async () => {
    storage.set('wordAudio', { custom: [{ id: 'c', name: 'Mine', url: 'https://a/{term}.mp3', type: 'audio' }] });
    routeAudio([hund], []);
    const base = messages.route;
    messages.route = async (m) => (m.type === 'audio:find' ? { status: 'off', clips: [{ source: 'custom', kind: 'word', url: 'https://a/Hund.mp3', name: 'Mine' }] } : base(m));
    const el = await pinned();
    el.querySelector<HTMLButtonElement>('.play')!.click();
    await settled(el);
    expect(played).toEqual(['https://a/Hund.mp3']);
    expect(text(el.querySelector('.audio-label')!)).toBe('Recording · Mine');
  });

  it('follows the learner’s order: the voice first when they put it first', async () => {
    storage.set('wordAudio', { online: true, order: ['voice', 'lingualibre', 'wiktionary', 'custom', 'tatoeba'] });
    routeAudio([hund], [ll]);
    const el = await pinned();
    el.querySelector<HTMLButtonElement>('.play')!.click();
    await settled(el);
    expect(spoken).toHaveLength(1);
    expect(played).toEqual([]);
  });

  it('tries the next recording when the page refuses one, and says so when all are refused', async () => {
    storage.set('wordAudio', { online: true, off: ['voice'] });
    refuse = true;
    routeAudio([hund], [ll]);
    const el = await pinned();
    el.querySelector<HTMLButtonElement>('.play')!.click();
    await settled(el);
    expect(text(el.querySelector('.audio-label')!)).toContain('does not let mitaii play sound');
  });

  it('puts a small play button in a quick popup that takes clicks, without pinning it', async () => {
    storage.set('wordAudio', { online: true });
    routeAudio([hund], [ll]);
    const bounds = document.createElement('div');
    document.body.append(bounds);
    const pin = vi.fn();
    const popup = new WordPopup('de', bounds, { interactive: true, onRequestPin: pin });
    bounds.append(popup.el);
    const anchor = document.createElement('span');
    bounds.append(anchor);
    popup.show({ token: hundToken, pinned: false, state: 'new' }, anchor);
    await vi.waitFor(() => expect(popup.el.querySelector('.play.small')).toBeTruthy());
    popup.el.querySelector<HTMLButtonElement>('.play.small')!.click();
    await vi.waitFor(() => expect(played).toEqual(['https://upload.wikimedia.org/x.wav']));
    expect(pin).not.toHaveBeenCalled();
    // The quick popup over a video does not take the pointer: no button there.
    const { popup: plain, anchor: a2, el } = popupFor('de');
    plain.show({ token: { ...hundToken }, pinned: false, state: 'new' }, a2);
    await vi.waitFor(() => expect(el.querySelector('.headword')).toBeTruthy());
    expect(el.querySelector('.play')).toBeNull();
  });
});

describe('placement', () => {
  it('sits above the word, or below it when there is no room above', () => {
    routeFor([hund]);
    const { popup, anchor, el } = popupFor('de');
    const rect = (top: number, bottom: number) => ({ top, bottom, left: 100, right: 140, width: 40, height: bottom - top, x: 100, y: top, toJSON() {} }) as DOMRect;
    (el.parentElement as HTMLElement).getBoundingClientRect = () => rect(0, 800);
    anchor.getBoundingClientRect = () => rect(600, 620);
    popup.show({ token: hundToken, pinned: false, state: 'new' }, anchor);
    expect(el.style.bottom).toBe('208px');
    expect(el.style.top).toBe('');
    anchor.getBoundingClientRect = () => rect(20, 40);
    popup.show({ token: { ...hundToken }, pinned: false, state: 'new' }, anchor);
    expect(el.style.top).toBe('48px');
    expect(el.style.bottom).toBe('');
  });
});

describe('panel helpers', () => {
  it('chooses the active sense from the token’s pick or its gloss', () => {
    expect(activeSense({ ...hundToken, gloss: 'dog, hound' }, hund)).toBe(0);
    expect(activeSense(hundToken, hund)).toBe(1);
    expect(activeSense({ ...hundToken, gloss: 'unrelated' }, hund)).toBe(0);
    expect(activeSense({ ...hundToken, sense: 1 } as Token, hund)).toBe(1);
  });

  it('says the exact rank in words', () => {
    expect(rankText(1)).toBe('the most frequent word');
    expect(rankText(412)).toBe('the 412th most frequent word');
    expect(rankText(1001)).toBe('the 1,001st most frequent word');
  });

  it('says noun grammar the way a learner learns it', () => {
    expect(nounGrammar(hund)).toEqual({ gender: 'm', article: 'der', plural: 'die Hunde', genitive: 'des Hundes' });
    expect(nounGrammar({ ...hund, info: { gender: 'f', genitive: 'Frau' } })).toMatchObject({ article: 'die', genitive: 'der Frau' });
    expect(nounGrammar({ ...hund, info: {} })).toBeUndefined();
  });

  it('asks dictionaries for written forms only, not pronunciations', () => {
    expect(lookupKeys({ ...hundToken, text: 'Hunde', reading: '/hʊnt/' }, [hund])).toEqual(['Hund', 'Hunde']);
    expect(lookupKeys({ text: '上班', start: 0, end: 2, isWord: true, lemma: '上班', reading: 'shang4 ban1' }, [])).toEqual(['上班']);
  });
});
