/**
 * W53 (SUB-70, SUB-71): lines the learner fixed by hand, and the fixed track written out as a file.
 *
 * A fix is kept as an operation on the line it was made on (its start and its text as shown then),
 * never as a copy of the track: the track's own lines stay as they came, and the fixes are laid over
 * them wherever the title is played again, whichever copy of the track it is. An operation whose line
 * is not in the track (other cleanup options) is left out rather than applied to the wrong line. In another
 * file of the episode, with other times, a line is found by its words (W71, SUB-81).
 *
 * Fixes are kept per title in `storage.local` under `subtitleFixes`, next to the timing kept for the
 * same title (`timing`, lib/session.ts), and undone one at a time, last first.
 *
 * Pure apart from the storage helpers at the end, so the rules are unit-tested.
 */
import type { Cue } from '@mitaii/engine/view';
import { browser } from 'wxt/browser';

/** A line as it was shown when the fix was made: enough to find it again. */
export interface LineRef {
  startMs: number;
  text: string;
  /** W71 (SUB-81): the lines around it, which tell two lines with the same words apart in another file. */
  before?: string;
  after?: string;
}

export type FixOp =
  /** New text, start or end for a line (times on the subtitles' own clock). */
  | { kind: 'edit'; at: LineRef; text?: string; startMs?: number; endMs?: number; when: number }
  /** The line joined with the one after it. */
  | { kind: 'merge'; at: LineRef; next: LineRef; when: number }
  /** The line cut in two after `offset` characters of its text, the second part starting at `splitMs`. */
  | { kind: 'split'; at: LineRef; offset: number; splitMs: number; when: number };

/** A cue changed by a fix carries this mark (the transcript shows it). */
export type FixedCue = Cue & { fixed?: true };

export const FIXES_KEY = 'subtitleFixes';
/** Titles whose fixes are kept; the ones changed longest ago go first. */
export const MAX_TITLES = 400;

export interface TitleFixes {
  ops: FixOp[];
  updated: number;
}

const squash = (s: string) => s.replace(/\s+/g, ' ').trim();

/** The line an operation is about: the same start (to the millisecond) and the same words. */
export function findLine(cues: readonly Cue[], ref: LineRef): number {
  const text = squash(ref.text);
  let best = -1;
  for (let i = 0; i < cues.length; i++) {
    const c = cues[i]!;
    if (Math.abs(c.startMs - ref.startMs) <= 1 && squash(c.text) === text) return i;
    // A track read again with its times rounded differently (a few milliseconds) is the same line.
    if (best < 0 && Math.abs(c.startMs - ref.startMs) <= 20 && squash(c.text) === text) best = i;
  }
  return best;
}

/** W71 (SUB-81): what another release's copy of a line shares with it: the words, not the dots, dashes or line breaks. */
const wordsOf = (s: string) => s.normalize('NFKC').toLowerCase().replace(/<[^>]*>|\{\\[^}]*\}/g, '').replace(/[^\p{L}\p{M}\p{N}]+/gu, '');
/** A shorter line found once still has to be near its old time: “Ja.” is said often. */
const TELLING = 8;
const NEAR_MS = 60_000;

/**
 * W71 (SUB-81): the same line in another file of the episode, whatever its time there: the only one with these
 * words, or the only one with the same line before or after it. Undefined when that is not clear: no fix is better
 * than one on the wrong line.
 */
export function findElsewhere(cues: readonly Cue[], ref: LineRef): number {
  const words = wordsOf(ref.text);
  if (!words) return -1;
  const same = cues.flatMap((c, i) => (wordsOf(c.text) === words ? [i] : []));
  const beside = (i: number, by: -1 | 1, text: string | undefined) => Boolean(text && wordsOf(text)) && wordsOf(cues[i + by]?.text ?? '') === wordsOf(text!);
  if (same.length === 1) {
    const [i] = same as [number];
    return words.length >= TELLING || Math.abs(cues[i]!.startMs - ref.startMs) <= NEAR_MS || beside(i, -1, ref.before) || beside(i, 1, ref.after) ? i : -1;
  }
  for (const agree of [(i: number) => beside(i, -1, ref.before) && beside(i, 1, ref.after), (i: number) => beside(i, -1, ref.before) || beside(i, 1, ref.after)]) {
    const left = same.filter(agree);
    if (left.length === 1) return left[0]!;
    if (left.length) return -1;
  }
  return -1;
}

