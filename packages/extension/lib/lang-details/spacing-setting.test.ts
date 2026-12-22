import { expect, it, vi } from 'vitest';

type Listener = (changes: Record<string, { newValue?: unknown }>, area: string) => void;
const fake = vi.hoisted(() => ({ saved: { wordSpacing: 'off' } as unknown, listeners: new Set<unknown>() }));
vi.mock('wxt/browser', () => ({
  browser: {
    storage: {
      local: { get: async () => ({ overlayWords: fake.saved }) },
      onChanged: { addListener: (f: unknown) => fake.listeners.add(f), removeListener: (f: unknown) => fake.listeners.delete(f) },
    },
  },
}));
const { followWordSpacing } = await import('./spacing-setting.ts');
const change = (value: unknown, area = 'local', key = 'overlayWords') => fake.listeners.forEach((f) => (f as Listener)({ [key]: { newValue: value } }, area));

it('gives the saved choice, then every change to it, until stopped', async () => {
  const seen: string[] = [];
  const stop = followWordSpacing((m) => seen.push(m));
  await vi.waitFor(() => expect(seen).toEqual(['off']));
  change({ wordSpacing: 'off', toneColours: true });
  change({ wordSpacing: 'on' }, 'sync');
  change({ wordSpacing: 'on' }, 'local', 'settings');
  expect(seen).toEqual(['off']);
  change({ wordSpacing: 'on' });
  expect(seen).toEqual(['off', 'on']);
  stop();
  change({ wordSpacing: 'auto' });
  expect(seen).toEqual(['off', 'on']);
  expect(fake.listeners.size).toBe(0);
});

it('does not let the choice read at the start undo a change made meanwhile', async () => {
  const seen: string[] = [];
  const stop = followWordSpacing((m) => seen.push(m));
  change({ wordSpacing: 'on' });
  await new Promise((r) => setTimeout(r, 10));
  expect(seen).toEqual(['on']);
  stop();
});
