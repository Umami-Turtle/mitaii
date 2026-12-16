/**
 * Reading ahead, page-world half (W39): the hook on the site's media pieces (tee.ts) is installed at
 * document start; when the reading side asks, a hidden copy of the playing video is built from them
 * (replica.ts) and read ahead (engine.ts). Only pictures of subtitle lines (small JPEGs) and timings
 * go back to the extension.
 *
 * Started from the page-world content scripts (`entrypoints/youtube-main.content.ts`,
 * `entrypoints/generic-main.content.ts`).
 */
import { canvasGrabber } from '../sampler.ts';
import { AHEAD_TO_PAGE, readDetail, sendFromPage, type ToPage } from './bridge.ts';
import { AheadEngine } from './engine.ts';
import { scaledEncoder } from './picture.ts';
import { Replica } from './replica.ts';
import { AHEAD_KEEP, EARLY_KEEP, installTee, type Tee } from './tee.ts';

interface Running {
  engine: AheadEngine;
  replica: Replica;
  timer: ReturnType<typeof setInterval>;
}

const INSTALLED = Symbol.for('mitaii.ahead.page');
/** How long a new video's pieces are kept while the extension has not said it reads ahead here. */
export const UNANSWERED_MS = 30_000;

/** Installs the hook and the listener; idempotent. Returns the hook (undefined without MSE). */
export function installAheadPage(win: Window & typeof globalThis = window): Tee | undefined {
  const holder = win as unknown as Record<symbol, Tee | undefined>;
  if (holder[INSTALLED]) return holder[INSTALLED];
  const tee = installTee(win);
  holder[INSTALLED] = tee;
  const doc = win.document;
  const running = new Map<string, Running>();

  function close(id: string): void {
    const r = running.get(id);
    if (!r) return;
    running.delete(id);
    clearInterval(r.timer);
    r.engine.stop();
    r.replica.stop();
  }

  function open(id: string, src: string, options: Extract<ToPage, { type: 'open' }>['options']): void {
    close(id);
    if (!tee) return sendFromPage(doc, { type: 'unavailable', id, why: 'no-api' });
    const source = tee.sourceFor(src);
    if (!source) return sendFromPage(doc, { type: 'unavailable', id, why: 'not-mse' });
    const buffer = [...source.video].reverse().find((b) => b.ops.length) ?? source.video[source.video.length - 1];
    if (!buffer) return sendFromPage(doc, { type: 'unavailable', id, why: 'no-video' });
    if (buffer.encrypted) return sendFromPage(doc, { type: 'unavailable', id, why: 'protected' });
    // Reading ahead is wanted: keep more of the stream from now on.
    tee.setKeepBytes(Math.max(tee.keepBytes, AHEAD_KEEP));
    const replica = new Replica(source, buffer, tee, doc);
    const engine = new AheadEngine(
      {
        video: replica.video,
        grabber: canvasGrabber(replica.video, 960, doc),
        available: () => replica.buffered(),
        send: (message) => sendFromPage(doc, { type: 'engine', id, message }),
        trimBefore: (time) => replica.trimBefore(time),
        describe: () => ({ ...replica.stats, log: buffer.ops.length, logBytes: buffer.bytes, seen: buffer.seen, mime: buffer.mime }),
        encodeScaled: scaledEncoder(doc), // W41
      },
      options,
    );
    const timer = setInterval(() => {
      if (!replica.alive) return close(id);
      engine.report();
    }, 2000);
    running.set(id, { engine, replica, timer });
    sendFromPage(doc, { type: 'opened', id, mime: buffer.mime });
  }

  // Until the extension says whether this tab reads ahead, a little of each new video is kept; with
  // no word within `UNANSWERED_MS` (mitaii is not on for this site), nothing is.
  let answered = false;
  let unanswered: ReturnType<typeof setTimeout> | undefined;
  if (tee) {
    tee.onVideoBuffer = () => {
      if (answered) return;
      if (tee.keepBytes <= 0) tee.setKeepBytes(EARLY_KEEP);
      clearTimeout(unanswered);
      unanswered = setTimeout(() => !answered && tee.setKeepBytes(0), UNANSWERED_MS);
    };
  }

  doc.addEventListener(AHEAD_TO_PAGE, (event) => {
    const message = readDetail<ToPage>(event);
    if (!message) return;
    if (message.type === 'keep') {
      answered = message.bytes > 0;
      clearTimeout(unanswered);
      tee?.setKeepBytes(message.bytes);
      if (message.bytes <= 0) for (const id of [...running.keys()]) close(id);
    } else if (message.type === 'status') (win as unknown as { __mitaiiAheadStatus?: unknown }).__mitaiiAheadStatus = message.status;
    else if (message.type === 'open') open(message.id, message.src, message.options);
    else if (message.type === 'engine') {
      if (message.message.type === 'stop') close(message.id);
      else running.get(message.id)?.engine.handle(message.message);
    }
  });
  return tee;
}