/** The fixed text, joined as the line's own language joins words: Japanese and Chinese without a space. */
export function joinTexts(a: string, b: string): string {
  const tight = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}、。，！？]$/u.test(a.trimEnd()) && /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(b.trimStart());
  return tight ? `${a.trimEnd()}${b.trimStart()}` : `${a.trimEnd()} ${b.trimStart()}`;
}

/** Where a split at `offset` falls in time: by the share of characters (spaces left out) before it. */
export function splitTime(cue: Pick<Cue, 'startMs' | 'endMs' | 'text'>, offset: number): number {
  const count = (s: string) => s.replace(/\s/g, '').length;
  const before = count(cue.text.slice(0, offset));
  const total = count(cue.text) || 1;
  return Math.round(cue.startMs + ((cue.endMs - cue.startMs) * before) / total);
}

/** Applies one operation; false when its line is not there (nothing changes then). */
function applyOne(cues: FixedCue[], op: FixOp): boolean {
  let i = findLine(cues, op.at);
  // W71 (SUB-81): another file of the episode has its own times: the words go over, the times stay the file's.
  const elsewhere = i < 0;
  if (elsewhere) i = findElsewhere(cues, op.at);
  if (i < 0) return false;
  const cue = cues[i]!;
  switch (op.kind) {
    case 'edit': {
      if (elsewhere && op.text === undefined) return false;
      const startMs = elsewhere ? cue.startMs : (op.startMs ?? cue.startMs);
      const endMs = elsewhere ? cue.endMs : (op.endMs ?? cue.endMs);
      if (!(endMs > startMs)) return false;
      const text = op.text ?? cue.text;
      if (!text.trim()) return false;
      // Word times belong to the old text; a new text has none.
      const { words: _words, ...rest } = cue;
      cues[i] = { ...(op.text !== undefined && op.text !== cue.text ? rest : cue), text, startMs, endMs, fixed: true };
      if (startMs !== cue.startMs) cues.sort((a, b) => a.startMs - b.startMs);
      return true;
    }
    case 'merge': {
      const next = cues[i + 1];
      if (!next || (elsewhere ? wordsOf(next.text) !== wordsOf(op.next.text) : next.startMs !== op.next.startMs || squash(next.text) !== squash(op.next.text))) return false;
      const words = cue.words && next.words ? [...cue.words, ...next.words] : undefined;
      cues.splice(i, 2, { ...cue, text: joinTexts(cue.text, next.text), endMs: Math.max(cue.endMs, next.endMs), ...(words ? { words } : { words: undefined }), fixed: true });
      if (!words) delete cues[i]!.words;
      return true;
    }
    case 'split': {
      // Only a line written the same has the same place to cut.
      if (elsewhere && cue.text !== op.at.text) return false;
      const splitMs = elsewhere ? splitTime(cue, op.offset) : op.splitMs;
      const first = cue.text.slice(0, op.offset).trim();
      const second = cue.text.slice(op.offset).trim();
      if (!first || !second || !(splitMs > cue.startMs && splitMs < cue.endMs)) return false;
      const { words, ...rest } = cue;
      const a: FixedCue = { ...rest, text: first, endMs: splitMs, fixed: true };
      const b: FixedCue = { ...rest, text: second, startMs: splitMs, fixed: true };
      if (words) {
        a.words = words.filter((w) => w.startMs < splitMs);
        b.words = words.filter((w) => w.startMs >= splitMs);
      }
      cues.splice(i, 1, a, b);
      return true;
    }
  }
}

export interface Applied {
  cues: FixedCue[];
  /** Operations applied, and ones whose line was not found. */
  applied: number;
  missing: number;
}

/** The track with the fixes laid over it, in the order they were made. The cues given are not changed. */
export function applyFixes(cues: readonly Cue[], ops: readonly FixOp[]): Applied {
  if (!ops.length) return { cues: cues as FixedCue[], applied: 0, missing: 0 };
  const out: FixedCue[] = cues.map((c) => ({ ...c }));
  let applied = 0;
  for (const op of ops) {
    if (applyOne(out, op)) applied++;
  }
  return { cues: out, applied, missing: ops.length - applied };
}

/** What a line is, as an operation remembers it; `cues` and its place in them add the lines around it. */
export function refOf(cue: Cue, cues: readonly Cue[] = [], index = -1): LineRef {
  const [before, after] = index < 0 ? [] : [cues[index - 1]?.text, cues[index + 1]?.text];
  return { startMs: cue.startMs, text: cue.text, ...(before && { before }), ...(after && { after }) };
}

