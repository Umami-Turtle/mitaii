/**
 * DATA-04 (W74): one round of syncing with a place (a folder, WebDAV, mitaii's server).
 *
 * The rules that keep the learner's data whole, in the order things happen:
 *
 * 1. What changed here since the last round is noticed, dated and put aside with a number (`out`), in the same step
 *    as the state it belongs to. An interrupted round sends the same numbers with the same content again.
 * 2. Other devices' files are read in order. What they say is merged with this browser's data **as it is at
 *    that moment**, written, and only then remembered as read. If the browser stops in between, the files are
 *    read again; merging twice changes nothing.
 * 3. What was put aside is sent. A device writes only files with its own name, and never over one it has written.
 * 4. Pictures, sounds and books go last, a few at a time.
 *
 * It stops and asks (`Hold`) instead of telling the others that something was deleted when this browser's
 * data was replaced by a backup or much of it is suddenly gone.
 */
import { COLLECTIONS, type Collection, type Found, type Parts } from './collections.ts';
import { allBookmarks } from '../bookmarks.ts';
import { main, result } from '../db.ts';
import { sha256 } from '../frames.ts';
import { applyEvents, LOG, rescanWords, scanEvents, sharedUntil, yieldUntil } from './events.ts';
import { asBatch, canonical, deviceName, filesToRead, hashOf, mediaName, newDeviceId, newVault, openVault, opsName, parseOps, parseVault, seal, sealJson, SyncError, unseal, unsealJson, VAULT_FILE, type OpsFile, type VaultInfo, type VaultKeys } from './format.ts';
import { combineBatches, counterTotal, FOLDS, join, mergeItem, observe, ownShare, SET_PREFIX, visibleParts, type Batch, type ItemState, type Observed, type SeenMap } from './merge.ts';
import { editMedia, fileOf, mediaIds, mediaRows, ownersHere, readFile, removeText, splitMedia, splitTexts, writeText, type MediaFound } from './media.ts';
import { listDocs } from '../reader/store.ts';
import type { Remote } from './remote.ts';
import { bare, dropOut, firstOut, forgetState, loadHold, loadKeys, loadMeta, outCount, rows, saveHold, saveKeys, saveMeta, saveTouched, statesFor, statesOf, touchedWords, write, type FileRow, type Hold, type Meta, type Want } from './state.ts';

/** Items in one file, and roughly how much text. */
const BATCH_ITEMS = 2500;
const BATCH_CHARS = 1_500_000;
const BATCH_SEEN = 40_000;
/** This many of a device's own files in a row become one. */
const MERGE_FILES = 8;
const MERGE_BYTES = 4 * 1024 * 1024;
/** Files of one device read and merged at once. */
const PULL_FILES = 16;
/** Rows of media looked at again per round, beside the new ones. */
const MEDIA_WINDOW = 100;
/** Files fetched and sent in one round at most; the rest follows in the next. */
const FILES_PER_ROUND = 400;
const DAY = 86_400_000;
const SLOW_EVERY = 3_600_000;
export const ORPHAN_DAYS = 30;
/** Fewer than this gone is always believed. */
const GUARD_MIN = 20;

/** Collections whose values are not in the learner's own data, so the state keeps them. */
const KEEP_VALUES = new Set(['counts', 'media', 'texts', 'blob', FOLDS]);

export interface SyncOptions {
  remote: Remote;
  /** This device's name, for the other ones' lists. */
  name: string;
  /** Bytes of pictures, sounds and books in the place; 0: none are synced; Infinity: no limit. */
  mediaLimit: number;
  /** For a place that is new or not joined yet. */
  passphrase?: string;
  /** Looks at everything, the slow parts too. */
  thorough?: boolean;
  now?: () => number;
  /** A copy of the learner's data, before the first round changes it. */
  backup: () => Promise<unknown>;
  progress?: (step: SyncStep) => void;
}

export type SyncStep = { step: 'looking' | 'backup' | 'reading' | 'writing' | 'files'; done?: number; of?: number };

export interface DeviceInfo {
  id: string;
  name: string;
  at: number;
  /** Everything it had when it joined is in the place. */
  complete: boolean;
}

export interface SyncReport {
  sent: number;
  received: number;
  files: { sent: number; received: number; /** Not fetched yet. */ wanted: number; bytes: number; /** The limit stops sending. */ full: boolean };
  hold?: Hold;
  /** Another device is still sending its first copy: this one joins after it. */
  waiting?: string;
  /** Files that could not be read this time (a cloud drive is still bringing them, or they are damaged). */
  unreadable: string[];
  devices: DeviceInfo[];
  /** This browser's id among them. */
  device?: string;
  encrypted: boolean;
}

/** Another browser goes on with this one's name (a copied browser profile): this one takes a new name. */
class Doubled extends Error {}
/** The learner's data was replaced while the round ran. */
class Held extends Error {}

const freshMeta = (vault: string, joining: NonNullable<Meta['joining']>): Meta => ({ device: newDeviceId(), vault, joined: false, joining, seq: 0, read: {}, eventsTo: 0, met: [] });

function readable(bytes: Uint8Array): boolean {
  try {
    JSON.parse(new TextDecoder().decode(bytes));
    return true;
  } catch {
    return false;
  }
}

/** Connects to the place: makes it when it is new, checks it is the one this browser joined, and opens its keys. */
export async function connect(options: Pick<SyncOptions, 'remote' | 'passphrase' | 'now'>): Promise<{ info: VaultInfo; keys?: VaultKeys }> {
  const { remote } = options;
  const meta = await loadMeta();
  let bytes = await remote.get(VAULT_FILE);
  // Cut short while the place was being made: nothing was written after it yet, so it is made again.
  if (bytes && !meta?.joined && !readable(bytes) && !(await remote.list('ops')).length) {
    await remote.remove(VAULT_FILE);
    bytes = undefined;
  }
  if (!bytes) {
    // Never made anew behind a joined browser's back: the disk may just not be mounted.
    if (meta?.joined) throw new SyncError('missing', 'the synced data is not there');
    const made = await newVault(options.passphrase, options.now?.() ?? Date.now());
    if (await remote.put(VAULT_FILE, new TextEncoder().encode(JSON.stringify(made.info, null, 1)), { create: true })) {
      await saveKeys(made.keys);
      return made;
    }
    bytes = await remote.get(VAULT_FILE);
    if (!bytes) throw new SyncError('server', `${VAULT_FILE} cannot be read`);
  }
  const info = parseVault(bytes);
  if (meta?.vault && meta.vault !== info.id) throw new SyncError('other');
  if (!info.encryption) return { info };
  const kept = await loadKeys();
  if (kept && meta?.vault === info.id && !options.passphrase) return { info, keys: kept };
  const keys = await openVault(info, options.passphrase);
  await saveKeys(keys);
  return { info, keys };
}

