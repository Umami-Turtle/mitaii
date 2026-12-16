/**
 * Reading burned-in subtitles ahead of playback (W39, SUB-44), reading side: runs next to the live
 * reading (live.ts `PictureReading`) and fills it in before playback gets there, so a line is on
 * screen the moment it appears. Where it cannot run, or falls behind, the live reading does the work
 * as before (docs/burned-in-subtitles.md, section 11).
 *
 * Where the hidden copy comes from:
 * - **Media Source Extensions** (YouTube, Bilibili, most streaming players: a `blob:` source made
 *   from a `MediaSource` in the page): the page-world half (page.ts) copies the site's own pieces
 *   into a hidden video. The copy reaches as far as the site has buffered.
 * - **A plain file** (`<video src=…>`, the player page's own files): a second, hidden `<video>` on the
 *   same address, here. It can read the whole file.
 * Protected video (media keys) is never copied.
 *
 * Each picture of a line (one per line) goes to the recogniser (`ocr:read`, as live reading does);
 * the cues and the stretch read go to the live track (`AheadTarget.addAhead`).
 */
import { bandFromLines } from '../band.ts';
import { canvasGrabber, type PackedPixels } from '../sampler.ts';
import type { OcrBandChoice } from '../settings.ts';
import { cleanLines } from '../text/index.ts';
import type { AheadTarget, OcrLine, Rect } from '../types.ts';
import { AHEAD_FROM_PAGE, readDetail, sendToPage, type FromPage } from './bridge.ts';
import { textSimilarity } from '../cues.ts';
import { AHEAD_SURE } from './handover.ts';
import { AHEAD_SAME, AheadCollector } from './collector.ts';
import { scaledEncoder } from './picture.ts';
import { AheadEngine, ENGINE_DEFAULTS, type EngineStats, type FromEngine, type ToEngine, type WireSegment } from './engine.ts';
import { battery, loadAheadSettings, type AheadSettings } from './settings.ts';
import { AHEAD_KEEP, EARLY_KEEP } from './tee.ts';

/**
 * How far ahead of the playhead to read, in seconds. W41: 120 (was 300): far enough to never be
 * caught up with, while video that may never be watched costs nothing yet.
 */
export const AHEAD_WINDOW = 120;
/**
 * W41: the recogniser is shared with live reading, which reads where reading ahead missed a line and
 * must not wait behind it: reading ahead lets live reads go first, and reading this far ahead of
 * the playhead or more, it rests between its own reads twice as long as each took (at most a third
 * of the recogniser's time); nearer, it reads as fast as it can.
 */
export const AHEAD_EASY = 30;
/**
 * W41: a line that lasts is pictured again every second (engine.ts `AHEAD_RECHECK`); such a picture
 * is read while they turn out useful in this video (one of the last `CONT_SEEN` read differently
 * from the picture before: lines that change under a busy drawn picture), else one in `CONT_EVERY`.
 */
const CONT_SEEN = 12;
const CONT_EVERY = 3;
/** W41: nearer the playhead than this (seconds), such a picture is not read: getting ahead comes first. */
const CONT_NEAR = 10;
/**
 * W41: a picture whose line appears sooner than its read would end (the recent time a read took,
 * plus this margin in seconds) is not read: live reading reads that line (the stretch is not counted
 * as read ahead), and the recogniser is not kept busy for nothing.
 */
const LATE_MARGIN = 0.2;
/** How long reading ahead waits at most for live reading to finish its reads (ms). */
const YIELD_MS = 3000;
/** How long to wait for the page-world half to answer. */
const PAGE_TIMEOUT_MS = 1500;
const TICK_MS = 500;

export type AheadPath = 'page' | 'copy' | 'none';

export interface AheadStatus {
  path: AheadPath;
  /** Why it is not reading ahead (when `path` is 'none' or it stopped). */
  why?: string;
  engine?: EngineStats;
  /** Pictures read, cues handed on, seconds of video accounted for. */
  read: number;
  cues: number;
  seconds: number;
  ocrMs: number;
  /** W41: pictures left unread because their line would show before the read ended. */
  late?: number;
  mime?: string;
  /**
   * For diagnosis (the e2e check prints them), the last 40 of each: stretches handed on with the cues
   * in them, and pictures read with their frames. Times and lengths only: this status is mirrored
   * into the page, which must not learn the text from it.
   */
  spans?: string[];
  reads?: string[];
}

const DIAGNOSTICS = 40;
function note(list: string[] | undefined, entry: string): string[] {
  const out = list ?? [];
  out.push(entry);
  if (out.length > DIAGNOSTICS) out.splice(0, out.length - DIAGNOSTICS);
  return out;
}

