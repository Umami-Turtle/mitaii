/** W74 (ENG-09): the list of errors holds nothing of what the learner reads or writes, and is empty until asked for. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const store = new Map<string, unknown>();
vi.mock('wxt/browser', () => ({
  browser: {
    storage: { local: { get: async (k: string) => (store.has(k) ? { [k]: structuredClone(store.get(k)) } : {}), set: async (o: Record<string, unknown>) => Object.entries(o).forEach(([k, v]) => store.set(k, structuredClone(v))) } },
    runtime: { getURL: (p: string) => `chrome-extension://abc${p}` },
  },
}));
const { describeError, keepProblems, loadProblems, noteProblem, problemReport } = await import('../lib/problems/log.ts');
const BASE = 'chrome-extension://abc/';

const secret = 'Geheimnis';
function failure(stack: string, name = 'TypeError'): Error {
  return Object.assign(new Error(`cannot read ${secret} at https://example.test/${secret}`), { name, stack });
}

describe('what is kept of an error', () => {
  beforeEach(() => store.clear());

  it('keeps its kind and the places in mitaii’s code, from either browser', () => {
    const chromium = failure(`TypeError: cannot read ${secret}\n    at read (chrome-extension://abc/chunks/reader-Ab_1.js:1:234)\n    at async https://example.test/${secret}/a.js:2:3\n    at <anonymous>\n    at chrome-extension://abc/background.js:9:8`);
    expect(describeError(chromium, BASE)).toEqual({ kind: 'TypeError', places: ['reader-Ab_1.js:1:234', 'other', 'background.js:9:8'] });
    const firefox = failure(`read@moz-extension://abc/chunks/reader.js:1:234\n@https://example.test/${secret}:1:1\n`, 'NotFoundError');
    expect(describeError(firefox, 'moz-extension://abc/')).toEqual({ kind: 'NotFoundError', places: ['reader.js:1:234', 'other'] });
  });

  it('keeps nothing else, whatever is thrown', async () => {
    await keepProblems(true);
    for (const error of [failure(`${secret}\n at x (chrome-extension://abc/reader.html?book=${secret}#${secret}:1:2)`, secret), secret, { name: secret, stack: `at ${secret}:1:2` }, undefined, null, 5]) await noteProblem(error, 'reader');
    const { list } = await loadProblems();
    expect(list.length).toBeGreaterThan(0);
    expect(JSON.stringify(list) + problemReport(list, { version: '1', browser: 'Firefox', system: 'Linux' })).not.toContain(secret);
  });

  it('keeps nothing at all until the learner turns it on, and forgets when it is turned off', async () => {
    await noteProblem(failure('at a (chrome-extension://abc/a.js:1:1)'), 'reader');
    expect(await loadProblems()).toEqual({ on: false, list: [] });
    await keepProblems(true);
    for (let i = 0; i < 3; i++) void noteProblem(failure('at a (chrome-extension://abc/a.js:1:1)'), 'reader');
    await noteProblem(new Error('[closed] Anki does not answer'), 'background');
    expect((await loadProblems()).list).toMatchObject([{ kind: 'TypeError', where: 'reader', places: ['a.js:1:1'], times: 3 }]);
    await keepProblems(false);
    expect((await loadProblems()).list).toEqual([]);
  });
});
