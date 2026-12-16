import { describe, expect, it } from 'vitest';
import { ReadQueue, type ReadJob } from './schedule.ts';

/** A queue whose reads finish when the test says so. */
function setup(lasted: Record<number, number | undefined> = {}, max?: number) {
  const started: ReadJob[] = [];
  const dropped: number[] = [];
  let finish: (() => void) | undefined;
  const q = new ReadQueue<ReadJob>(
    (job) => {
      started.push(job);
      return new Promise<void>((done) => (finish = done));
    },
    (s) => lasted[s],
    (job) => dropped.push(job.segment),
    max ? { max } : {},
  );
  const done = async () => {
    finish!();
    await new Promise((r) => setTimeout(r, 0));
  };
  return { q, started, dropped, done };
}

describe('which band is read next', () => {
  it('reads one band at a time, the newest change first', async () => {
    const { q, started, done } = setup({ 1: 1, 2: 1 });
    q.add({ segment: 1, start: 1, time: 1.03 });
    q.add({ segment: 2, start: 2, time: 2.03 });
    q.add({ segment: 3, start: 3, time: 3.03 });
    expect(started.map((j) => j.segment)).toEqual([1]);
    await done();
    expect(started.map((j) => j.segment)).toEqual([1, 3]);
    await done();
    expect(started.map((j) => j.segment)).toEqual([1, 3, 2]);
  });

  it('drops a change that was on screen only for a moment and is gone', async () => {
    const lasted: Record<number, number | undefined> = {};
    const { q, started, dropped, done } = setup(lasted);
    q.add({ segment: 1, start: 1, time: 1.03 });
    q.add({ segment: 2, start: 2, time: 2.03 });
    lasted[2] = 0.1;
    await done();
    expect(dropped).toEqual([2]);
    expect(started.map((j) => j.segment)).toEqual([1]);
  });

  it('keeps at most a few reads waiting, dropping the oldest', () => {
    const { q, dropped } = setup({}, 2);
    for (let s = 1; s <= 5; s++) q.add({ segment: s, start: s, time: s });
    expect(dropped).toEqual([2, 3]);
  });

  it('checks a line read before only when no new line waits', async () => {
    const { q, started, done } = setup();
    q.add({ segment: 1, start: 1, time: 1 });
    q.add({ segment: 1, start: 1, time: 3, recheck: true });
    q.add({ segment: 2, start: 2, time: 2 });
    await done();
    expect(started.map((j) => [j.segment, !!j.recheck])).toEqual([
      [1, false],
      [2, false],
    ]);
    await done();
    expect(started.map((j) => [j.segment, !!j.recheck])).toEqual([
      [1, false],
      [2, false],
      [1, true],
    ]);
    expect(q.busy).toBe(true);
    q.clear();
  });
});
