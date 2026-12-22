// @vitest-environment jsdom
// W73: card layouts (SRS-26), writing cards (SRS-34) and reviewing by ear (SRS-20).
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Card, CardView, Scene } from '../lib/cards.ts';

const sent: { type: string; [k: string]: unknown }[] = [];
const plays: { text: string; end: () => void }[] = [];
let view: (id: string) => CardView;

vi.mock('wxt/browser', () => ({
  browser: { storage: { local: { get: async () => ({}), set: async () => {} }, onChanged: { addListener() {}, removeListener() {} } }, runtime: { getURL: (p: string) => p, sendMessage: async () => undefined }, i18n: { getUILanguage: () => 'en' } },
}));
vi.mock('../lib/protocol.ts', async (original) => ({
  ...(await original<object>()),
  send: async (m: { type: string; id?: string }) => {
    sent.push(m);
    return m.type === 'cardView' ? view(m.id!) : {};
  },
}));
vi.mock('../lib/modules/types.ts', () => ({
  callModule: async (m: { type: string }) => {
    sent.push(m);
    return m.type === 'reviews:answer' ? { logId: sent.length, card: {} } : null;
  },
}));
vi.mock('../lib/capture/store.ts', () => ({ audioFor: async (c: Card) => (c.id === 'silent' ? {} : { [c.scenes[0]!.id]: {} }), adjustSceneAudio: async () => undefined, sceneAudio: async () => undefined }));
vi.mock('../lib/review/hands-free-audio.ts', () => {
  const playing = (text: string) => {
    let end = () => {};
    const done = new Promise<void>((r) => (end = r));
    plays.push({ text, end });
    return { done, stop: end };
  };
  return { playLine: (_l: string, _c: unknown, text: string) => playing(text), sayMeaning: (text: string) => playing(`says ${text}`), wait: () => playing('wait'), meaningVoice: async () => ({ lang: 'en' }) };
});

const { Answer } = await import('../entrypoints/review/CardAnswer.tsx');
const { HandsFree } = await import('../entrypoints/review/HandsFree.tsx');
const { LayoutDialog } = await import('../entrypoints/review/Layouts.tsx');
const { CARD_LAYOUTS } = await import('../lib/review/layouts.ts');
const { normalize } = await import('../lib/review/settings.ts');
const { chooseQuestion } = await import('../lib/review/kinds.ts');
const { marksOf, writingCardId, writingRating, writingScenes } = await import('../lib/review/writing.ts');
const { advance, KEYS, nextCard, spokenMeaning, START } = await import('../lib/review/hands-free.ts');
const { shapeOf } = await import('../lib/lang-details/stroke-shape.ts');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const scene = (id: string, sentence: string, word: string, extra: Partial<Scene> = {}): Scene => ({ id, sentence, marks: marksOf(sentence, word), source: { site: 'youtube', id: 'v', title: 'Film', url: 'https://www.youtube.com/watch?v=v', startMs: 1000, endMs: 2000 }, hasFrame: true, hasAudio: true, at: 1, ...extra });
const card = (id: string, extra: Partial<Card> = {}): Card => ({ id, lang: 'de', kind: 'word', itemKey: `${id}|noun`, headword: 'Hund', gloss: 'dog (animal); hound', notes: 'my note', scenes: [scene(`${id}#1`, 'Der Hund schläft.', 'Hund', { translation: 'The dog sleeps.' })], created: 0, status: 'review', due: 0, ...extra });
const viewOf = (c: Card): CardView => ({ card: c, outcomes: [], frames: { [c.scenes[0]!.id]: 'data:image/png;base64,x' } });

let root: Root;
let el: HTMLElement;
beforeEach(() => {
  sent.length = plays.length = 0;
  view = (id) => viewOf(card(id));
  el = document.body.appendChild(document.createElement('div'));
  root = createRoot(el);
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
});