/** Checks the way in before anything of the learner's is touched: the place answers, and the passphrase opens it. */
export async function enter(options: Pick<SyncOptions, 'remote' | 'passphrase' | 'now'>): Promise<void> {
  const { info } = await connect(options);
  if (!(await loadMeta())) await saveMeta(freshMeta(info.id, { mode: 'merge', done: [] }));
}

const hashes = (parts: Parts): Record<string, string> => Object.fromEntries(Object.entries(parts).map(([name, value]) => [name, hashOf(value)]));

/** A state with the values of the parts it still has, for a file. */
function withValues(item: ItemState, values: Parts): ItemState {
  const visible = visibleParts(item) ?? {};
  return {
    ...item,
    p: Object.fromEntries(
      Object.entries(item.p).map(([name, { v, ...part }]) => {
        const value = values[name] ?? v;
        return [name, visible[name] && value !== undefined ? { ...part, v: value } : part];
      }),
    ),
  };
}

/** What merging one item gives. */
interface Merged {
  state: ItemState;
  /** The learner's change that was not noticed before, to be told to the others. */
  echo?: ItemState;
  /** What this browser's data must become: the parts, or null for gone. Undefined: it is that already. */
  write?: Parts | null;
}

function mergeOne(known: ItemState | undefined, incoming: ItemState, found: Found | undefined, now: number, device: string, joining = false): Merged {
  const { c, i } = incoming;
  const local: Observed | undefined = found && { parts: hashes(found.parts), when: joining ? { ...found.since, ...found.when } : found.when };
  let current: ItemState | undefined;
  let base = incoming;
  if (joining) {
    if (local) {
      const joined = join(incoming, c, i, local, now, device);
      current = joined === incoming ? undefined : joined;
      base = joined;
    }
  } else {
    current = observe(known, c, i, local, now, device);
    base = current ? mergeItem(current, incoming) : incoming;
  }
  // A card needs a line. Removed on one device while another answered the card, or each of two lines on
  // another device: the ones still here stay, and the others get them back.
  const lines = local && Object.keys(local.parts).filter((n) => n.startsWith(SET_PREFIX));
  const left = lines?.length ? visibleParts(base) : undefined;
  const kept = Boolean(left && !Object.keys(left).some((n) => n.startsWith(SET_PREFIX)));
  if (kept) {
    const parts = Object.fromEntries(Object.entries(left!).map(([n, p]) => [n, p.h!]));
    for (const n of lines!) parts[n] = local!.parts[n]!;
    current = base = observe(base, c, i, { parts }, now, device)!;
  }
  const values: Parts = {};
  let state = base;
  for (const [name, part] of Object.entries(visibleParts(base) ?? {})) {
    if (local?.parts[name] === part.h) values[name] = found!.parts[name];
    else if (part.v !== undefined) values[name] = part.v;
    else {
      // Its value is nowhere: not taken over, so it is asked for again when someone sends it.
      const p = { ...state.p };
      if (!joining && current?.p[name]) p[name] = current.p[name]!;
      else delete p[name];
      state = { ...state, p };
    }
  }
  const visible = visibleParts(state);
  const told = joining ? current : current !== known ? current : undefined;
  const out: Merged = { state, ...(told && { echo: withValues(told, joining || kept ? values : { ...values, ...found?.parts }) }) };
  if (!visible || !Object.keys(visible).length) {
    if (found) out.write = null;
    return out;
  }
  const names = Object.keys(visible);
  const same = local && names.length === Object.keys(local.parts).length && names.every((n) => local.parts[n] === visible[n]!.h);
  if (!same) out.write = Object.fromEntries(names.filter((n) => values[n] !== undefined).map((n) => [n, values[n]]));
  return out;
}

export class SyncRound {
  private meta!: Meta;
  private keys: VaultKeys | undefined;
  private encrypted = false;
  private now: () => number;
  private report: SyncReport = { sent: 0, received: 0, files: { sent: 0, received: 0, wanted: 0, bytes: 0, full: false }, unreadable: [], devices: [], encrypted: false };
  /** Media rows whose scene changed in this round. */
  private hot = new Set<string>();

  constructor(private options: SyncOptions) {
    this.now = options.now ?? Date.now;
  }

  private get remote(): Remote {
    return this.options.remote;
  }

  /** One whole round. */
  async run(): Promise<SyncReport> {
    const [known, held] = await Promise.all([loadMeta(), loadHold()]);
    if (held) return { ...this.report, hold: held };
    const { info, keys } = await connect(this.options);
    this.keys = keys;
    this.encrypted = Boolean(info.encryption);
    this.report.encrypted = this.encrypted;
    this.meta = known ?? freshMeta(info.id, { mode: 'merge', done: [] });
    if (!this.meta.vault) this.meta.vault = info.id;
    await saveMeta(this.meta);
    try {
      return await this.round(info);
    } catch (error) {
      if (!(error instanceof Held)) throw error;
      return { ...this.report, hold: await loadHold() };
    }
  }

  private async round(info: VaultInfo): Promise<SyncReport> {
    try {
      if (!(await this.exchange())) return this.report;
    } catch (error) {
      if (!(error instanceof Doubled)) throw error;
      // Its place in the shared data is found again from what both have (see `join`).
      await rejoin('merge');
      this.meta = { ...(await loadMeta())!, vault: info.id };
      await saveMeta(this.meta);
      if (!(await this.exchange())) return this.report;
    }
    await this.files();
    await this.push();
    await this.tell();
    await this.save({ words: await wordCount() });
    return this.report;
  }

  private async exchange(): Promise<boolean> {
    const files = await this.listOps();
    if (this.meta.joined) {
      if ((files.get(this.meta.device) ?? []).some((f) => f.to > this.meta.seq)) throw new Doubled();
      this.options.progress?.({ step: 'looking' });
      await this.finishCounting();
      if (!(await this.scan())) return false;
      await this.pull(files);
    } else if (!(await this.joinPlace(files))) return false;
    await this.push();
    return true;
  }

  // ---------------------------------------------------------------- what changed here

