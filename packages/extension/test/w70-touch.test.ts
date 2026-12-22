// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { byFinger, HOLD_MS, TouchGestures, type TouchHandlers } from '../lib/touch.ts';

let el: HTMLElement;
let gestures: TouchGestures;
let calls: string[];

function fire(type: string, x = 0, y = 0, init: Record<string, unknown> = {}): Event {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y });
  for (const [k, v] of Object.entries({ pointerType: 'touch', pointerId: 1, isPrimary: true, ...init })) Object.defineProperty(event, k, { value: v });
  el.dispatchEvent(event);
  return event;
}

function start(on: Partial<TouchHandlers> = {}): void {
  gestures = new TouchGestures(el, {
    wants: () => true,
    tap: () => calls.push('tap'),
    hold: () => calls.push('hold'),
    drag: (at) => calls.push(`drag ${at.x}`),
    lift: (_at, moved) => calls.push(`lift ${moved}`),
    cancel: () => calls.push('cancel'),
    ...on,
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  el = document.createElement('div');
  document.body.append(el);
  calls = [];
});
afterEach(() => {
  gestures.destroy();
  el.remove();
  vi.useRealTimers();
});

describe('a finger in place of the pointer (UX-06)', () => {
  it('tells a tap from a long press', () => {
    start();
    fire('pointerdown');
    vi.advanceTimersByTime(100);
    fire('pointerup', 4, 3);
    expect(calls).toEqual(['tap']);
    fire('pointerdown');
    vi.advanceTimersByTime(HOLD_MS + 1);
    fire('pointerup');
    expect(calls).toEqual(['tap', 'hold', 'lift false']);
  });
  it('means the word in its place when the touched one was drawn anew meanwhile', () => {
    const targets: unknown[] = [];
    start({ tap: (at) => targets.push(at.target) });
    const old = document.createElement('span');
    const fresh = document.createElement('span');
    el.append(old);
    const down = new MouseEvent('pointerdown', { bubbles: true, composed: true });
    for (const [k, v] of Object.entries({ pointerType: 'touch', pointerId: 1, isPrimary: true })) Object.defineProperty(down, k, { value: v });
    old.dispatchEvent(down);
    old.replaceWith(fresh);
    document.elementFromPoint = () => fresh;
    fire('pointerup');
    expect(targets).toEqual([fresh]);
  });
  it('picks on while the finger moves after a long press, and does not scroll the page then', () => {
    start();
    fire('pointerdown');
    expect(fire('touchmove').defaultPrevented).toBe(false);
    vi.advanceTimersByTime(HOLD_MS + 1);
    fire('pointermove', 40, 0);
    expect(fire('touchmove').defaultPrevented).toBe(true);
    fire('pointerup', 60, 0);
    expect(calls).toEqual(['hold', 'drag 40', 'lift true']);
    // The browser's own long-press menu stays away.
    expect(fire('contextmenu').defaultPrevented).toBe(true);
  });
  it('is nothing when the finger scrolls, a second one comes down, or the browser takes the touch', () => {
    start();
    fire('pointerdown');
    fire('pointermove', 0, 30);
    vi.advanceTimersByTime(HOLD_MS + 1);
    fire('pointerup', 0, 30);
    fire('pointerdown');
    fire('pointerdown', 50, 0, { pointerId: 2, isPrimary: false });
    vi.advanceTimersByTime(HOLD_MS + 1);
    fire('pointerup');
    fire('pointerdown');
    fire('pointercancel');
    vi.advanceTimersByTime(HOLD_MS + 1);
    expect(calls).toEqual([]);
  });
  it('leaves the mouse and touches elsewhere alone, and the menu where asked', () => {
    start({ wants: () => false });
    fire('pointerdown');
    fire('pointerup');
    gestures.destroy();
    start({ keepMenu: true });
    fire('pointerdown', 0, 0, { pointerType: 'mouse' });
    fire('pointerup', 0, 0, { pointerType: 'mouse' });
    expect(calls).toEqual([]);
    fire('pointerdown');
    vi.advanceTimersByTime(HOLD_MS + 1);
    expect(fire('contextmenu').defaultPrevented).toBe(false);
  });
  it('knows the mouse events a browser makes up after a tap', () => {
    start();
    vi.advanceTimersByTime(5000);
    expect(byFinger(new MouseEvent('click'))).toBe(false);
    fire('pointerdown');
    fire('pointerup');
    expect(byFinger(new MouseEvent('mouseover'))).toBe(true);
    vi.advanceTimersByTime(1000);
    expect(byFinger(new MouseEvent('click'))).toBe(false);
  });
});