describe('card layouts', () => {
  const show = (layout: (typeof CARD_LAYOUTS)[number]) => {
    const v = viewOf(card('a'));
    act(() => root.render(<Answer view={v} scene={v.card.scenes[0]!} stage="recall" onPickSense={() => {}} onPlay={() => {}} layout={layout} />));
    return el.querySelector('.answer')!;
  };
  it.each(CARD_LAYOUTS)('%s shows the word, its meaning, the translation and the notes', (layout) => {
    const text = show(layout).textContent;
    for (const part of ['Hund', 'dog (animal); hound', 'The dog sleeps.', 'my note']) expect(text).toContain(part);
  });
  it('puts the picture on top, beside, at the end or away', () => {
    expect(show('picture').querySelector(':scope > .answer-picture img')).toBeTruthy();
    expect(show('beside').querySelector(':scope > .answer-picture img')).toBeTruthy();
    expect(show('meaning').querySelector('.scene img')).toBeTruthy();
    expect(show('meaning').querySelector('.answer-picture')).toBeNull();
    const short = show('short');
    const hidden = short.querySelector('.answer-more')!;
    expect(hidden.querySelector('button')!.getAttribute('aria-expanded')).toBe('false');
    expect(short.querySelector('.answer-text > .scene')).toBeNull();
  });
  it('an unknown layout in the settings is the usual one', () => {
    expect(normalize({ layout: 'mine' as never }).layout).toBe('meaning');
    expect(normalize({ layout: 'beside' }).layout).toBe('beside');
  });
  it('the dialog previews the choice, out of reach of keyboard and screen reader', () => {
    act(() => root.render(<LayoutDialog open onOpenChange={() => {}} value="picture" onChange={() => {}} lang="ja" />));
    expect(document.querySelectorAll('[role="radio"]')).toHaveLength(4);
    const preview = document.querySelector('.layout-preview')!;
    expect(preview.hasAttribute('inert')).toBe(true);
    expect(preview.querySelector('.answer')!.getAttribute('data-layout')).toBe('picture');
    expect(preview.textContent).toContain('犬');
  });
});

describe('writing a character', () => {
  it('suggests an answer from how it went, never Easy', () => {
    const rate = (strokes: number, misses: number, shown: number) => writingRating({ strokes, misses, shown });
    expect([rate(8, 0, 0), rate(8, 1, 0), rate(12, 2, 0)]).toEqual(['good', 'good', 'good']);
    expect([rate(4, 1, 0), rate(8, 3, 0), rate(8, 0, 2), rate(1, 1, 0)]).toEqual(['hard', 'hard', 'hard', 'hard']);
    expect([rate(8, 5, 0), rate(8, 0, 3), rate(1, 0, 1), rate(2, 0, 2)]).toEqual(['again', 'again', 'again', 'again']);
  });
  it('is one card a character, with the learner’s own lines, newest first', () => {
    expect(writingCardId('ja', '学')).toBe('c:ja:学');
    const own = (id: string, headword: string, sentence: string, at: number) => ({ kind: 'word' as const, headword, scenes: [scene(id, sentence, headword, { at })] });
    const scenes = writingScenes([own('1', '学生', '学生です。', 1), own('2', '大学', '大学の学生。', 2), own('3', '猫', '学ぶ猫。', 3), own('4', '学生', '学生です。', 0)], '学');
    expect(scenes.map((s) => [s.sentence, s.marks])).toEqual([['大学の学生。', [[1, 2], [3, 4]]], ['学生です。', [[0, 1]]]]);
  });
  it('is always asked by writing, however well it is known', () => {
    const c = { ...card('w'), kind: 'writing' as const, headword: '学', lang: 'ja', itemKey: undefined };
    for (const stability of [0, 10, 60]) expect(chooseQuestion({ ...c, memory: { stability, reps: 3 } as never }).kind).toBe('writing');
  });
  it('shows neither the character nor its outline before it is written', async () => {
    const { WritingPractice } = await import('../entrypoints/character/WritingPractice.tsx');
    const data = { strokes: ['M10,50 L90,50'], viewBox: '0 0 100 100', parts: [], source: 'KanjiVG', license: 'CC BY-SA 3.0' } as never;
    expect(shapeOf(['M10,50 L90,50'], '0 0 100 100')).toHaveLength(1);
    const done = vi.fn();
    act(() => root.render(<WritingPractice char="一" lang="ja" data={data} fromMemory onDone={done} />));
    expect(el.innerHTML).not.toContain('一');
    expect(el.querySelector('.guide')).toBeNull();
    act(() => [...el.querySelectorAll('button')].find((b) => b.textContent === 'Show this stroke')!.click());
    expect(done).toHaveBeenCalledWith({ strokes: 1, misses: 0, shown: 1 });
  });
});