  /**
   * Puts changes aside with their numbers, in the same step as their states. `states`: the states to remember
   * when they are not the items themselves; `patch` and `also` join the last step.
   */
  private async commit(items: readonly ItemState[], more: { seen?: SeenMap; states?: readonly ItemState[]; patch?: Partial<Meta>; also?: (tx: IDBTransaction) => void } = {}): Promise<void> {
    const states = more.states ?? items;
    const batches: Batch[] = [];
    let batch: Batch = { items: [], seen: {} };
    let size = 0;
    let times = 0;
    const flush = () => {
      if (batch.items.length || times) batches.push(batch);
      batch = { items: [], seen: {} };
      size = times = 0;
    };
    for (const item of items) {
      const length = JSON.stringify(item).length;
      if (batch.items.length && (batch.items.length >= BATCH_ITEMS || size + length > BATCH_CHARS)) flush();
      batch.items.push(item);
      size += length;
    }
    for (const [lang, words] of Object.entries(more.seen ?? {})) {
      for (const [key, ats] of Object.entries(words)) {
        if (times >= BATCH_SEEN) flush();
        (batch.seen[lang] ??= {})[key] = ats;
        times += ats.length;
      }
    }
    flush();
    if (!batches.length && !states.length && !more.patch && !more.also) return;
    const byId = new Map(states.map((s) => [`${s.c}\u0000${s.i}`, s]));
    for (let n = 0; n < Math.max(1, batches.length); n++) {
      const last = n >= batches.length - 1;
      const part = batches[n];
      const next: Meta = { ...this.meta, seq: this.meta.seq + (part ? 1 : 0), ...(last && more.patch) };
      let held = false;
      await write(['items', 'out', 'meta', 'files', 'wants'], (tx) => {
        const store = tx.objectStore('items');
        const put = (state: ItemState) => store.put(bare(state, KEEP_VALUES.has(state.c)));
        const hold = tx.objectStore('meta').get('hold');
        hold.onsuccess = () => {
          // The learner's data was replaced while this round ran: nothing it noticed is remembered or told.
          if (hold.result) {
            held = true;
            return tx.abort();
          }
          for (const item of part?.items ?? []) {
            const id = `${item.c}\u0000${item.i}`;
            const state = byId.get(id);
            if (state) put(state);
            byId.delete(id);
          }
          if (last) for (const state of byId.values()) put(state);
          if (part) tx.objectStore('out').put(part, next.seq);
          tx.objectStore('meta').put(next, 'meta');
          if (last) more.also?.(tx);
        };
      }).catch((error) => {
        throw held ? new Held() : error;
      });
      this.meta = next;
    }
  }

  /** Items here against what was known: the changed ones, with values. */
  private diff(c: Collection, states: ReadonlyMap<string, ItemState>, found: readonly Found[]): { changed: ItemState[]; gone: number; of: number } {
    const now = this.now();
    const { device } = this.meta;
    const changed: ItemState[] = [];
    const here = new Set<string>();
    let gone = 0;
    let of = 0;
    for (const f of found) {
      here.add(f.id);
      const state = states.get(f.id);
      const next = c.counter ? this.counted(state, f.id, Number(f.parts['']) || 0, 'no') : observe(state, c.name, f.id, { parts: hashes(f.parts), when: f.when }, now, device);
      if (next && next !== state) changed.push(c.counter ? next : withValues(next, f.parts));
    }
    for (const [i, state] of states) {
      const visible = visibleParts(state);
      if (visible) of++;
      if (here.has(i) || !visible || c.counter) continue;
      gone++;
      changed.push(observe(state, c.name, i, undefined, now, device)!);
    }
    return { changed, gone, of };
  }

  /** A counter's state with this device's own share brought up to its total. */
  private counted(state: ItemState | undefined, i: string, total: number, joining: 'no' | 'own' | 'shared'): ItemState | undefined {
    const { device } = this.meta;
    const share = ownShare(state, device, total, joining);
    const before = Number(state?.p[device]?.v) || 0;
    // Money is a fraction: adding and taking away again may leave a millionth of a millionth.
    if (Math.abs(share - before) < 1e-6) return state;
    const t = Math.max(this.now(), (state?.p[device]?.t ?? 0) + 1);
    return { c: 'counts', i, p: { ...state?.p, [device]: { t, d: device, h: hashOf(share), v: share } } };
  }

  /** Notices what the learner changed since the last round. False: it is held. */
  private async scan(): Promise<boolean> {
    const words = await wordCount();
    if (this.meta.words && this.meta.words - words >= GUARD_MIN && words < this.meta.words / 2) return this.hold({ why: 'missing', at: this.now(), gone: this.meta.words - words, of: this.meta.words });
    const slow = this.options.thorough || this.now() - (this.meta.slowAt ?? 0) > SLOW_EVERY;
    for (const c of COLLECTIONS) {
      if (c.slow && !slow) continue;
      const [states, found] = await Promise.all([statesOf(c.name), c.read()]);
      const { changed, gone, of } = this.diff(c, states, found);
      if (c.guarded && gone >= GUARD_MIN && gone > of / 2) return this.hold({ why: 'missing', at: this.now(), gone, of });
      if (c.name === 'cards') for (const item of changed) for (const name of Object.keys(item.p)) if (name.startsWith('s:')) this.hot.add(name.slice(2));
      if (changed.length) await this.commit(changed);
    }
    if (slow) await this.save({ slowAt: this.now() });
    await this.scanLog();
    await this.scanMedia();
    return true;
  }

  private async scanLog(): Promise<void> {
    const touched = await touchedWords();
    if (touched.length) {
      await this.commit(await rescanWords(touched, this.meta.device, this.now()));
      await saveTouched((words) => words.filter((w) => !touched.some((t) => t.lang === w.lang && t.key === w.key)));
    }
    // Its last rows are gone (merging took them out): looked through again, which says nothing twice.
    const from = (await lastEvent()) < this.meta.eventsTo ? 0 : this.meta.eventsTo;
    const events = await scanEvents(from, this.meta.device, this.now());
    if (events.to !== this.meta.eventsTo) await this.commit(events.items, { seen: events.seen, patch: { eventsTo: events.to } });
  }

  private async hold(hold: Hold): Promise<false> {
    await saveHold(hold);
    this.report.hold = hold;
    return false;
  }

  private async save(patch: Partial<Meta>): Promise<void> {
    this.meta = { ...this.meta, ...patch };
    await saveMeta(this.meta);
  }

  // ---------------------------------------------------------------- the place's files

  private async listOps(): Promise<Map<string, OpsFile[]>> {
    const out = new Map<string, OpsFile[]>();
    for (const file of await this.remote.list('ops')) {
      const ops = parseOps(file.name, file.size);
      if (ops) out.set(ops.device, [...(out.get(ops.device) ?? []), ops]);
    }
    return out;
  }

