/**
 * ENG-09 (W74): a list of errors for a report, kept only when the learner turned it on, and sent nowhere.
 *
 * An error's message can hold anything: a word, a title, an address, a line of a book. So it is never kept. What
 * is kept is the kind of error, and the places in mitaii's own code it went through: `chunk.js:1:2345`, which say
 * nothing about what was being read. A place in anything else (a site's script, another extension) is `other`.
 */
import { browser } from 'wxt/browser';

export const PROBLEMS_KEY = 'problems';
const MAX = 40;
const PLACES = 8;

export interface ProblemEntry {
  /** `TypeError`; `Error` for any name that is not one of the language's or the browser's. */
  kind: string;
  /** The page: `background`, `reader`… */
  where: string;
  places: string[];
  /** The day it last happened (YYYY-MM-DD), and how many times it did. */
  day: string;
  times: number;
}
export interface Problems {
  on: boolean;
  list: ProblemEntry[];
}

const KINDS = new Set(['Error', 'EvalError', 'RangeError', 'ReferenceError', 'SyntaxError', 'TypeError', 'URIError', 'AggregateError', 'RuntimeError', 'CompileError', 'LinkError']);
/** The names DOMException can have are the browser's own, not a page's or a learner's. */
const DOM_KINDS = /^(?:Abort|Constraint|Data(?:Clone)?|Encoding|InvalidAccess|InvalidCharacter|InvalidModification|InvalidNode|InvalidState|Network|NoModificationAllowed|NotAllowed|NotFound|NotReadable|NotSupported|Operation|OptOut|QuotaExceeded|ReadOnly|Security|Timeout|TransactionInactive|TypeMismatch|Unknown|Version|WrongDocument)Error$/;

export function describeError(error: unknown, base: string): Pick<ProblemEntry, 'kind' | 'places'> {
  const e = error as { name?: unknown; stack?: unknown } | undefined;
  const name = typeof e?.name === 'string' ? e.name : '';
  const kind = KINDS.has(name) || DOM_KINDS.test(name) ? name : 'Error';
  const places: string[] = [];
  for (const line of typeof e?.stack === 'string' ? e.stack.split('\n') : []) {
    // `at name (address:line:column)` in Chromium, `name@address:line:column` in Firefox; the message has no such line.
    const at = /^(?:at |[^@]*@)/.test(line.trim()) ? /([^\s()@]*):(\d+):(\d+)\)?$/.exec(line.trim()) : null;
    if (!at) continue;
    const own = base && at[1]!.startsWith(base) ? at[1]!.slice(base.length) : '';
    const file = /^(?:[A-Za-z0-9_-]+\/)*([A-Za-z0-9_.-]+\.(?:js|html))(?:[?#].*)?$/.exec(own)?.[1];
    const place = file ? `${file}:${at[2]}:${at[3]}` : 'other';
    if (place !== 'other' || places.at(-1) !== 'other') places.push(place);
    if (places.length === PLACES) break;
  }
  return { kind, places };
}

/** A list with one more error in it; the same one again is counted. */
export function withError(list: readonly ProblemEntry[], entry: Omit<ProblemEntry, 'times'>): ProblemEntry[] {
  const id = (e: Omit<ProblemEntry, 'times'>) => [e.kind, e.where, ...e.places].join('|');
  const before = list.find((e) => id(e) === id(entry));
  return [{ ...entry, times: (before?.times ?? 0) + 1 }, ...list.filter((e) => e !== before)].slice(0, MAX);
}

export async function loadProblems(): Promise<Problems> {
  const stored = (await browser.storage.local.get(PROBLEMS_KEY))[PROBLEMS_KEY] as Partial<Problems> | undefined;
  return { on: stored?.on === true, list: Array.isArray(stored?.list) ? stored.list : [] };
}
/** One change of the list at a time, also when the background and a page note an error at the same moment. */
const alone = <T>(work: () => Promise<T>): Promise<T> => (globalThis.navigator?.locks ? navigator.locks.request('mitaii-problems', work) : work()) as Promise<T>;

/** Turning it off empties the list as well. */
export async function keepProblems(on: boolean): Promise<void> {
  await alone(() => browser.storage.local.set({ [PROBLEMS_KEY]: { on, list: [] } satisfies Problems }));
}

let queue: Promise<unknown> = Promise.resolve();
/** Notes an error, when the learner keeps the list. Never fails, and never delays what went wrong. */
export function noteProblem(error: unknown, where: string): Promise<void> {
  const next = queue.then(async () => {
    // `[closed] …`: an answer for the learner (Anki is closed, a server refused), not a fault.
    if (error instanceof Error && /^\[\w+\] /.test(error.message)) return;
    const entry = { ...describeError(error, (browser.runtime.getURL as (path: string) => string)('/')), where, day: new Date().toISOString().slice(0, 10) };
    await alone(async () => {
      const now = await loadProblems();
      if (now.on) await browser.storage.local.set({ [PROBLEMS_KEY]: { on: true, list: withError(now.list, entry) } satisfies Problems });
    });
  });
  queue = next.catch(() => undefined);
  return queue as Promise<void>;
}

/** The report, as the learner reads and copies it: all there is. In English: it is for whoever mends mitaii. */
export function problemReport(list: readonly ProblemEntry[], about: { version: string; browser: string; system: string }): string {
  return [
    `mitaii ${about.version}, ${about.browser} on ${about.system}`,
    ...list.map((e) => `\n${e.day}  ${e.kind} in ${e.where}${e.times > 1 ? `, ${e.times} times` : ''}\n${e.places.map((p) => `  ${p}`).join('\n') || '  (no place given)'}`),
  ].join('\n');
}
