// @vitest-environment jsdom
/** W58: the follow-up chat (AI-06), the line tools (AI-07, AI-08) and the batch panel (AI-14) in the overlay's DOM. */
import '../../test/setup-dom.ts';
import '../i18n/index.ts'; // the English texts (content scripts get them from the background)
import { describe, expect, it, vi } from 'vitest';
import type { Cue } from '@mitaii/engine/view';
import { BatchView } from './batch-view.ts';
import { ChatView } from './chat-view.ts';
import { AiLineTools, type LineToolsDeps } from './line-tools.ts';
import type { AiStatus, AskRequest, BatchJob, Estimate, SpendSummary } from './types.ts';

const tick = () => new Promise((r) => setTimeout(r, 0));
const spend = (level: SpendSummary['level'] = 'ok', totalUsd = 0.01, capUsd = 10): SpendSummary => ({ month: '2026-12', lastMonth: '2026-11', thisMonth: [], last: [], totalUsd, lastTotalUsd: 0, capUsd, level, unpriced: 0, ...(capUsd && { share: totalUsd / capUsd }) });

describe('the follow-up chat (AI-06)', () => {
  function setup() {
    const asked: AskRequest[] = [];
    const chat = new ChatView({
      ask: async (r) => (asked.push(r), { state: 'ok', answer: 'A', turns: [{ q: r.question, a: 'A', at: 1 }], spend: spend('near', 8.5) }),
      thread: async () => ({ turns: [] }),
    });
    const before = document.createElement('button');
    document.body.append(before, chat.el);
    chat.setContext({ lang: 'de', lines: [{ index: 0, text: 'Hallo.' }], line: 0, text: 'Hallo.' });
    return { chat, asked, before };
  }

  it('opens with the cursor in the question box, sends on Enter, and warns near the monthly limit', async () => {
    const { chat, asked, before } = setup();
    before.focus();
    chat.open();
    const input = chat.el.querySelector('input')!;
    expect(document.activeElement).toBe(input);
    input.value = 'Warum?';
    const page = vi.fn();
    document.addEventListener('keydown', page);
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, composed: true }));
    await tick();
    await tick();
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({ type: 'ai:ask', lang: 'de', line: 0, question: 'Warum?' });
    expect(page).not.toHaveBeenCalled(); // keys typed into the chat never reach the video page
    expect(chat.el.querySelector('.ai-chat-a')!.textContent).toContain('A');
    expect(chat.el.querySelector('.ai-chat-status')!.textContent).toMatch(/85\s?%/);
    expect(input.value).toBe('');
    document.removeEventListener('keydown', page);
  });

  it('closes on Esc and puts the focus back where it was', () => {
    const { chat, before } = setup();
    before.focus();
    chat.open();
    chat.el.querySelector('input')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(chat.isOpen).toBe(false);
    expect(document.activeElement).toBe(before);
  });

  it('shows the conversation kept for the line, and hides without a line', async () => {
    const chat = new ChatView({ ask: vi.fn(), thread: async () => ({ turns: [{ q: 'Q1', a: 'A1', at: 1 }] }) });
    document.body.append(chat.el);
    chat.setContext({ lang: 'de', lines: [], line: 3, text: 'Line' });
    await tick();
    expect(chat.el.querySelector('.ai-chat-q')!.textContent).toContain('Q1');
    expect(chat.el.querySelector('.ai-chat-toggle')!.textContent).toContain('1');
    chat.setContext(undefined);
    expect(chat.el.hidden).toBe(true);
  });
});