  /** One file's batch; undefined when it is gone (merged into another) or cannot be read now. */
  private async readOps(file: OpsFile): Promise<Batch | undefined> {
    const bytes = await this.remote.get(file.name);
    if (!bytes) return undefined;
    try {
      return asBatch(await unsealJson(file.name, bytes, this.keys));
    } catch (error) {
      if (!(error instanceof SyncError) || error.kind !== 'damaged') throw error;
      this.report.unreadable.push(file.name);
      return undefined;
    }
  }

  /**
   * A device's batches after `read`, in order, at most `max` files. A file that cannot be read is passed over for
   * the shorter ones it was made of, while they are still there; one that is gone was merged into a longer one
   * since the list was made, so the list is made again. `to`: how far it came.
   */
  private async readFrom(device: string, files: readonly OpsFile[], read: number, max: number): Promise<{ batches: Batch[]; to: number }> {
    const batches: Batch[] = [];
    const bad = new Set<string>();
    let list = files;
    let to = read;
    let listed = 0;
    while (batches.length < max) {
      const [file] = filesToRead(list.filter((f) => !bad.has(f.name)), to);
      if (!file) break;
      const batch = await this.readOps(file);
      if (batch) {
        batches.push(batch);
        to = file.to;
        this.options.progress?.({ step: 'reading', done: to, of: Math.max(...list.map((f) => f.to)) });
      } else if (this.report.unreadable.includes(file.name) || ++listed > 5) bad.add(file.name);
      else list = (await this.listOps()).get(device) ?? [];
    }
    return { batches, to };
  }

  /** Reads and merges what the others wrote, several files of a device at once. */
  private async pull(files: ReadonlyMap<string, OpsFile[]>): Promise<void> {
    for (const [device, list] of files) {
      if (device === this.meta.device) continue;
      for (;;) {
        // A device met for the first time is looked at as a whole (see `meet`).
        const { batches, to } = await this.readFrom(device, list, this.meta.read[device] ?? 0, this.meta.met.includes(device) ? PULL_FILES : Infinity);
        if (!batches.length) break;
        const batch = combineBatches(device, batches);
        await this.take(device, batch);
        await this.save({ read: { ...this.meta.read, [device]: to }, met: [...new Set([...this.meta.met, device])] });
        this.report.received += batch.items.length;
      }
    }
  }

  /** Merges one batch of another device into this browser's data. */
  private async take(from: string, batch: Batch): Promise<void> {
    if (!this.meta.met.includes(from)) await this.meet(from, batch);
    const by = new Map<string, ItemState[]>();
    for (const item of batch.items) by.set(item.c, [...(by.get(item.c) ?? []), item]);
    for (const c of COLLECTIONS) {
      const items = by.get(c.name);
      if (items) await this.takeItems(c, items);
    }
    await this.takeLog([...(by.get(LOG) ?? []), ...(by.get(FOLDS) ?? [])], new Map([[from, batch.seen]]));
    await this.takeStates(by.get('blob') ?? []);
    for (const name of ['media', 'texts'] as const) await this.takeMedia(name, by.get(name) ?? []);
  }

  private async takeItems(c: Collection, items: readonly ItemState[]): Promise<void> {
    if (c.counter) return this.takeCounts(c, items);
    let left = new Map(items.map((item) => [item.i, item]));
    for (let turn = 0; left.size && turn < 5; turn++) {
      const ids = new Set(left.keys());
      const [states, found] = await Promise.all([statesFor(c.name, ids), c.read(ids)]);
      const here = new Map(found.map((f) => [f.id, f]));
      const merged = new Map([...left].map(([i, incoming]) => [i, mergeOne(states.get(i), incoming, here.get(i), this.now(), this.meta.device)]));
      const busy = new Set(await this.writeHere(c, merged, here));
      const ready = [...merged].filter(([i]) => !busy.has(i)).map(([, m]) => m);
      await this.commit(ready.flatMap((m) => m.echo ?? []), { states: ready.map((m) => m.state) });
      left = new Map([...left].filter(([i]) => busy.has(i)));
    }
    // The learner is changing it right now: the file is read again next time.
    if (left.size) throw new SyncError('server', `${c.name} changed while it was synced`);
  }

  private async writeHere(c: Collection, merged: ReadonlyMap<string, Merged>, here: ReadonlyMap<string, Found>): Promise<string[]> {
    const changes = new Map([...merged].flatMap(([i, m]) => (m.write === undefined ? [] : [[i, m.write ?? undefined] as const])));
    if (!changes.size) return [];
    if (c.name === 'cards') for (const parts of changes.values()) for (const name of Object.keys(parts ?? {})) if (name.startsWith('s:')) this.hot.add(name.slice(2));
    return (await c.write(changes, here)) ?? [];
  }

  /** States without anything of the learner's behind them. */
  private async takeStates(items: readonly ItemState[]): Promise<void> {
    if (!items.length) return;
    const states = await statesFor(items[0]!.c, items.map((i) => i.i));
    await this.commit([], { states: items.map((item) => (states.has(item.i) ? mergeItem(states.get(item.i)!, item) : item)) });
  }

  private async takeLog(items: readonly ItemState[], seen: ReadonlyMap<string, SeenMap>, shared?: number): Promise<void> {
    if (!items.length && shared === undefined && ![...seen.values()].some((s) => Object.keys(s).length)) return;
    const merged: ItemState[] = [];
    for (const c of [LOG, FOLDS]) {
      const mine = items.filter((i) => i.c === c);
      const states = await statesFor(c, mine.map((i) => i.i));
      for (const item of mine) merged.push(states.has(item.i) ? mergeItem(states.get(item.i)!, item) : item);
    }
    await applyEvents({ seen: new Map(seen), items: merged }, this.meta.device, shared);
    await this.commit([], { states: merged });
  }

  // Counters: the states are written before the totals, with the totals as they were, so that after an
  // interruption it can be told whether the new totals were written (`finishCounting`).

  private async takeCounts(c: Collection, items: readonly ItemState[], joining: 'no' | 'own' | 'shared' = 'no', all = false): Promise<void> {
    const found = new Map((await c.read()).map((f) => [f.id, Number(f.parts['']) || 0]));
    const incoming = new Map(items.map((i) => [i.i, i]));
    const ids = new Set([...incoming.keys(), ...(all ? found.keys() : [])]);
    const states = await statesFor(c.name, ids);
    const echo: ItemState[] = [];
    const next: ItemState[] = [];
    const from: Record<string, number> = {};
    for (const i of ids) {
      const known = states.get(i);
      const base = joining === 'no' ? known : (known ?? incoming.get(i));
      const mine = found.has(i) ? this.counted(base, i, found.get(i)!, joining) : base;
      if (mine && mine !== base) echo.push(mine);
      const merged = mine && incoming.has(i) ? mergeItem(mine, incoming.get(i)!) : (mine ?? incoming.get(i));
      if (!merged) continue;
      next.push(merged);
      if (Math.abs(counterTotal(merged) - (found.get(i) ?? 0)) >= 1e-6) from[i] = found.get(i) ?? 0;
    }
    const done = joining !== 'no' && this.meta.joining ? { joining: { ...this.meta.joining, done: [...this.meta.joining.done, c.name] } } : {};
    await this.commit(echo, { states: next, patch: { ...done, counting: from } });
    await this.finishCounting();
  }