export interface AheadDeps {
  video: HTMLVideoElement;
  target: AheadTarget;
  band: OcrBandChoice;
  recognize: (jpeg: string) => Promise<OcrLine[]>;
  /**
   * W41: reads raw rows with their boxes, without the detector (live reading's `readPixels`). With
   * it the copy sends the rows its mask shows instead of a JPEG where it can (engine.ts `rowsOf`).
   */
  readPixels?: (read: { pixels: PackedPixels; lines: Rect[] }) => Promise<OcrLine[]>;
  /**
   * W41: the subtitles' language. With it, what is read is cleaned up as live reading does (W40's
   * lib/ocr/text: a logo or banner off to the side and rows in another language set aside).
   */
  lang?: string;
  /** For tests. */
  settings?: () => Promise<AheadSettings>;
  window?: number;
}

/**
 * Tells the page-world half of this tab how much of the stream to keep: what it kept so far is
 * dropped when reading ahead will not be used here (`wanted` false), so a tab that never reads the
 * picture keeps nothing.
 */
export async function armAhead(doc: Document, wanted: boolean, settings: () => Promise<AheadSettings> = loadAheadSettings): Promise<void> {
  const on = wanted && (await settings().catch(() => undefined))?.enabled !== false;
  sendToPage(doc, { type: 'keep', bytes: on ? Math.max(EARLY_KEEP, AHEAD_KEEP) : 0 });
}

const isExtensionPage = (doc: Document) => /^(chrome|moz)-extension:$/.test(doc.location?.protocol ?? '');

/** A link to an engine: in the page world (page.ts) or here (a copy of a plain file). */
interface EngineLink {
  send(message: ToEngine): void;
  close(): void;
}

export class AheadReading {
  readonly status: AheadStatus = { path: 'none', read: 0, cues: 0, seconds: 0, ocrMs: 0 };
  private stopped = false;
  private link: EngineLink | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;
  private queue: (FromEngine & { type: 'segment' | 'jump' })[] = [];
  private working = false;
  private collector: AheadCollector<WireSegment>;
  private src = '';
  private bandSamples: OcrLine[][] = [];
  private bandShare: Rect | undefined;
  private readonly doc: Document;
  private readonly onSource = () => this.sourceChanged();
  private batteryOff: (() => void) | undefined;
  /** The run the last stretch belonged to, and the seconds read before it. */
  private runSeen = { start: NaN, done: 0 };
  /**
   * W41, for measuring (packages/e2e/ocr-bench.mjs reads it in Chromium; never shown to the page):
   * the last pictures read, with what was read and what was kept, and the stretches handed on.
   */
  readonly readLog: { start: number; end: number; frames: number; read: OcrLine[]; text: string }[] = [];
  readonly handedLog: { start: number; end: number; cues: { start: number; end: number; text: string; score: number }[] }[] = [];

  constructor(private readonly deps: AheadDeps) {
    this.doc = deps.video.ownerDocument;
    this.collector = this.newCollector();
  }

  private newCollector(): AheadCollector<WireSegment> {
    return new AheadCollector<WireSegment>(
      (picture) => this.read(picture),
      { interval: ENGINE_DEFAULTS.step },
      (cues, covered) => {
        if (this.stopped) return;
        this.status.cues += cues.length;
        this.status.spans = note(this.status.spans, `${covered.start.toFixed(1)}-${covered.end.toFixed(1)}:${cues.map((c) => `${c.start.toFixed(2)}-${c.end.toFixed(2)}/${[...c.text].length}`).join(',')}`);
        if (covered.start !== this.runSeen.start) this.runSeen = { start: covered.start, done: this.status.seconds };
        this.status.seconds = this.runSeen.done + Math.max(0, covered.end - covered.start);
        this.handedLog.push({ ...covered, cues: cues.map((c) => ({ ...c })) });
        if (this.handedLog.length > 400) this.handedLog.splice(0, this.handedLog.length - 400);
        this.deps.target.addAhead(cues, covered);
      },
    );
  }

  async start(): Promise<void> {
    const settings = await (this.deps.settings ?? loadAheadSettings)().catch(() => undefined);
    if (this.stopped) return;
    if (!settings?.enabled) return this.idle('off');
    if (this.deps.video.mediaKeys) return this.idle('protected');
    if (!settings.onBattery) {
      const b = await battery();
      if (b) {
        const change = () => {
          if (this.stopped) return;
          if (b.charging) void this.open();
          else this.close('battery');
        };
        b.addEventListener('chargingchange', change);
        this.batteryOff = () => b.removeEventListener('chargingchange', change);
        if (!b.charging) return this.idle('battery');
      }
    }
    this.deps.video.addEventListener('loadstart', this.onSource);
    this.deps.video.addEventListener('emptied', this.onSource);
    await this.open();
  }

