// @vitest-environment jsdom
/** W73 (KNOW-17): the grammar lens in lines and in the word panel, and what is kept of a pattern (the patterns themselves: w73-patterns.test.ts). */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Token } from '@mitaii/engine/view';

const stored: Record<string, unknown> = {};
const listeners: ((changes: Record<string, unknown>, area: string) => void)[] = [];
vi.mock('wxt/browser', () => ({
  browser: {
    storage: {
      local: {
        get: async (keys: string | string[]) => Object.fromEntries([keys].flat().flatMap((k) => (k in stored ? [[k, structuredClone(stored[k])]] : []))),
        set: async (items: Record<string, unknown>) => {
          Object.assign(stored, structuredClone(items));
          for (const l of listeners) l(Object.fromEntries(Object.keys(items).map((k) => [k, {}])), 'local');
        },
      },
      onChanged: { addListener: (l: (typeof listeners)[number]) => listeners.push(l) },
    },
  },
}));
const calls: Record<string, unknown>[] = [];
vi.mock('../lib/modules/types.ts', () => ({
  callModule: async (m: Record<string, unknown>) => {
    calls.push(m);
    // Through the background's own door: a message it does not list is not answered.
    const { knowledgeHandler } = await import('../lib/knowledge/handler.ts');
    const answer = knowledgeHandler(m as never, {} as never);
    if (!answer) throw new Error(`unanswered: ${String(m.type)}`);
    return answer;
  },
}));

// Loaded before the tests, so an answer takes a moment, not the whole import.
await import('../lib/knowledge/handler.ts');

const word = (text: string, lemma: string, pos: string, start: number): Token => ({ text, lemma, pos, start, end: start + text.length, isWord: true, itemKey: `${lemma}|${pos}` });
const LINE = [word('Es', 'es', 'pron', 0), { text: ' ', start: 2, end: 3, isWord: false }, word('gibt', 'geben', 'verb', 3), { text: ' ', start: 7, end: 8, isWord: false }, word('Brot', 'Brot', 'noun', 8)] as Token[];

describe('the lens', () => {
  beforeEach(() => {
    for (const k of Object.keys(stored)) delete stored[k];
    calls.length = 0;
  });

  it('marks nothing while it is off, and the words of patterns not known yet while it is on', async () => {
    const lens = await import('../lib/knowledge/grammar/lens.ts');
    const { wordMarks } = await import('../lib/knowledge/marks.ts');
    lens.resetLens();
    stored.settings = { targetLang: 'de' };
    await lens.wakeLens();
    expect(wordMarks([...LINE], 0, () => undefined)).toEqual([]);
    stored.knowingSettings = { grammarLens: true };
    lens.resetLens();
    await lens.wakeLens();
    expect([0, 2, 4].map((i) => wordMarks(LINE, i, () => undefined))).toEqual([['gram'], ['gram'], []]);
    // The panel of a word in it explains it; one press and it is no longer marked.
    expect(lens.lensBlock(LINE[4]!)).toBeNull();
    const block = lens.lensBlock(LINE[2]!)!;
    expect(block.textContent).toContain('es gibt there is, there are');
    block.querySelector('button')!.click();
    await vi.waitFor(() => expect(block.querySelector('button')!.textContent).toBe('Mark it again'));
    expect(wordMarks(LINE, 0, () => undefined)).toEqual([]);
    expect((stored.grammarItems as { de: { esGibt: { known?: number } } }).de.esGibt.known).toBeGreaterThan(0);
  });

  it('calls back when a line drawn before the setting was read is to be marked, and no more after that', async () => {
    const lens = await import('../lib/knowledge/grammar/lens.ts');
    stored.knowingSettings = { grammarLens: true };
    lens.resetLens();
    const draw = vi.fn();
    const stop = lens.followLens(draw);
    // No settings were ever saved: the language is the default one.
    expect(lens.inGrammar(LINE, 0)).toBe(false);
    await vi.waitFor(() => expect(draw).toHaveBeenCalledTimes(1));
    expect(lens.inGrammar(LINE, 0)).toBe(true);
    stop();
  });

  it('counts a watched line once for each pattern', async () => {
    const lens = await import('../lib/knowledge/grammar/lens.ts');
    stored.settings = { targetLang: 'de' };
    stored.knowingSettings = { grammarLens: true };
    lens.resetLens();
    await lens.wakeLens();
    lens.lensMet(LINE, 'Es gibt Brot', 'Film');
    lens.lensMet([LINE[4]!], 'Brot');
    expect(calls).toEqual([{ type: 'knowledge:grammarMet', lang: 'de', ids: ['esGibt'], line: 'Es gibt Brot', title: 'Film' }]);
  });
});

describe('what is kept of a pattern', () => {
  beforeEach(() => {
    for (const k of Object.keys(stored)) delete stored[k];
  });
  it('lines met, the last one, and known only when the learner says so', async () => {
    const { cleanGrammar, loadGrammar, markGrammar, meetGrammar } = await import('../lib/knowledge/grammar/store.ts');
    await Promise.all([meetGrammar('de', ['esGibt', 'esGibt'], 'Es gibt Brot.', 'A', 10), meetGrammar('de', ['esGibt', 'umZu'], 'Es gibt viel, um es zu tun.', 'B', 20)]);
    expect((await loadGrammar('de')).esGibt).toEqual({ met: 2, last: 20, line: { text: 'Es gibt viel, um es zu tun.', title: 'B' } });
    await markGrammar('de', 'esGibt', true, 30);
    expect((await loadGrammar('de')).esGibt?.known).toBe(30);
    await markGrammar('de', 'esGibt', false);
    expect((await loadGrammar('de')).esGibt).toEqual({ met: 2, last: 20, line: { text: 'Es gibt viel, um es zu tun.', title: 'B' } });
    expect(cleanGrammar({ de: { nothing: { met: 3 }, umZu: { met: 'x' } }, xx: { a: {} } })).toEqual({ de: { umZu: { met: 0 } } });
  });
  it('is asked for and changed by messages the background answers', async () => {
    const { callModule } = await import('../lib/modules/types.ts');
    await callModule({ type: 'knowledge:grammarMet', lang: 'de', ids: ['esGibt'], line: 'Es gibt Brot.', title: 'A' });
    await callModule({ type: 'knowledge:grammarMark', lang: 'de', id: 'esGibt', known: true });
    expect(await callModule({ type: 'knowledge:grammar', lang: 'de' })).toMatchObject({ esGibt: { met: 1, known: expect.any(Number) } });
  });
  it('travels in a backup with the knowing settings', async () => {
    const { dumpKnowing, restoreKnowing } = await import('../lib/knowledge/backup.ts');
    stored.grammarItems = { de: { esGibt: { met: 2, known: 5 } } };
    const dump = await dumpKnowing();
    delete stored.grammarItems;
    await restoreKnowing(dump);
    expect(stored.grammarItems).toEqual({ de: { esGibt: { met: 2, known: 5 } } });
  });
});