  private async finishCounting(): Promise<void> {
    const from = this.meta.counting;
    if (!from) return;
    const c = COLLECTIONS.find((x) => x.counter)!;
    const ids = new Set(Object.keys(from));
    if (ids.size) {
      const [states, found] = await Promise.all([statesFor(c.name, ids), c.read(ids)]);
      const now = new Map(found.map((f) => [f.id, Number(f.parts['']) || 0]));
      const changes = new Map<string, Parts>();
      for (const i of ids) {
        const to = states.has(i) ? counterTotal(states.get(i)!) : from[i]!;
        const here = now.get(i) ?? 0;
        // Reached already: it was written before the interruption, and may have grown since.
        if (here < to) changes.set(i, { '': here - from[i]! + to });
      }
      if (changes.size) await c.write(changes);
    }
    await this.save({ counting: undefined });
  }

  /**
   * A device seen for the first time after both have joined. If both joined at the same moment with copies of
   * the same data, neither saw the other's: the one whose name comes later gives up its copy of what both saw.
   */
  private async meet(device: string, batch: Batch): Promise<void> {
    if (device > this.meta.device) return;
    const shared = await sharedUntil(new Map([[device, batch.seen]]), batch.items, this.meta.device);
    if (shared === undefined) return;
    await this.commit(await yieldUntil(shared, this.meta.device, this.now()));
    await applyEvents({ seen: new Map(), items: [] }, this.meta.device, shared);
  }

  // ---------------------------------------------------------------- joining

  /** Brings this browser's data and the place's together for the first time. False: it waits for another device. */
  private async joinPlace(files: ReadonlyMap<string, OpsFile[]>): Promise<boolean> {
    const devices = await this.readDevices();
    for (const [device] of files) {
      const info = devices.find((d) => d.id === device);
      if (device === this.meta.device || info?.complete || !info || this.now() - info.at > DAY) continue;
      this.report.waiting = info.name;
      this.report.devices = devices;
      return false;
    }
    if (!this.meta.joining) await this.save({ joining: { mode: 'merge', done: [] } });
    if (!this.meta.joining!.done.includes('backup')) {
      this.options.progress?.({ step: 'backup' });
      await this.options.backup();
      await this.markDone('backup');
    }
    await this.announce(false);
    // Everything there is, as one batch per device.
    const read: Record<string, number> = {};
    const seen = new Map<string, SeenMap>();
    const all = new Map<string, ItemState>();
    for (const [device, list] of files) {
      if (device === this.meta.device) continue;
      const { batches, to } = await this.readFrom(device, list, 0, Infinity);
      // Joining with half of the data would count the rest wrongly: tried again later.
      if (to < Math.max(...list.map((f) => f.to))) throw new SyncError('damaged', `the files of ${device} cannot all be read`);
      read[device] = to;
      const one = combineBatches(device, batches);
      seen.set(device, one.seen);
      for (const item of one.items) {
        const id = `${item.c}\u0000${item.i}`;
        all.set(id, all.has(id) ? mergeItem(all.get(id)!, item) : item);
      }
      this.report.received += one.items.length;
    }
    const items = [...all.values()];
    if (this.meta.joining!.shared === undefined) {
      const shared = await sharedUntil(seen, items, this.meta.device);
      await this.save({ joining: { ...this.meta.joining!, shared: shared ?? null } });
    }
    const { mode, shared } = this.meta.joining!;
    const of = (c: string) => items.filter((i) => i.c === c);
    this.options.progress?.({ step: 'writing' });
    for (const c of COLLECTIONS) {
      if (this.meta.joining!.done.includes(c.name)) await this.takeItems(c, of(c.name));
      else if (c.counter) await this.takeCounts(c, of(c.name), shared == null ? 'own' : 'shared', true);
      else await this.joinItems(c, of(c.name), mode === 'replace' && !c.history);
    }
    await this.takeStates(of('blob'));
    // Rows this browser had from devices of another place are its own here.
    if (!this.meta.joining!.done.includes('log')) {
      await adoptRows(new Set(seen.keys()));
      await this.takeLog([...of(LOG), ...of(FOLDS)], seen, shared ?? undefined);
      await this.markDone('log');
    } else await this.takeLog([...of(LOG), ...of(FOLDS)], seen);
    for (const name of ['media', 'texts'] as const) await this.takeMedia(name, of(name), true);
    await this.scanLog();
    await this.scanMedia(true);
    await this.save({ read, met: Object.keys(read), joined: true, joining: undefined, slowAt: this.now() });
    return true;
  }

  private doneWith(step: string): Partial<Meta> {
    return { joining: { ...this.meta.joining!, done: [...this.meta.joining!.done, step] } };
  }
  private markDone(step: string): Promise<void> {
    return this.save(this.doneWith(step));
  }

  private async joinItems(c: Collection, incoming: readonly ItemState[], replace: boolean): Promise<void> {
    const theirs = new Map(incoming.map((i) => [i.i, i]));
    if (replace) {
      // The learner chose this browser's data: what differs is a change made now, what is not here is deleted.
      const found = await c.read();
      const { changed } = this.diff(c, theirs, found);
      const states = new Map(theirs);
      for (const item of changed) states.set(item.i, item);
      return this.commit(changed, { states: [...states.values()], patch: this.doneWith(c.name) });
    }
    for (let turn = 0; ; turn++) {
      const found = await c.read();
      const here = new Map(found.map((f) => [f.id, f]));
      const merged = new Map([...theirs].map(([i, item]) => [i, mergeOne(undefined, item, here.get(i), this.now(), this.meta.device, true)]));
      const own = found.filter((f) => !theirs.has(f.id)).map((f) => withValues(join(undefined, c.name, f.id, { parts: hashes(f.parts), when: { ...f.since, ...f.when } }, this.now(), this.meta.device), f.parts));
      const busy = await this.writeHere(c, merged, here);
      if (busy.length && turn < 5) continue;
      if (busy.length) throw new SyncError('server', `${c.name} changed while it was synced`);
      // The states and "done" in one step: after an interruption this collection is merged, not joined again.
      await this.commit([...own, ...[...merged.values()].flatMap((m) => m.echo ?? [])], { states: [...own, ...[...merged.values()].map((m) => m.state)], patch: this.doneWith(c.name) });
      return;
    }
  }