  stop(): void {
    if (this.stopped) return;
    this.close('stopped');
    this.stopped = true;
    this.deps.video.removeEventListener('loadstart', this.onSource);
    this.deps.video.removeEventListener('emptied', this.onSource);
    this.batteryOff?.();
  }

  private idle(why: string): void {
    this.status.path = 'none';
    this.status.why = why;
    sendToPage(this.doc, { type: 'status', status: this.status });
  }

  private sourceChanged(): void {
    const src = this.deps.video.currentSrc || this.deps.video.src;
    if (this.stopped || src === this.src) return;
    this.close('source changed');
    // The new source's pieces start coming now; open a moment later, once it has some.
    setTimeout(() => void this.open(), 1000);
  }

  private close(why: string): void {
    if (this.timer !== undefined) clearInterval(this.timer);
    this.timer = undefined;
    this.link?.close();
    this.link = undefined;
    this.queue = [];
    this.collector.endRun();
    this.collector = this.newCollector();
    this.idle(why);
  }

  private async open(): Promise<void> {
    if (this.stopped || this.link) return;
    const video = this.deps.video;
    if (video.mediaKeys) return this.idle('protected');
    const src = video.currentSrc || video.src;
    if (!src) return this.idle('no source');
    this.src = src;
    let link: EngineLink | undefined;
    if (src.startsWith('blob:') && !isExtensionPage(this.doc)) {
      const answer = await this.openPage(src);
      if (this.stopped || this.src !== src) return;
      if (answer.type === 'opened') {
        link = answer.link;
        this.status.path = 'page';
        this.status.mime = answer.mime;
      } else if (answer.why !== 'not-mse') return this.idle(`page: ${answer.why}`);
    }
    if (!link) {
      if (src.startsWith('mediasource:') || src.startsWith('mediastream:')) return this.idle('stream');
      link = this.openCopy(src);
      this.status.path = 'copy';
    }
    this.link = link;
    this.status.why = undefined;
    this.timer = setInterval(() => this.tick(), TICK_MS);
    this.tick();
  }

  /** Asks the page-world half for a copy of the site's stream. */
  private openPage(src: string): Promise<{ type: 'opened'; link: EngineLink; mime: string } | { type: 'unavailable'; why: string }> {
    const id = `a${Math.random().toString(36).slice(2)}`;
    return new Promise((resolve) => {
      let settled = false;
      const listener = (event: Event) => {
        const m = readDetail<FromPage>(event);
        if (!m || m.id !== id) return;
        if (m.type === 'opened' && !settled) {
          settled = true;
          resolve({
            type: 'opened',
            mime: m.mime,
            link: {
              send: (message) => sendToPage(this.doc, { type: 'engine', id, message }),
              close: () => {
                sendToPage(this.doc, { type: 'engine', id, message: { type: 'stop' } });
                this.doc.removeEventListener(AHEAD_FROM_PAGE, listener);
              },
            },
          });
        } else if (m.type === 'unavailable' && !settled) {
          settled = true;
          this.doc.removeEventListener(AHEAD_FROM_PAGE, listener);
          resolve({ type: 'unavailable', why: m.why });
        } else if (m.type === 'engine') this.fromEngine(m.message);
      };
      this.doc.addEventListener(AHEAD_FROM_PAGE, listener);
      sendToPage(this.doc, { type: 'open', id, src, options: { band: this.deps.band, pixels: !!this.deps.readPixels } });
      setTimeout(() => {
        if (settled) return;
        settled = true;
        this.doc.removeEventListener(AHEAD_FROM_PAGE, listener);
        // No page-world half here (an extension page, a site mitaii is not on): a copy of the file.
        resolve({ type: 'unavailable', why: 'not-mse' });
      }, PAGE_TIMEOUT_MS);
    });
  }

  /** A hidden second video on the same address, read here. */
  private openCopy(src: string): EngineLink {
    const main = this.deps.video;
    const copy = this.doc.createElement('video');
    copy.muted = true;
    copy.playsInline = true;
    copy.preload = 'auto';
    if (main.crossOrigin !== null) copy.crossOrigin = main.crossOrigin;
    copy.src = src;
    const engine = new AheadEngine(
      {
        video: copy,
        grabber: canvasGrabber(copy, 960, this.doc),
        available: () => {
          const d = copy.duration;
          return Number.isFinite(d) && d > 0 ? [{ start: 0, end: d }] : [];
        },
        send: (message) => this.fromEngine(message),
        encodeScaled: scaledEncoder(this.doc), // W41
      },
      { band: this.deps.band, pixels: !!this.deps.readPixels },
    );
    const report = setInterval(() => engine.report(), 2000);
    return {
      send: (message) => engine.handle(message),
      close: () => {
        clearInterval(report);
        engine.stop();
        copy.removeAttribute('src');
        copy.load();
      },
    };
  }

