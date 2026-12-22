/** An in-memory `browser` for the pack and gloss-language tests. Not used by the extension. */
import { vi } from 'vitest';

export function makePackBrowser() {
  const store = new Map<string, unknown>();
  const session = new Map<string, unknown>();
  const granted = new Set<string>();
  const listeners = new Set<(changes: Record<string, { newValue?: unknown }>, area: string) => void>();
  return {
    store,
    session,
    granted,
    browser: {
      storage: {
        local: {
          get: vi.fn(async (keys?: string | string[]) => {
            const list = keys === undefined ? [...store.keys()] : Array.isArray(keys) ? keys : [keys];
            return Object.fromEntries(list.filter((k) => store.has(k)).map((k) => [k, structuredClone(store.get(k))]));
          }),
          set: vi.fn(async (items: Record<string, unknown>) => {
            for (const [k, v] of Object.entries(items)) store.set(k, structuredClone(v));
            for (const l of listeners) l(Object.fromEntries(Object.entries(items).map(([k, v]) => [k, { newValue: v }])), 'local');
          }),
        },
        // W75 (DICT-24): emptied by a browser start.
        session: {
          get: vi.fn(async (key: string) => (session.has(key) ? { [key]: session.get(key) } : {})),
          set: vi.fn(async (items: Record<string, unknown>) => {
            for (const [k, v] of Object.entries(items)) session.set(k, v);
          }),
        },
        onChanged: {
          addListener: (l: (changes: Record<string, { newValue?: unknown }>, area: string) => void) => listeners.add(l),
          removeListener: (l: (changes: Record<string, { newValue?: unknown }>, area: string) => void) => listeners.delete(l),
        },
      },
      permissions: {
        contains: vi.fn(async ({ origins = [] }: { origins?: string[] }) => origins.every((o) => granted.has(o))),
        request: vi.fn(async ({ origins = [] }: { origins?: string[] }) => {
          for (const o of origins) granted.add(o);
          return true;
        }),
      },
      runtime: {
        getURL: (path: string) => `chrome-extension://test${path}`,
        getManifest: () => ({ version: '0.0.1' }),
        sendMessage: vi.fn(),
      },
    },
  };
}