describe('reviewing by ear', () => {
  const flush = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));
  const step = () => el.querySelector<HTMLElement>('.hands-free')!.dataset;
  const end = async () => {
    plays.at(-1)!.end();
    await flush();
  };
  const press = async (key: string) => {
    act(() => void document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })));
    await flush();
  };

  it('goes from hearing to thinking to the answer to the next card', () => {
    let s = START;
    expect([1, 2, 3, 4].map(() => ((s = advance(s)), `${s.at} ${s.step}`))).toEqual(['0 think', '0 answer', '0 decide', '1 listen']);
    expect(nextCard({ at: 2, step: 'answer', paused: true })).toEqual({ at: 3, step: 'listen', paused: false });
    expect(spokenMeaning('dog (animal); hound; to dog; x')).toBe('dog; hound');
    expect(KEYS.ArrowRight).toBe('knew');
  });

  it('plays, waits, shows and says the meaning; without an answer nothing is sent and the card stays due', async () => {
    act(() => root.render(<HandsFree lang="de" ids={['a', 'silent']} kinds={{ voice: false }} onClose={() => {}} />));
    await flush();
    expect(el.textContent).toContain('Card 1 of 1');
    expect(plays.map((p) => p.text)).toEqual(['Der Hund schläft.']);
    expect(el.querySelector('.hands-free-card')!.textContent).toBe('');
    await end();
    expect(step().step).toBe('think');
    await end();
    expect(step().step).toBe('answer');
    expect(el.querySelector('.hands-free-card')!.textContent).toContain('dog (animal); hound');
    await end();
    expect(plays.map((p) => p.text)).toEqual(['Der Hund schläft.', 'wait', 'Der Hund schläft.', 'says dog; hound']);
    await end();
    await end();
    expect(step().step).toBe('over');
    expect(el.textContent).toContain('1 card without an answer stays due.');
    expect(sent.filter((m) => m.type === 'reviews:answer')).toEqual([]);
  });

  it('answers with the arrows at any time, takes the last one back, pauses and stops', async () => {
    const close = vi.fn();
    act(() => root.render(<HandsFree lang="de" ids={['a', 'b']} kinds={{ voice: false }} onClose={close} />));
    await flush();
    await press('ArrowRight');
    expect(sent.filter((m) => m.type === 'reviews:answer').map((m) => [m.id, m.rating])).toEqual([['a', 'good']]);
    expect(step().at).toBe('1');
    await press('ArrowLeft');
    expect(sent.filter((m) => m.type === 'reviews:answer').at(-1)).toMatchObject({ id: 'b', rating: 'again' });
    expect(step().step).toBe('over');
    await press('z');
    expect(sent.some((m) => m.type === 'undoAnswer')).toBe(true);
    expect([step().at, step().step]).toEqual(['1', 'listen']);
    const before = plays.length;
    await press(' ');
    expect(step().paused).toBe('true');
    expect(plays).toHaveLength(before);
    await press(' ');
    expect(plays).toHaveLength(before + 1);
    await press('Escape');
    expect(close).toHaveBeenCalled();
  });
});