// ------------------------------------------------------------------------------- SUB-71: export

/** Subtitle time → video time, as the overlay keeps it (`cueMs × ratio + offsetMs`). */
export interface ExportTiming {
  offsetMs: number;
  ratio: number;
}

function stamp(ms: number, comma: boolean): string {
  const t = Math.max(0, Math.round(ms));
  const h = Math.floor(t / 3_600_000);
  const m = Math.floor(t / 60_000) % 60;
  const s = Math.floor(t / 1000) % 60;
  const f = t % 1000;
  const two = (n: number) => String(n).padStart(2, '0');
  return `${two(h)}:${two(m)}:${two(s)}${comma ? ',' : '.'}${String(f).padStart(3, '0')}`;
}

/**
 * The track as a file for other players: SRT or WebVTT, with the timing the learner set (offset and
 * speed) built into every time, so it plays in sync without mitaii. Lines that would start before
 * the video do are clipped to 0; lines that end before it are left out.
 */
export function exportCues(cues: readonly Cue[], timing: ExportTiming, format: 'srt' | 'vtt'): string {
  const toVideo = (ms: number) => ms * (timing.ratio || 1) + timing.offsetMs;
  const lines = cues
    .map((c) => ({ start: toVideo(c.startMs), end: toVideo(c.endMs), text: c.text.replace(/\r/g, '').replace(/\n{2,}/g, '\n').trim(), speaker: c.speaker }))
    .filter((c) => c.end > 0 && c.text)
    .sort((a, b) => a.start - b.start);
  if (format === 'srt') {
    return lines.map((c, i) => `${i + 1}\n${stamp(c.start, true)} --> ${stamp(c.end, true)}\n${c.text}\n`).join('\n');
  }
  // In WebVTT a blank line inside the text would end the cue, and "-->" may not appear in it.
  const vtt = (text: string) => text.replace(/-->/g, '→').replace(/&/g, '&amp;').replace(/</g, '&lt;');
  return `WEBVTT\n\n${lines.map((c) => `${stamp(c.start, false)} --> ${stamp(c.end, false)}\n${c.speaker ? `<v ${vtt(c.speaker)}>` : ''}${vtt(c.text)}\n`).join('\n')}`;
}

/** A file name for the export: the title, the language, the format. */
export function exportName(title: string, lang: string, format: 'srt' | 'vtt'): string {
  const base = title.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'subtitles';
  return `${base}.${lang}.${format}`;
}

// ------------------------------------------------------------------------------- storage

type Stored = Record<string, TitleFixes>;

export async function loadFixes(titleKey: string): Promise<FixOp[]> {
  const stored = (await browser.storage.local.get(FIXES_KEY))[FIXES_KEY] as Stored | undefined;
  return stored?.[titleKey]?.ops ?? [];
}

/** Keeps a title's fixes (none: forgets the title); the titles changed longest ago go beyond `MAX_TITLES`. */
export async function saveFixes(titleKey: string, ops: FixOp[], at = Date.now()): Promise<void> {
  const stored = { ...(((await browser.storage.local.get(FIXES_KEY))[FIXES_KEY] as Stored | undefined) ?? {}) };
  if (ops.length) stored[titleKey] = { ops, updated: at };
  else delete stored[titleKey];
  const keys = Object.keys(stored);
  if (keys.length > MAX_TITLES) {
    for (const key of keys.sort((a, b) => stored[a]!.updated - stored[b]!.updated).slice(0, keys.length - MAX_TITLES)) delete stored[key];
  }
  await browser.storage.local.set({ [FIXES_KEY]: stored });
}

/** Every title's fixes, for backups (lib/portability/snapshot.ts). */
export async function dumpFixes(): Promise<Stored> {
  return ((await browser.storage.local.get(FIXES_KEY))[FIXES_KEY] as Stored | undefined) ?? {};
}

/** Puts back the fixes of a backup in place of today's; returns how many titles came back. */
export async function restoreFixes(data: unknown): Promise<number> {
  const stored: Stored = {};
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    for (const [key, value] of Object.entries(data as Record<string, unknown>)) {
      const t = value as Partial<TitleFixes> | null;
      if (t && Array.isArray(t.ops) && t.ops.length) stored[key] = { ops: t.ops as FixOp[], updated: Number(t.updated) || 0 };
    }
  }
  await browser.storage.local.set({ [FIXES_KEY]: stored });
  return Object.keys(stored).length;
}
