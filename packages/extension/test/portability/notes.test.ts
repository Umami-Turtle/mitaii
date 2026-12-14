import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { closeMain } from '../../lib/db.ts';
import type { ModuleMessage } from '../../lib/modules/types.ts';
import { portabilityHandler } from '../../lib/portability/handler.ts';
import { cleanTags, type Note } from '../../lib/portability/notes-db.ts';

vi.mock('wxt/browser', () => {
  const store: Record<string, unknown> = {};
  return {
    browser: {
      storage: {
        local: {
          get: async (key: string) => (key in store ? { [key]: store[key] } : {}),
          set: async (values: Record<string, unknown>) => Object.assign(store, values),
        },
      },
    },
  };
});

const call = <T>(message: ModuleMessage) => portabilityHandler(message, {}) as Promise<T>;

beforeEach(() => {
  closeMain();
  globalThis.indexedDB = new IDBFactory();
});

describe('notes and tags on words', () => {
  it('cleans tags', () => {
    expect(cleanTags(['#verbs', 'Verbs', ' food , drink ', '', 'two  words'])).toEqual(['verbs', 'food', 'drink', 'two words']);
  });

  it('saves, finds, lists tags and deletes through the background messages', async () => {
    expect(await call({ type: 'notes:get', lang: 'de', key: 'gehen|verb' })).toBeNull();
    const saved = await call<Note>({ type: 'notes:set', note: { lang: 'de', key: 'gehen|verb', word: 'gehen', text: ' ging, gegangen ', tags: ['verbs', 'irregular'] } });
    expect(saved).toMatchObject({ text: 'ging, gegangen', tags: ['verbs', 'irregular'] });
    await call({ type: 'notes:set', note: { lang: 'de', key: 'Haus|noun', word: 'Haus', text: 'plural Häuser', tags: ['nouns'] } });
    await call({ type: 'notes:set', note: { lang: 'ja', key: '行く|いく', word: '行く', text: '', tags: ['verbs'] } });

    expect(Object.keys(await call<Record<string, Note>>({ type: 'notes:getMany', lang: 'de', keys: ['gehen|verb', 'Haus|noun', 'Baum|noun'] })).sort()).toEqual(['Haus|noun', 'gehen|verb']);
    expect((await call<Note[]>({ type: 'notes:search', query: { query: 'GING' } })).map((n) => n.word)).toEqual(['gehen']);
    expect((await call<Note[]>({ type: 'notes:search', query: { tag: 'Verbs' } })).map((n) => n.word).sort()).toEqual(['gehen', '行く']);
    expect((await call<Note[]>({ type: 'notes:search', query: { lang: 'ja' } })).map((n) => n.word)).toEqual(['行く']);
    expect(await call({ type: 'notes:tags' })).toEqual([{ tag: 'verbs', count: 2 }, { tag: 'irregular', count: 1 }, { tag: 'nouns', count: 1 }]);

    // Emptying a note removes it.
    expect(await call({ type: 'notes:set', note: { lang: 'de', key: 'Haus|noun', text: '', tags: [] } })).toBeNull();
    await call({ type: 'notes:delete', lang: 'de', key: 'gehen|verb' });
    expect((await call<Note[]>({ type: 'notes:search', query: {} })).map((n) => n.key)).toEqual(['行く|いく']);
  });

  it('ignores other modules\' messages and rejects incomplete ones', async () => {
    expect(portabilityHandler({ type: 'ai:explain' }, {})).toBeUndefined();
    await expect(call({ type: 'notes:get', lang: 'de' })).rejects.toThrow(/needs "key"/);
  });

  it('keeps backup settings within bounds', async () => {
    expect(await call({ type: 'backup:settings' })).toEqual({ auto: true, keep: 7 });
    expect(await call({ type: 'backup:saveSettings', settings: { keep: 500 } })).toEqual({ auto: true, keep: 60 });
  });
});