  // ---------------------------------------------------------------- pictures, sounds, books

  private async wants(c: 'media' | 'texts'): Promise<Map<string, Want>> {
    return new Map((await rows<Want>('wants')).filter((w) => w.c === c).map((w) => [w.i, w]));
  }

  /** Everything that is known and not here is asked for. */
  private async wantAll(): Promise<void> {
    const here = { media: new Set(await mediaIds()), texts: new Set((await listDocs()).map((d) => d.id)) };
    const want: Want[] = [];
    for (const c of ['media', 'texts'] as const) {
      for (const [i, state] of await statesOf(c)) {
        const visible = visibleParts(state);
        if (visible && !here[c].has(i)) want.push({ c, i, parts: Object.fromEntries(Object.entries(visible).flatMap(([name, p]) => (p.v === undefined ? [] : [[name, p.v]]))) });
      }
    }
    await this.commit([], { patch: { fetchAll: undefined }, also: (tx) => want.forEach((w) => tx.objectStore('wants').put(w)) });
  }

  /** New, changed and a few other rows of media, and the texts, against what was known. */
  private async scanMedia(everything = false): Promise<void> {
    if (!this.options.mediaLimit) return;
    const files = await rows<FileRow>('files');
    const known = new Map(files.flatMap((f) => (f.where.kind === 'media' ? [[`${f.where.id}|${f.where.field}`, f] as const] : [])));
    if (this.meta.fetchAll) await this.wantAll();
    const [states, wants, ids] = [await statesOf('media'), await this.wants('media'), (await mediaIds()).sort()];
    const from = ids.findIndex((id) => id > (this.meta.mediaFrom ?? ''));
    const window = ids.length <= MEDIA_WINDOW || everything ? ids : [...ids.slice(from < 0 ? 0 : from), ...ids].slice(0, MEDIA_WINDOW);
    const look = [...new Set([...ids.filter((id) => !states.has(id) || !visibleParts(states.get(id)!) || this.hot.has(id)), ...window])];
    for (let n = 0; n < look.length; n += 50) {
      const found: MediaFound[] = [];
      for (const row of await mediaRows(look.slice(n, n + 50))) found.push(await splitMedia(row, known));
      await this.commitMedia('media', states, wants, found);
    }
    // Gone here: a deletion only when what it belonged to is gone too.
    const here = new Set(ids);
    const missing = [...states].filter(([i, s]) => !here.has(i) && !wants.has(i) && visibleParts(s));
    if (missing.length) {
      const owners = await ownersHere(await lineIds());
      const now = this.now();
      await this.commit(missing.filter(([i]) => !owners.has(i)).map(([i, s]) => observe(s, 'media', i, undefined, now, this.meta.device)!));
    }
    if (window.length < ids.length) await this.save({ mediaFrom: window.at(-1) });
    const [textStates, textWants, docs] = [await statesOf('texts'), await this.wants('texts'), new Set<string>()];
    for await (const found of splitTexts(files)) {
      docs.add(found.id);
      await this.commitMedia('texts', textStates, textWants, [found]);
    }
    for (const doc of await listDocs()) docs.add(doc.id);
    const gone = [...textStates].filter(([i, s]) => !docs.has(i) && !textWants.has(i) && visibleParts(s));
    if (gone.length) await this.commit(gone.map(([i, s]) => observe(s, 'texts', i, undefined, this.now(), this.meta.device)!));
  }

  /** What an item looks like here, with what is still to be fetched counted as there. */
  private seenHere(found: Found, want: Want | undefined): Observed {
    return { parts: { ...hashes(found.parts), ...(want && hashes(want.parts)) }, when: found.when };
  }

  private async commitMedia(c: 'media' | 'texts', states: ReadonlyMap<string, ItemState>, wants: ReadonlyMap<string, Want>, found: readonly MediaFound[]): Promise<void> {
    const changed: ItemState[] = [];
    for (const f of found) {
      const state = states.get(f.id);
      const want = wants.get(f.id);
      const when = state ? f.when : { ...f.since, ...f.when };
      const next = observe(state, c, f.id, { ...this.seenHere(f, want), ...(when && { when }) }, this.now(), this.meta.device);
      if (next && next !== state) changed.push(withValues(next, { ...want?.parts, ...f.parts }));
    }
    await this.commit(changed, {
      also: (tx) => {
        for (const f of found) for (const file of f.files) tx.objectStore('files').put(file);
      },
    });
  }

  /** Items with files from another device: what is gone goes, what is new waits for its files. */
  private async takeMedia(c: 'media' | 'texts', items: readonly ItemState[], joining = false): Promise<void> {
    if (!items.length) return;
    const states = await statesFor(c, items.map((i) => i.i));
    if (!this.options.mediaLimit) {
      // Known, so nothing is lost when the learner turns pictures on; not fetched.
      return this.commit([], { states: items.map((item) => (states.has(item.i) ? mergeItem(states.get(item.i)!, item) : item)) });
    }
    const wants = await this.wants(c);
    const files = await rows<FileRow>('files');
    const known = new Map(files.flatMap((f) => (f.where.kind === 'media' ? [[`${f.where.id}|${f.where.field}`, f] as const] : [])));
    const ids = new Set(items.map((i) => i.i));
    const found = new Map<string, MediaFound>();
    if (c === 'media') for (const row of await mediaRows(ids)) found.set(row.id, await splitMedia(row, known));
    else for await (const f of splitTexts(files, ids)) found.set(f.id, f);
    const owners = c === 'media' && items.some((i) => found.has(i.i) && !visibleParts(i)) ? await ownersHere(await lineIds()) : new Set<string>();
    const next: ItemState[] = [];
    const echo: ItemState[] = [];
    const want: Want[] = [];
    const unwant: string[] = [];
    for (const item of items) {
      const here = found.get(item.i);
      const waiting = wants.get(item.i);
      const local: Found | undefined = here || waiting ? { id: item.i, parts: { ...waiting?.parts, ...here?.parts }, when: here?.when, since: here?.since } : undefined;
      // Media that is not here and not waited for was given up for space, or never came: not a deletion.
      const state = states.get(item.i);
      const merged = local ? mergeOne(state, item, local, this.now(), this.meta.device, joining && !state) : { state: state ? mergeItem(state, item) : item, write: undefined };
      if (!visibleParts(merged.state) && here && owners.has(item.i)) {
        // The scene is still here (a later answer kept its card), so its picture stays, everywhere.
        const back = observe(merged.state, c, item.i, { parts: hashes(here.parts) }, this.now(), this.meta.device)!;
        next.push(back);
        echo.push(withValues(back, here.parts));
        continue;
      }
      next.push(merged.state);
      if (merged.echo) echo.push(merged.echo);
      const visible = visibleParts(merged.state);
      if (!visible) {
        unwant.push(item.i);
        if (here) await (c === 'media' ? editMedia(item.i, undefined) : removeText(item.i));
        continue;
      }
      const have = here ? hashes(here.parts) : {};
      const differs = Object.fromEntries(Object.entries(visible).filter(([name, p]) => have[name] !== p.h && p.v !== undefined).map(([name, p]) => [name, p.v]));
      const dropped = c === 'media' ? Object.keys(have).filter((name) => name && !visible[name]) : [];
      if (dropped.length) await editMedia(item.i, { drop: dropped });
      if (Object.keys(differs).length) want.push({ c, i: item.i, parts: c === 'texts' ? Object.fromEntries(Object.entries(visible).flatMap(([name, p]) => (p.v === undefined ? [] : [[name, p.v]]))) : differs });
      else unwant.push(item.i);
    }
    await this.commit(echo, {
      states: next,
      also: (tx) => {
        for (const w of want) tx.objectStore('wants').put(w);
        for (const i of unwant) tx.objectStore('wants').delete([c, i]);
        for (const f of found.values()) for (const file of f.files) tx.objectStore('files').put(file);
      },
    });
  }