  private ticks = 0;

  private tick(): void {
    const link = this.link;
    if (!link || this.stopped) return;
    if (this.ticks++ % 4 === 0) sendToPage(this.doc, { type: 'status', status: this.status });
    const state = this.deps.target.aheadState();
    if (state.stopped) return this.stop();
    const band = state.band ?? this.bandShare;
    link.send({ type: 'state', now: this.deps.video.currentTime, covered: [...state.covered], window: this.deps.window ?? AHEAD_WINDOW, paused: this.deps.video.paused, ...(band ? { band } : {}) });
  }

  private fromEngine(message: FromEngine): void {
    if (this.stopped) return;
    if (message.type === 'stats') {
      this.status.engine = message.stats;
      return;
    }
    if (message.type === 'failed') {
      this.close(`copy: ${message.why}${message.detail ? ` ${message.detail}` : ''}`);
      return;
    }
    this.queue.push(message);
    void this.work();
  }

  /** Reads the pictures in order, one at a time; a jump ends the run of cues. */
  private async work(): Promise<void> {
    if (this.working) return;
    this.working = true;
    try {
      while (this.queue.length && !this.stopped) {
        const item = this.queue.shift()!;
        if (item.type === 'jump') {
          this.collector.endRun();
          continue;
        }
        const segment = item.segment;
        const collector = this.collector;
        // A picture: a JPEG for the detector, or (W41) raw rows with their boxes.
        const pictured = segment.jpeg !== undefined || segment.pixels !== undefined;
        const lead = segment.start - this.deps.video.currentTime;
        if (pictured && !this.deps.video.paused && lead < this.readSeconds() + LATE_MARGIN) {
          this.status.late = (this.status.late ?? 0) + 1;
          collector.endRun();
          this.link?.send({ type: 'ack' });
          continue;
        }
        if (pictured && segment.cont && (lead < CONT_NEAR || !this.contWorth())) {
          await collector.add({ ...segment, repeat: true });
          this.link?.send({ type: 'ack' });
          continue;
        }
        const easy = pictured && lead >= AHEAD_EASY;
        if (pictured) await this.yieldToLive();
        const r0 = performance.now();
        const before = collector.lastText;
        try {
          await collector.add({ ...segment, ...(pictured ? { image: segment } : {}) });
          if (pictured && segment.cont) this.contSeen(textSimilarity(before, collector.lastText) < AHEAD_SAME);
          // Far ahead, at most a third of the recogniser's time (live reading must not wait for it).
          if (easy) await sleep(Math.min(1500, 2 * (performance.now() - r0)));
        } catch {
          // The recogniser failed for this picture: the live reading will read that stretch.
          collector.endRun();
        }
        if (pictured) this.link?.send({ type: 'ack' });
      }
    } finally {
      this.working = false;
    }
  }

  /** W41: how long a read has been taking lately, in seconds (0.3 before the first). */
  private readSeconds(): number {
    const { read, ocrMs } = this.collector.stats;
    return read ? ocrMs / read / 1000 : 0.3;
  }

  /** W41: whether a picture taken because the line lasted is worth reading (`CONT_SEEN`). */
  private contLog: boolean[] = [];
  private contSkipped = 0;
  private contWorth(): boolean {
    if (this.contLog.length < CONT_SEEN / 2 || this.contLog.includes(true)) return true;
    return ++this.contSkipped % CONT_EVERY === 0;
  }

  private contSeen(differed: boolean): void {
    this.contLog.push(differed);
    if (this.contLog.length > CONT_SEEN) this.contLog.shift();
  }

  /** W41: waits while live reading has reads under way (at most `YIELD_MS`). */
  private async yieldToLive(): Promise<void> {
    const until = performance.now() + YIELD_MS;
    while (!this.stopped && this.deps.target.aheadState().busy && performance.now() < until) await sleep(40);
  }

