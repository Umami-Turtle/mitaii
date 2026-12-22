import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cacheClear, cacheCounts, cacheGet, cachePut, choiceKey, glossKey, prune } from './cache.ts';
import { Queue, Skipped } from './queue.ts';

beforeEach(() => cacheClear());

describe('AI cache (AI-04)', () => {
  it('stores and finds answers by key, in its own database', async () => {
    const key = choiceKey('de', 'en', 'Ich gehe zur Bank.', 3, 'Bank');
    await cachePut('choices', [[key, { entryId: 11, sense: 0, gloss: 'bank' }]]);
    expect((await cacheGet('choices', [key, 'other'])).get(key)).toEqual({ entryId: 11, sense: 0, gloss: 'bank' });
    expect(await cacheCounts()).toEqual({ choices: 1, glosses: 0, explanations: 0, threads: 0, translations: 0, literals: 0, texts: 0, writings: 0 });
    const names = (await indexedDB.databases()).map((d) => d.name);
    expect(names).toContain('mitaii-ai');
  });

  it('keys glosses on the original text, so a changed dictionary asks again', () => {
    expect(glossKey('de', 'fr', 1, 0, 'bench')).not.toBe(glossKey('de', 'fr', 1, 0, 'bench; seat'));
    expect(choiceKey('de', 'en', ' Hallo ', 0, 'hallo')).toBe(choiceKey('de', 'en', 'Hallo', 0, 'hallo'));
  });

  it('drops the least recently used answers past the limit', async () => {
    // Only the clock is faked: fake-indexeddb runs on real timers.
    const now = vi.spyOn(Date, 'now');
    for (let i = 0; i < 10; i++) {
      now.mockReturnValue(1_000 + i);
      await cachePut('glosses', [[`k${i}`, { gloss: `g${i}` }]]);
    }
    now.mockReturnValue(5_000);
    await cacheGet('glosses', ['k0']); // used recently: survives
    now.mockRestore();
    expect(await prune('glosses', 5)).toBe(6);
    const left = await cacheGet('glosses', Array.from({ length: 10 }, (_, i) => `k${i}`));
    expect([...left.keys()].sort()).toEqual(['k0', 'k7', 'k8', 'k9']);
  });

  it('forgets everything on request', async () => {
    await cachePut('explanations', [['x', { meaning: 'm', notes: [] }]]);
    await cacheClear();
    expect((await cacheCounts()).explanations).toBe(0);
  });
});

describe('request queue', () => {
  const later = () => {
    let resolve!: () => void;
    const promise = new Promise<void>((r) => (resolve = r));
    return { promise, resolve };
  };

  it('runs a few at a time, urgent work first', async () => {
    const queue = new Queue(1, 10);
    const order: string[] = [];
    const gate = later();
    const first = queue.run(async () => {
      await gate.promise;
      order.push('first');
    });
    const ahead = queue.run(async () => void order.push('ahead'));
    const urgent = queue.run(async () => void order.push('urgent'), true);
    expect(queue.pending).toBe(2);
    gate.resolve();
    await Promise.all([first, ahead, urgent]);
    expect(order).toEqual(['first', 'urgent', 'ahead']);
  });

  it('drops the oldest precomputed work when too much waits', async () => {
    const queue = new Queue(1, 2);
    const gate = later();
    const running = queue.run(() => gate.promise);
    const old = queue.run(async () => 'old');
    const urgent = queue.run(async () => 'urgent', true);
    const fresh = queue.run(async () => 'fresh');
    await expect(old).rejects.toBeInstanceOf(Skipped);
    gate.resolve();
    expect(await Promise.all([running, urgent, fresh])).toEqual([undefined, 'urgent', 'fresh']);
  });
});