  /** Fetches and sends files: a few hundred a round. */
  private async files(): Promise<void> {
    const limit = this.options.mediaLimit;
    if (!limit) return;
    const blobs = await statesOf('blob');
    const there = (sha: string) => Boolean(blobs.get(sha) && visibleParts(blobs.get(sha)!));
    const local = new Map((await rows<FileRow>('files')).map((f) => [f.sha, f]));
    await this.fetchWanted(there, local);
    // What items name, and what the place holds.
    const used = new Map<string, number>();
    for (const c of ['media', 'texts'] as const) {
      for (const state of (await statesOf(c)).values()) for (const part of Object.values(visibleParts(state) ?? {})) {
        const file = fileOf(part.v);
        if (file) used.set(file.sha, file.size);
      }
    }
    let total = [...blobs].reduce((sum, [sha]) => sum + (there(sha) ? Number((visibleParts(blobs.get(sha)!)!['']?.v as { size?: number } | undefined)?.size) || 0 : 0), 0);
    let sent: ItemState[] = [];
    const flush = async () => {
      if (sent.length) await this.commit(sent);
      sent = [];
    };
    let count = 0;
    const queue = [...used].filter(([sha]) => !there(sha) && local.has(sha)).sort((a, b) => a[1] - b[1]);
    for (const [sha, size] of queue) {
      if (total + size > limit) {
        this.report.files.full = true;
        break;
      }
      if (count >= FILES_PER_ROUND) break;
      const bytes = await readFile(local.get(sha)!);
      if (!bytes) {
        await write(['files'], (tx) => tx.objectStore('files').delete(sha));
        continue;
      }
      this.options.progress?.({ step: 'files', done: count, of: queue.length });
      const name = await mediaName(sha, this.keys);
      await this.remote.put(name, await seal(name, bytes, this.keys, local.get(sha)!.where.kind === 'text'));
      total += size;
      count++;
      sent.push(observe(blobs.get(sha), 'blob', sha, { parts: { '': hashOf({ size }) } }, this.now(), this.meta.device)!);
      sent[sent.length - 1] = withValues(sent.at(-1)!, { '': { size } });
      if (sent.length >= 25) await flush();
    }
    await flush();
    this.report.files.sent = count;
    this.report.files.bytes = total;
    await this.clean(used);
  }

  private async fetchWanted(there: (sha: string) => boolean, local: ReadonlyMap<string, FileRow>): Promise<void> {
    const wants = await rows<Want>('wants');
    let count = 0;
    let left = 0;
    for (const want of wants) {
      const state = (await statesFor(want.c, [want.i])).get(want.i);
      const visible = state && visibleParts(state);
      if (!visible) {
        await write(['wants'], (tx) => tx.objectStore('wants').delete([want.c, want.i]));
        continue;
      }
      const got: { name: string; value: unknown; bytes?: Uint8Array; row?: FileRow }[] = [];
      for (const [name, value] of Object.entries(want.parts)) {
        const file = fileOf(value);
        if (!file) {
          got.push({ name, value });
          continue;
        }
        let bytes = local.has(file.sha) ? await readFile(local.get(file.sha)!) : undefined;
        if (!bytes && there(file.sha) && count < FILES_PER_ROUND) {
          this.options.progress?.({ step: 'files', done: count, of: wants.length });
          bytes = await this.fetchFile(file.sha);
          if (bytes) count++;
        }
        if (!bytes) continue;
        got.push({ name, value, bytes, row: { sha: file.sha, size: file.size, where: want.c === 'media' ? { kind: 'media', id: want.i, field: name as 'frame' } : { kind: 'text', doc: want.i, edited: Number((want.parts[''] as { edited?: number } | undefined)?.edited) || 0 } } });
      }
      const names = Object.keys(want.parts);
      const done = got.length === names.length;
      if (want.c === 'texts') {
        // A text is only put here whole: its list of chapters belongs to its content.
        if (done) await writeText(want.i, want.parts, got.find((g) => g.bytes)?.bytes);
      } else if (got.some((g) => g.bytes) || (done && (await mediaRows([want.i])).length)) await editMedia(want.i, { put: got });
      if (want.c === 'texts' ? !done : !got.length) {
        left++;
        continue;
      }
      if (!done) left++;
      await write(['wants', 'files'], (tx) => {
        if (done) tx.objectStore('wants').delete([want.c, want.i]);
        else tx.objectStore('wants').put({ ...want, parts: Object.fromEntries(names.filter((n) => !got.some((g) => g.name === n && g.name !== '')).map((n) => [n, want.parts[n]])) });
        for (const g of got) if (g.row) tx.objectStore('files').put(g.row);
      });
    }
    this.report.files.received = count;
    this.report.files.wanted = left;
  }

  private async fetchFile(sha: string): Promise<Uint8Array | undefined> {
    const name = await mediaName(sha, this.keys);
    const bytes = await this.remote.get(name);
    if (!bytes) return undefined;
    try {
      const content = await unseal(name, bytes, this.keys);
      if ((await sha256(content)) === sha) return content;
    } catch (error) {
      if (!(error instanceof SyncError) || error.kind !== 'damaged') throw error;
    }
    this.report.unreadable.push(name);
    return undefined;
  }

