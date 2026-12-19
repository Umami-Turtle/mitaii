// @vitest-environment jsdom
/** ONB-09: coach marks: which tip shows when, one at a time, never again once done or dismissed. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const store = new Map<string, unknown>();
const listeners = new Set<(changes: Record<string, { newValue?: unknown }>, area: string) => void>();
vi.mock('wxt/browser', () => ({
  browser: {
    storage: {
      local: {
        get: async (key: string) => (store.has(key) ? { [key]: structuredClone(store.get(key)) } : {}),
        set: async (items: Record<string, unknown>) => {
          for (const [k, v] of Object.entries(items)) store.set(k, structuredClone(v));
          for (const l of listeners) l(Object.fromEntries(Object.entries(items).map(([k, v]) => [k, { newValue: structuredClone(v) }])), 'local');
        },
      },
      onChanged: { addListener: (l: never) => listeners.add(l), removeListener: (l: never) => listeners.delete(l) },
    },
  },
}));

const { CoachPlan, GAP_MS, HOVER_WAIT_MS, MAX_SHOWS } = await import('../lib/coach/plan.ts');
const { Coach, tipText, TIP_MS } = await import('../lib/coach/index.ts');
const { resetCoach, loadCoach, EMPTY_COACH } = await import('../lib/coach/state.ts');
const { SHORTCUT_INFO } = await import('../lib/shortcuts.ts');

const keyOf = (action: keyof typeof SHORTCUT_INFO) => SHORTCUT_INFO[action].key;
const settle = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  store.clear();
  listeners.clear();
});
afterEach(() => vi.useRealTimers());

describe('the plan', () => {
  it('shows the hover tip only after a while without a lookup, and the save tip right after the first lookup', () => {
    const plan = new CoachPlan({ ...EMPTY_COACH });
    expect(plan.note('line', 0).show).toBeUndefined();
    expect(plan.note('line', HOVER_WAIT_MS - 1).show).toBeUndefined();
    expect(plan.note('line', HOVER_WAIT_MS).show).toBe('hover');
    // One at a time: nothing else while it shows.
    const lookup = plan.note('lookup', HOVER_WAIT_MS + 100);
    expect(lookup.hide).toBe(true);
    expect(lookup.show).toBe('save');
    expect(plan.state.done).toContain('hover');
  });

  it('a learner who hovers at once never sees the hover tip', () => {
    const plan = new CoachPlan({ ...EMPTY_COACH });
    plan.note('line', 0);
    expect(plan.note('lookup', 500).show).toBe('save');
    expect(plan.state.done).toEqual(['hover']);
    expect(plan.note('mine', 1000)).toMatchObject({ hide: true });
    expect(plan.state.done).toEqual(['hover', 'save']);
    // The next tip waits for a quiet stretch and a new line.
    expect(plan.note('line', 1000 + GAP_MS - 1).show).toBeUndefined();
    expect(plan.note('line', 1000 + GAP_MS).show).toBe('lines');
    // Not on the first lines of a new session.
    const next = new CoachPlan(plan.state);
    expect(next.note('line', 0).show).toBeUndefined();
    expect(next.note('line', HOVER_WAIT_MS).show).toBe('lines');
  });

  it('skips tips whose keys the learner already uses, and those whose keys are switched off', () => {
    const plan = new CoachPlan({ ...EMPTY_COACH, done: ['hover', 'save'] }, (tip) => tip !== 'hide');
    plan.note('revealLine', 0);
    plan.note('playPause', 0);
    expect(plan.state.done).toEqual(['hover', 'save', 'hide', 'lines']);
    expect(plan.note('line', 0).show).toBeUndefined();
    expect(plan.note('line', GAP_MS).show).toBe('keys');
  });

  it('a tip ignored in two sessions is done; "No more tips" stops them all', () => {
    let state = { ...EMPTY_COACH };
    for (let session = 0; session < MAX_SHOWS; session++) {
      const plan = new CoachPlan(state);
      plan.note('line', 0);
      expect(plan.note('lookup', 10).show).toBe('save');
      plan.closed(20);
      state = plan.state;
    }
    expect(state.done).toContain('save');
    const plan = new CoachPlan(state);
    plan.stop();
    expect(plan.note('line', GAP_MS * 10).show).toBeUndefined();
    expect(plan.state.off).toBe(true);
  });
});

describe('tip texts', () => {
  it('name the keys as the learner has them set', () => {
    expect(tipText('save', keyOf)).toBe('Press E to save this word as a flashcard, with the line it came from.');
    expect(tipText('lines', keyOf)).toContain('Space');
    expect(tipText('keys', keyOf)).toContain('Shift + ?');
    expect(tipText('save', (a) => (a === 'mine' ? 'Shift+K' : undefined))).toContain('Shift + K');
  });
});

describe('the coach over the video', () => {
  it('shows the save tip after the first lookup, politely announced, outside the line; Got it ends it for good', async () => {
    const frame = document.createElement('div');
    const line = document.createElement('div');
    frame.append(line);
    const coach = new Coach();
    coach.mount(frame, keyOf);
    coach.note('line');
    coach.note('lookup');
    await settle();
    expect(coach.showing).toBe('save');
    const box = frame.querySelector<HTMLElement>('.coach')!;
    expect(box.hidden).toBe(false);
    expect(line.contains(box)).toBe(false);
    expect(box.querySelector('kbd')?.textContent).toBe('E');
    const live = frame.querySelector('[role="status"]')!;
    expect(live.getAttribute('aria-live')).toBe('polite');
    expect(live.textContent).toBe(`Tip: ${tipText('save', keyOf)}`);
    box.querySelector<HTMLButtonElement>('button')!.click();
    expect(coach.showing).toBeUndefined();
    await settle();
    expect((await loadCoach()).done).toEqual(['hover', 'save']);

    // A reload: a new page and a new lookup bring no save tip back.
    coach.unmount(frame);
    const again = new Coach();
    again.mount(frame, keyOf);
    again.note('line');
    again.note('lookup');
    await settle();
    expect(again.showing).toBeUndefined();

    // "Show tips again" in settings brings them back, even on the open page.
    await resetCoach();
    again.note('lookup');
    expect(again.showing).toBe('save');
    again.unmount();
  });

  it('a tip goes away by itself and never pauses anything', async () => {
    vi.useFakeTimers();
    const frame = document.createElement('div');
    const coach = new Coach();
    coach.mount(frame, keyOf);
    await vi.runOnlyPendingTimersAsync();
    coach.note('lookup');
    expect(coach.showing).toBe('save');
    vi.advanceTimersByTime(TIP_MS + 10);
    expect(coach.showing).toBeUndefined();
    coach.unmount();
  });

  it('only the overlay that has the coach takes it away', async () => {
    const a = document.createElement('div');
    const b = document.createElement('div');
    const coach = new Coach();
    coach.mount(a, keyOf);
    coach.mount(b, keyOf);
    coach.unmount(a);
    expect(b.querySelector('.coach')).not.toBeNull();
    coach.unmount(b);
    expect(b.querySelector('.coach')).toBeNull();
  });
});
