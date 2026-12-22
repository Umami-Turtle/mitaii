// W63 (DISC-03): when getting ready is offered, and the way to the priming page and back.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const session = new Map<string, unknown>();
const tabs = { create: vi.fn(), update: vi.fn(), remove: vi.fn() };
vi.mock('wxt/browser', () => ({
  browser: {
    storage: { session: { get: async (k: string) => (session.has(k) ? { [k]: session.get(k) } : {}), set: async (o: Record<string, unknown>) => Object.entries(o).forEach(([k, v]) => session.set(k, v)) } },
    runtime: { getURL: (path: string) => `chrome-extension://test${path}` },
    tabs,
  },
}));
const { offers } = await import('../lib/overlay/ready-offer.ts');
type OfferView = import('../lib/overlay/ready-offer.ts').OfferView;
const { readyHandler } = await import('../lib/watch/ready.ts');

const view = (over: Partial<OfferView> = {}): OfferView => ({ atMs: 0, durationMs: 24 * 60_000, paused: true, firstLineMs: 5000, unknown: 20, ...over });

describe('when getting ready is offered', () => {
  it('at the start: while paused, or playing before the first line', () => {
    expect(offers(view())).toBe(true);
    expect(offers(view({ paused: false, atMs: 2000 }))).toBe(true);
    expect(offers(view({ paused: false, atMs: 6000 }))).toBe(false);
    expect(offers(view({ atMs: 25_000 }))).toBe(true);
  });

  it('not later on, not for short videos, not without new words or lines', () => {
    expect(offers(view({ atMs: 31_000 }))).toBe(false);
    expect(offers(view({ durationMs: 5 * 60_000, atMs: 40_000 }))).toBe(false);
    expect(offers(view({ durationMs: 3 * 60_000 }))).toBe(false);
    expect(offers(view({ durationMs: NaN }))).toBe(false);
    expect(offers(view({ unknown: 4 }))).toBe(false);
    expect(offers(view({ firstLineMs: undefined }))).toBe(false);
  });
});

describe('to the priming page and back', () => {
  beforeEach(() => {
    session.clear();
    for (const f of Object.values(tabs)) f.mockReset().mockResolvedValue(undefined);
  });
  const sender = (id: number) => ({ tab: { id, index: 3, windowId: 1 } }) as never;

  it('keeps the lines, opens the page next to the tab, and goes back', async () => {
    tabs.create.mockResolvedValue({ id: 9 });
    const payload = { lang: 'de', title: 'Folge 1', lines: [{ text: 'Guten Tag.', startMs: 1000, endMs: 2000 }] };
    await readyHandler({ type: 'watch:ready', payload }, sender(5));
    expect(tabs.create.mock.calls[0]![0]).toMatchObject({ index: 4, openerTabId: 5 });
    expect(tabs.create.mock.calls[0]![0].url).toMatch(/library\.html#ready$/);
    expect(await readyHandler({ type: 'watch:readyLines' }, sender(9))).toEqual({ ...payload, tabId: 5 });
    tabs.update.mockResolvedValue({ id: 5 });
    expect(await readyHandler({ type: 'watch:readyBack', tabId: 5 }, sender(9))).toBe(true);
    expect(tabs.update).toHaveBeenCalledWith(5, { active: true });
    expect(tabs.remove).toHaveBeenCalledWith(9);
  });

  it('stays on the page when the video’s tab is gone', async () => {
    tabs.update.mockRejectedValue(new Error('No tab with id: 5'));
    expect(await readyHandler({ type: 'watch:readyBack', tabId: 5 }, sender(9))).toBe(false);
    expect(tabs.remove).not.toHaveBeenCalled();
  });

  it('refuses a message without lines', async () => {
    await expect(readyHandler({ type: 'watch:ready', payload: { lang: 'de' } }, sender(5))).rejects.toThrow(/no lines/);
    expect(readyHandler({ type: 'other:thing' }, sender(5))).toBeUndefined();
  });
});