describe('machine and literal translations under the line (AI-07, AI-08)', () => {
  const cues = ['Hallo.', 'Wie geht’s?', 'Gut.'].map((text, i) => ({ text, startMs: i * 1000, endMs: i * 1000 + 900 }) as Cue);
  const status = (lines: AiStatus['lines']): AiStatus => ({ enabled: true, provider: 'anthropic', precompute: true, usage: { day: '', requests: 0, inputTokens: 0, outputTokens: 0 }, queued: 0, cache: { choices: 0, explanations: 0, glosses: 0 }, learnerLang: 'en', lines });

  function setup(lines: AiStatus['lines'], deps: Partial<LineToolsDeps> = {}, track = false) {
    const translation = document.createElement('div');
    let shown = -1;
    const tools = new AiLineTools(
      { lang: 'de', translation, title: () => 'Folge 1', officialAt: (i) => (track ? `Official ${i}` : undefined), hasTrack: () => track, isShown: (i) => i === shown },
      {
        status: async () => status(lines),
        translateLines: async (r) => ({ state: 'ok', lines: r.targets.map((line) => ({ line, text: `AI ${line}` })) }),
        literal: async (r) => ({ state: 'ok', lines: r.targets.map((t) => ({ line: t.line, literal: `lit ${t.line}`, departs: t.line === 0, ...(t.line === 0 && { note: 'differs' }) })) }),
        browser: new (class {
          exists = false;
          async state() {
            return 'none' as const;
          }
        })() as never,
        ...deps,
      },
    );
    document.body.append(translation, tools.el);
    return { tools, translation, show: async (i: number) => ((shown = i), await tools.lineShown(i, cues), await tick(), await tick()) };
  }

  it('translates a line by the AI service when there is no track, labelled as machine-made', async () => {
    const translateLines = vi.fn<LineToolsDeps['translateLines']>(async (r) => ({ state: 'ok', lines: r.targets.map((line) => ({ line, text: `AI ${line}` })) }));
    const { translation, show } = setup({ machine: true, machineAi: true, literal: 'off' }, { translateLines });
    await show(0);
    expect(translation.textContent).toBe('AI 0');
    expect(translation.dataset.machine).toBe('ai');
    expect(translation.dataset.machineLabel).toBe('AI translation');
    expect(translation.lang).toBe('en');
    // Translated a few lines ahead in one request, with the title.
    expect(translateLines).toHaveBeenCalledTimes(1);
    expect(translateLines.mock.calls[0]![0]).toMatchObject({ targets: [0, 1, 2], title: 'Folge 1', urgent: true });
    await show(1);
    expect(translation.textContent).toBe('AI 1');
    expect(translateLines).toHaveBeenCalledTimes(1);
  });

  it('prefers the browser’s translator, and offers its download first when needed', async () => {
    let state: 'downloadable' | 'available' = 'downloadable';
    const browser = {
      exists: true,
      state: async () => state,
      translator: vi.fn(async () => ((state = 'available'), { translate: async (s: string) => `B ${s}` })),
      translate: async (_f: string, _t: string, s: string) => (state === 'available' ? `B ${s}` : undefined),
    };
    const translateLines = vi.fn();
    const { tools, translation, show } = setup({ machine: true, machineAi: true, literal: 'off' }, { browser: browser as never, translateLines });
    await show(0);
    const offer = tools.el.querySelector<HTMLButtonElement>('.ai-mt-offer')!;
    expect(offer.hidden).toBe(false);
    expect(translateLines).not.toHaveBeenCalled(); // waits for the learner's click, rather than sending lines out
    offer.click();
    await tick();
    await tick();
    await tick();
    expect(browser.translator).toHaveBeenCalled();
    expect(translation.textContent).toBe('B Hallo.');
    expect(translation.dataset.machine).toBe('browser');
  });

  it('marks a line whose official translation departs, and opens the literal translation from the marker', async () => {
    const { tools, show } = setup({ machine: false, machineAi: true, literal: 'flags' }, {}, true);
    await show(0);
    const marker = tools.el.querySelector<HTMLButtonElement>('.ai-depart')!;
    expect(marker.hidden).toBe(false);
    expect(marker.getAttribute('aria-label')).toBe('The translation strays from what was said');
    marker.click();
    const pop = tools.el.querySelector<HTMLElement>('.ai-literal-pop')!;
    expect(pop.hidden).toBe(false);
    expect(pop.textContent).toContain('lit 0');
    expect(pop.textContent).toContain('differs');
    pop.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(pop.hidden).toBe(true);
    await show(1);
    expect(marker.hidden).toBe(true);
  });

  it('asks nothing in “mark” mode without a translation track to compare with', async () => {
    const literal = vi.fn();
    const { show } = setup({ machine: false, machineAi: true, literal: 'flags' }, { literal }, false);
    await show(0);
    expect(literal).not.toHaveBeenCalled();
  });
});

describe('preparing the whole video (AI-14)', () => {
  const estimate = (over: Partial<Estimate> = {}): Estimate => ({ provider: 'anthropic', model: 'claude-haiku-5-5', requests: 7, inputTokens: 9000, outputTokens: 2000, lines: 50, cachedLines: 3, words: 50, costUsd: 0.0019, priceSource: 'list', price: { input: 0.1, output: 0.5 }, spend: spend(), ...over });
  const job: BatchJob = { type: 'ai:senses', lang: 'de', lines: [], targets: [{ line: 0, words: [] }], batch: true };

  it('shows the cost before running, then progress, and can be stopped', async () => {
    let release!: () => void;
    const run = vi.fn(() => new Promise<{ state: 'ok'; lines: [] }>((r) => (release = () => r({ state: 'ok', lines: [] }))));
    const view = new BatchView({ jobs: async () => [job, job, job], estimate: async () => ({ state: 'ok', estimate: estimate() }), run });
    document.body.append(view.el);
    await view.open();
    const text = view.el.textContent!;
    expect(text).toContain('50 lines to prepare');
    expect(text).toContain('3 lines are ready already');
    expect(text).toContain('About 7 requests and 11,000 tokens with claude-haiku-5-5');
    expect(text).toContain('$0.0019');
    expect(run).not.toHaveBeenCalled();
    const start = [...view.el.querySelectorAll('button')].find((b) => b.textContent === 'Start')!;
    start.click();
    await tick();
    expect(view.el.querySelector('progress')).not.toBeNull();
    expect(view.el.textContent).toContain('Preparing: 0 of 3 lines');
    [...view.el.querySelectorAll('button')].find((b) => b.textContent === 'Stop')!.click();
    release();
    await tick();
    await tick();
    expect(run).toHaveBeenCalledTimes(1);
    expect(view.el.textContent).toContain('Stopped. What was prepared is kept.');
  });

  it('warns when the run would pass the monthly limit, and cannot start once it is reached', async () => {
    const view = new BatchView({ jobs: async () => [job], estimate: async () => ({ state: 'ok', estimate: estimate({ costUsd: 3, spend: spend('near', 8) }) }), run: vi.fn() });
    await view.open();
    expect(view.el.textContent).toContain('This would go past this month’s limit');
    const over = new BatchView({ jobs: async () => [job], estimate: async () => ({ state: 'ok', estimate: estimate({ spend: spend('over', 10) }) }), run: vi.fn() });
    await over.open();
    expect([...over.el.querySelectorAll('button')].find((b) => b.textContent === 'Start')!.disabled).toBe(true);
  });

  it('says when there is nothing left to do', async () => {
    const view = new BatchView({ jobs: async () => [job], estimate: async () => ({ state: 'ok', estimate: estimate({ requests: 0, lines: 0, cachedLines: 50 }) }), run: vi.fn() });
    await view.open();
    expect(view.el.textContent).toContain('Everything here is prepared already.');
  });
});