  /** Files nothing names any more: told as gone after 30 days, and removed a round later. */
  private async clean(used: ReadonlyMap<string, number>): Promise<void> {
    const now = this.now();
    const orphans: Record<string, number> = {};
    const gone: ItemState[] = [];
    for (const [sha, state] of await statesOf('blob')) {
      if (used.has(sha)) continue;
      const since = this.meta.orphans?.[sha];
      if (visibleParts(state)) {
        orphans[sha] = since && since > 0 ? since : now;
        if (now - orphans[sha] < ORPHAN_DAYS * DAY) continue;
        gone.push(observe(state, 'blob', sha, undefined, now, this.meta.device)!);
        orphans[sha] = -now;
      } else if (since && since < 0) {
        // Everyone was told; a device that needs it meanwhile has sent it again (its item lives then).
        if (now + since > DAY) await this.remote.remove(await mediaName(sha, this.keys));
        else orphans[sha] = since;
      }
    }
    if (gone.length) await this.commit(gone);
    if (canonical(orphans) !== canonical(this.meta.orphans ?? {})) await this.save({ orphans });
  }

  // ---------------------------------------------------------------- sending

  private async push(): Promise<void> {
    const total = await outCount();
    for (let next = await firstOut(), n = 0; next; next = await firstOut(), n++) {
      this.options.progress?.({ step: 'writing', done: n, of: total });
      const name = opsName(this.meta.device, next.seq, next.seq);
      const bytes = await sealJson(name, next.batch, this.keys);
      if (!(await this.remote.put(name, bytes, { create: true }))) {
        // There already: the answer to an earlier try was lost, a file cut short, or someone uses this name.
        const there = await this.remote.get(name);
        const same = there && (await unsealJson(name, there, this.keys).then((b) => canonical(b) === canonical(next!.batch), () => undefined));
        if (same === false) throw new Doubled();
        if (!same) await this.remote.put(name, bytes);
      }
      this.report.sent += next.batch.items.length;
      await dropOut(next.seq);
    }
  }

  private async readDevices(): Promise<DeviceInfo[]> {
    const out: DeviceInfo[] = [];
    for (const file of await this.remote.list('devices')) {
      const id = /^devices\/([a-z0-9]{8})\.mts$/.exec(file.name)?.[1];
      const bytes = id && (await this.remote.get(file.name));
      if (!id || !bytes) continue;
      const info = await unsealJson<Partial<DeviceInfo>>(file.name, bytes, this.keys).catch(() => undefined);
      if (info) out.push({ id, name: String(info.name ?? ''), at: Number(info.at) || 0, complete: Boolean(info.complete) });
    }
    return out.sort((a, b) => b.at - a.at);
  }

  private async announce(complete: boolean): Promise<void> {
    const name = deviceName(this.meta.device);
    await this.remote.put(name, await sealJson(name, { name: this.options.name, at: this.now(), complete }, this.keys));
  }

  /** Says when this device was here last, when it sent something or once a day. */
  private async tell(): Promise<void> {
    const told = this.meta.told;
    if (!this.meta.complete || !told || told.seq !== this.meta.seq || this.now() - told.at > DAY) {
      await this.announce(true);
      await this.tidy();
      await this.save({ complete: true, told: { at: this.now(), seq: this.meta.seq } });
    }
    this.report.devices = await this.readDevices();
    this.report.device = this.meta.device;
  }

  /** Makes one file of eight of this device's own, so a year of syncing stays a few dozen files. */
  private async tidy(): Promise<void> {
    const mine = ((await this.listOps()).get(this.meta.device) ?? []).sort((a, b) => a.from - b.from || b.to - a.to);
    // Parts of a merged file that were not removed yet (it was interrupted): they go once the whole is known to
    // be readable; a whole that is not goes itself.
    const inside = (f: OpsFile, g: OpsFile) => g !== f && g.from <= f.from && g.to >= f.to;
    for (const whole of mine) {
      const parts = mine.filter((f) => inside(f, whole));
      if (!parts.length) continue;
      if (await this.readOps(whole)) for (const f of parts) await this.remote.remove(f.name);
      else {
        if (filesToRead(parts, whole.from - 1).at(-1)?.to === whole.to) await this.remote.remove(whole.name);
        return;
      }
    }
    const files = mine.filter((f) => !mine.some((g) => inside(f, g)));
    const tier = (f: OpsFile) => Math.floor(Math.log(f.to - f.from + 1) / Math.log(MERGE_FILES) + 1e-9);
    for (let n = 0; n + MERGE_FILES <= files.length; n++) {
      const run = files.slice(n, n + MERGE_FILES);
      if (run.some((f, k) => tier(f) !== tier(run[0]!) || (k > 0 && f.from !== run[k - 1]!.to + 1)) || run.reduce((s, f) => s + f.size, 0) > MERGE_BYTES) continue;
      const batches: Batch[] = [];
      for (const f of run) {
        const batch = await this.readOps(f);
        if (!batch) return;
        batches.push(batch);
      }
      const name = opsName(this.meta.device, run[0]!.from, run.at(-1)!.to);
      await this.remote.put(name, await sealJson(name, combineBatches(this.meta.device, batches), this.keys));
      // Read back before the parts go: until then nothing is only in one place.
      if (!(await this.readOps({ ...run[0]!, name }))) return;
      for (const f of run) await this.remote.remove(f.name);
      n += MERGE_FILES - 1;
    }
  }
}

const lineIds = async () => Object.values(await allBookmarks()).flat().map((b) => b.id);

const wordCount = async () => result((await main()).transaction('knowledge').objectStore('knowledge').count());

async function lastEvent(): Promise<number> {
  const cursor = await result((await main()).transaction('events').objectStore('events').openKeyCursor(null, 'prev'));
  return Number(cursor?.key ?? 0);
}

/** Log rows that came from devices this place does not know (it was synced elsewhere before) become this one's. */
async function adoptRows(owners: ReadonlySet<string>): Promise<void> {
  const tx = (await main()).transaction('events', 'readwrite');
  const req = tx.objectStore('events').openCursor();
  await new Promise<void>((resolve, reject) => {
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) return;
      const { dev, ...row } = cursor.value as { dev?: string };
      if (dev !== undefined && !owners.has(dev)) cursor.update(row);
      cursor.continue();
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/**
 * Starts over with the place this browser belongs to, under a new name. `merge`: the synced copy and this
 * browser's data are brought together; `replace`: this browser's data becomes everyone's.
 */
export async function rejoin(mode: 'merge' | 'replace'): Promise<void> {
  const meta = await loadMeta();
  await forgetState(true);
  await saveMeta(freshMeta(meta?.vault ?? '', { mode, done: [] }));
}