  private async read(segment: WireSegment): Promise<OcrLine[]> {
    const t0 = performance.now();
    const read = withoutDoubles(withoutLogo(await this.recognise(segment), segment.logo));
    // W41: as live reading does (live.ts `read`), with the band's width in the picture's pixels, so a
    // channel's mark or a banner at the side ("复数 第一人称" beside every line of the owner's test
    // video) is not kept as a row of the line.
    const lang = this.deps.lang;
    // W41: and a line read unsurely is no line: on Bilibili's ep32374 the lines over a near-white
    // table were read as garbage at 0.59–0.79 (lines read right are 0.83 and up), and live reading
    // reads there instead (handover.ts).
    const cleaned = lang ? cleanLines(read, lang, segment.rect?.width ? { width: segment.rect.width } : {}) : read;
    const lines = cleaned.filter((l) => l.score >= AHEAD_SURE);
    this.readLog.push({ start: segment.start, end: segment.end, frames: segment.times.length, read, text: lines.map((l) => l.text).join('\n') });
    if (this.readLog.length > 400) this.readLog.splice(0, this.readLog.length - 400);
    this.status.reads = note(this.status.reads, `${segment.start.toFixed(2)}-${segment.end.toFixed(2)}[${segment.times.length}] ${lines.map((l) => [...l.text].length).join('+')} chars`);
    this.status.read++;
    this.status.ocrMs += performance.now() - t0;
    this.learnBand(lines, segment);
    return lines;
  }

  /** W41: the picture's lines, in its pixels: raw rows with their boxes, or the JPEG through the detector. */
  private async recognise(segment: WireSegment): Promise<OcrLine[]> {
    const { pixels, lines, offset } = segment;
    if (!pixels || !lines || !this.deps.readPixels) return segment.jpeg ? this.deps.recognize(segment.jpeg) : [];
    const read = await this.deps.readPixels({ pixels, lines });
    const dx = offset?.x ?? 0;
    const dy = offset?.y ?? 0;
    return read.map((l) => ({ ...l, box: { ...l.box, x: l.box.x + dx, y: l.box.y + dy } }));
  }

  /** Until the band is known, narrows it from the confident lines read (as live reading does). */
  private learnBand(lines: OcrLine[], segment: WireSegment): void {
    if (this.deps.band !== 'auto' || this.bandShare || this.deps.target.aheadState().band || !segment.rect || !segment.frameWidth || !segment.frameHeight) return;
    const rect = segment.rect;
    const placed = lines.filter((l) => l.text.trim() && l.score >= 0.8).map((l) => ({ ...l, box: { ...l.box, x: l.box.x + rect.x, y: l.box.y + rect.y } }));
    if (!placed.length) return;
    this.bandSamples.push(placed);
    if (this.bandSamples.length < 12) return;
    const w = segment.frameWidth;
    const h = segment.frameHeight;
    const found = bandFromLines(this.bandSamples, { x: 0, y: 0, width: w, height: h }, w);
    this.bandShare = { x: found.x / w, y: found.y / h, width: found.width / w, height: found.height / h };
    this.bandSamples = [];
  }
}

const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/** The lines read outside a logo's place (a channel's mark in the band is not part of the line). */
export function withoutLogo(lines: OcrLine[], logo: Rect | undefined): OcrLine[] {
  if (!logo) return lines;
  return lines.filter((l) => {
    const cx = l.box.x + l.box.width / 2;
    const cy = l.box.y + l.box.height / 2;
    return !(cx >= logo.x && cx <= logo.x + logo.width && cy >= logo.y && cy <= logo.y + logo.height);
  });
}

/**
 * W41: one line read twice from two boxes of the mask that overlap (a line's letters and their
 * outline, as two rows): the longer reading is kept (the surer when alike). On the benchmark clip
 * (`ocr-bench.mjs --video fixture`, Firefox) "我忘了。" showed as "我忘了\n我忘了。".
 */
export function withoutDoubles(lines: OcrLine[]): OcrLine[] {
  const overlap = (a: Rect, b: Rect) => {
    const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
    const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
    return w > 0.5 * Math.min(a.width, b.width) && h > 0.5 * Math.min(a.height, b.height);
  };
  const better = (a: OcrLine, b: OcrLine) => [...a.text].length > [...b.text].length || ([...a.text].length === [...b.text].length && a.score > b.score);
  return lines.filter((l, i) => !lines.some((o, j) => j !== i && overlap(l.box, o.box) && (better(o, l) || (!better(l, o) && j < i))));
}

/** Starts reading ahead next to a live reading; returns how to stop it. */
export function startAhead(deps: AheadDeps): { stop: () => void; status: AheadStatus } {
  const reading = new AheadReading(deps);
  void reading.start();
  (globalThis as { __mitaiiAhead?: AheadReading }).__mitaiiAhead = reading;
  return { stop: () => reading.stop(), status: reading.status };
}
