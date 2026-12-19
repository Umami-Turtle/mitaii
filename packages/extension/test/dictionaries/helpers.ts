/** Test helpers for the dictionaries module: a zip writer and a stand-in for the browser API. */
import { deflateRawSync } from 'node:zlib';

// ------------------------------------------------------------------------ zip

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** A zip archive (deflate) holding the given files. */
export function makeZip(files: Record<string, string | Uint8Array>): Uint8Array<ArrayBuffer> {
  const enc = new TextEncoder();
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = typeof content === 'string' ? enc.encode(content) : content;
    const packed = new Uint8Array(deflateRawSync(data, { level: 1 }));
    const nameBytes = enc.encode(name);
    const crc = crc32(data);
    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // UTF-8 names
    lv.setUint16(8, 8, true); // deflate
    lv.setUint32(14, crc, true);
    lv.setUint32(18, packed.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 8, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, packed.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    central.set(nameBytes, 46);
    locals.push(local, packed);
    centrals.push(central);
    offset += local.length + packed.length;
  }
  const centralSize = centrals.reduce((s, c) => s + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, centrals.length, true);
  ev.setUint16(10, centrals.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  const out = new Uint8Array(offset + centralSize + 22);
  let at = 0;
  for (const part of [...locals, ...centrals, end]) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

// -------------------------------------------------------------------- browser

type Listener = (changes: Record<string, { oldValue?: unknown; newValue?: unknown }>, area: string) => void;

export const storage = new Map<string, unknown>();
const listeners = new Set<Listener>();
export const permissions = { granted: true, requested: [] as string[][] };
/** What `runtime.sendMessage` answers; tests set it. Returns the value (wrapped like the background does). */
export const messages: { route: (message: { type: string; [k: string]: unknown }) => Promise<unknown> } = {
  route: async (m) => {
    // Settings → Dictionaries lists the language dictionaries first (LanguagePacks.tsx).
    if (m.type === 'packs:list') return [];
    throw new Error(`unexpected message ${m.type}`);
  },
};

export const browserMock = {
  storage: {
    local: {
      get: async (keys: string | string[]) => Object.fromEntries((Array.isArray(keys) ? keys : [keys]).filter((k) => storage.has(k)).map((k) => [k, structuredClone(storage.get(k))])),
      set: async (items: Record<string, unknown>) => {
        const changes: Record<string, { oldValue?: unknown; newValue?: unknown }> = {};
        for (const [k, v] of Object.entries(items)) {
          changes[k] = { oldValue: storage.get(k), newValue: structuredClone(v) };
          storage.set(k, structuredClone(v));
        }
        for (const l of listeners) l(changes, 'local');
      },
    },
    onChanged: { addListener: (l: Listener) => listeners.add(l), removeListener: (l: Listener) => listeners.delete(l) },
  },
  permissions: {
    contains: async () => permissions.granted,
    request: async ({ origins }: { origins: string[] }) => {
      permissions.requested.push(origins);
      return permissions.granted;
    },
  },
  runtime: {
    getURL: (path: string) => `chrome-extension://test${path}`,
    sendMessage: async (message: { type: string }) => {
      try {
        return { ok: true, value: await messages.route(message) };
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) };
      }
    },
  },
};

export function resetBrowser(): void {
  storage.clear();
  listeners.clear();
  permissions.granted = true;
  permissions.requested = [];
}

/** A small Yomitan dictionary in format 3, as a zip. */
export function sampleDictionary(overrides: Partial<Record<string, unknown>> = {}): Uint8Array<ArrayBuffer> {
  const index = { title: 'Test JMdict', revision: '2026-12', format: 3, author: 'Tester', attribution: 'CC BY-SA 4.0 test data', ...overrides };
  return makeZip({
    'index.json': JSON.stringify(index),
    'tag_bank_1.json': JSON.stringify([['n', 'partOfSpeech', 0, 'noun', 0]]),
    'term_bank_1.json': JSON.stringify([
      ['橋', 'はし', 'n', '', 10, ['bridge'], 1, 'P'],
      ['箸', 'はし', 'n', '', 5, ['chopsticks'], 2, ''],
      ['食べる', 'たべる', 'v1', 'v1', 20, ['to eat', { type: 'structured-content', content: { tag: 'ul', content: [{ tag: 'li', content: 'to live on (e.g. a salary)' }, { tag: 'li', content: ['to ', { tag: 'ruby', content: ['食', { tag: 'rt', content: 'た' }] }, 'べる'] }] } }], 3, 'P'],
    ]),
    'term_bank_2.json': JSON.stringify([['食べた', 'たべた', '', '', 0, [['食べる', ['past']]], 4, '']]),
    'term_meta_bank_1.json': JSON.stringify([
      ['橋', 'freq', { reading: 'はし', frequency: { value: 1500, displayValue: '1500㋕' } }],
      ['橋', 'pitch', { reading: 'はし', pitches: [{ position: 2 }] }],
      ['食べる', 'freq', 300],
    ]),
    'kanji_bank_1.json': JSON.stringify([['橋', 'キョウ', 'はし', 'jouyou', ['bridge'], { strokes: '16', grade: '3' }]]),
    'kanji_meta_bank_1.json': JSON.stringify([['橋', 'freq', 1200]]),
  });
}
