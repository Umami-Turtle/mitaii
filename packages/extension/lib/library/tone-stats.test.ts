import { beforeEach, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => ({ data: {} as Record<string, unknown> }));
vi.mock('wxt/browser', () => ({
  browser: { storage: { local: { get: async (k: string) => ({ [k]: fake.data[k] }), set: async (v: Record<string, unknown>) => void Object.assign(fake.data, v) } } },
}));
const { cleanToneStats, dumpToneStats, restoreToneStats } = await import('./tone-stats.ts');

beforeEach(() => void (fake.data = {}));

it('brings the counts back as they were', async () => {
  fake.data.toneDrill = { zh: { 23: [3, 1] }, ja: { '3:0': [0, 2] } };
  const saved = JSON.parse(JSON.stringify(await dumpToneStats()));
  fake.data = {};
  expect(await restoreToneStats(saved)).toBe(2);
  expect(fake.data.toneDrill).toEqual({ zh: { 23: [3, 1] }, ja: { '3:0': [0, 2] } });
});

it('drops what the drills cannot have written', () => {
  expect(cleanToneStats({ zh: { 1: [1, 2], 2: 'x', 3: [1], 4: [-1, 2] }, ja: 5 })).toEqual({ zh: { 1: [1, 2] } });
  expect(cleanToneStats(null)).toEqual({});
});
