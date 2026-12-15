/**
 * How the background reaches the page the voices run in (lib/tts/host.ts):
 *
 * - Chromium: the offscreen document, shared with tab-sound recording (lib/capture/tab-audio.ts),
 *   created if it is not open yet, and asked by message.
 * - Firefox: there is no offscreen API, but the background is a page: it loads the same document
 *   in a hidden frame and calls the host on the frame's window directly.
 */
import { browser } from 'wxt/browser';
import type { HostApi, HostMessage, HostReply } from './host.ts';

const OFFSCREEN_PATH = '/offscreen.html';

interface ChromeOffscreen {
  offscreen?: { createDocument(options: { url: string; reasons: string[]; justification: string }): Promise<void>; closeDocument?(): Promise<void> };
  runtime: { getContexts?(filter: { contextTypes: string[] }): Promise<unknown[]> };
}

const chromeApis = (): ChromeOffscreen | undefined => (globalThis as { chrome?: ChromeOffscreen }).chrome;

let creating: Promise<void> | undefined;

async function ensureOffscreen(apis: ChromeOffscreen): Promise<void> {
  const existing = await apis.runtime.getContexts?.({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
  if (existing?.length) return;
  // One offscreen document per extension: it also records tab sound, so it says both reasons.
  creating ??= apis
    .offscreen!.createDocument({
      url: OFFSCREEN_PATH,
      reasons: ['WORKERS', 'USER_MEDIA'],
      justification: 'Runs the built-in computer voice that says words aloud, reads subtitles that are part of the video picture, and records the sound of the line you save as a flashcard on protected video sites.',
    })
    .catch((error: unknown) => {
      // Created meanwhile by tab-sound recording: fine.
      if (!String(error).includes('Only a single offscreen')) throw error;
    })
    .finally(() => (creating = undefined));
  await creating;
}

let frame: Promise<HostApi> | undefined;
let frameElement: HTMLIFrameElement | undefined;

/** Firefox: the host in a hidden frame of the background page. */
function frameHost(doc: Document): Promise<HostApi> {
  frame ??= new Promise<HostApi>((resolve, reject) => {
    const iframe = doc.createElement('iframe');
    frameElement = iframe;
    iframe.hidden = true;
    iframe.src = browser.runtime.getURL(OFFSCREEN_PATH as '/offscreen.html');
    const started = Date.now();
    const look = () => {
      const api = (iframe.contentWindow as (Window & { mitaiiTtsHost?: HostApi }) | null)?.mitaiiTtsHost;
      if (api) resolve(api);
      else if (Date.now() - started > 15_000) reject(new Error('the voice page did not start'));
      else setTimeout(look, 50);
    };
    iframe.addEventListener('load', look, { once: true });
    (doc.body ?? doc.documentElement).append(iframe);
  });
  frame.catch(() => (frame = undefined));
  return frame;
}

/** Calls to the host under way, and when the last one started: the host is not closed under them. */
let inFlight = 0;
let lastCall = 0;
/** How long after a call the host stays open whatever it says (ms). */
const QUIET_MS = 5_000;

// W31: other hosts that live in the same page (the subtitle reader, lib/ocr/host.ts).
const pageUsers: (() => Promise<boolean>)[] = [];

/** Another host in this page says whether it still holds something: the page is not closed while one does. */
export function addPageUser(busy: () => Promise<boolean>): void {
  pageUsers.push(busy);
}

/** The hidden frame's window (Firefox), when it is open. */
export function hostFrameWindow(): Window | undefined {
  return frameElement?.contentWindow ?? undefined;
}

/** Whether the page is open now, without opening it. */
export async function hostPageOpen(apis: ChromeOffscreen | undefined = chromeApis()): Promise<boolean> {
  if (apis?.offscreen?.createDocument) return Boolean((await apis.runtime.getContexts?.({ contextTypes: ['OFFSCREEN_DOCUMENT'] }))?.length);
  return Boolean(frameElement);
}

/**
 * Calls another host living in the voices' page (W31: the subtitle reader): by message in Chromium,
 * on the hidden frame's window under `global` in Firefox. Opens the page if needed and counts as a use.
 */
export async function callPageHost<R>(message: { type: string }, global: string): Promise<R> {
  inFlight++;
  lastCall = Date.now();
  try {
    return (await sendToHost(message, global)) as R;
  } finally {
    inFlight--;
  }
}

/** Sends a message to the voice host and returns its reply. */
export async function callHost(message: HostMessage): Promise<HostReply> {
  // Unloading a voice (Remove) is no use of the page: it may close right after.
  if (message.type === 'ttsHost:forget') return sendToHost(message);
  inFlight++;
  lastCall = Date.now();
  try {
    return await sendToHost(message);
  } finally {
    inFlight--;
  }
}

/**
 * Closes the page the voices run in, once it says no voice is loaded (lib/tts/runtime.ts `onEmpty`),
 * to give back the memory a voice took: Chromium's offscreen document, unless it is recording a
 * tab's sound; Firefox's hidden frame. The next word opens it again. Resolves to whether it closed.
 */
export async function closeHost(apis: ChromeOffscreen | undefined = chromeApis(), now = Date.now()): Promise<boolean> {
  if (inFlight > 0) return false;
  if (now - lastCall < QUIET_MS) {
    // Used a moment ago: asked again once the quiet time is over, unless the page is used meanwhile
    // (then a voice is loaded, and its own unloading asks again).
    const seen = lastCall;
    setTimeout(() => void (lastCall === seen && closeHost(apis).catch(() => false)), QUIET_MS - (now - lastCall) + 50);
    return false;
  }
  for (const busy of pageUsers) if (await busy().catch(() => false)) return false;
  if (apis?.offscreen?.createDocument) {
    if (!(await apis.runtime.getContexts?.({ contextTypes: ['OFFSCREEN_DOCUMENT'] }))?.length || !apis.offscreen.closeDocument) return false;
    // The same document records tab sound (lib/capture/tab-audio.ts): left open while it does.
    const recording = (await browser.runtime.sendMessage({ type: 'captureOffscreen:status' }).catch(() => undefined)) as { tabId?: number } | undefined;
    if (recording?.tabId != null) return false;
    await apis.offscreen.closeDocument();
    return true;
  }
  if (!frameElement) return false;
  frameElement.remove();
  frameElement = undefined;
  frame = undefined;
  return true;
}

async function sendToHost(message: HostMessage | { type: string }, global = 'mitaiiTtsHost'): Promise<HostReply> {
  const apis = chromeApis();
  if (apis?.offscreen?.createDocument) {
    for (let attempt = 0; ; attempt++) {
      // Again on every attempt: the document may have been closed meanwhile (closeHost).
      await ensureOffscreen(apis);
      try {
        const reply = (await browser.runtime.sendMessage(message)) as HostReply | undefined;
        if (reply) return reply;
      } catch (error) {
        if (attempt >= 2) throw error;
      }
      if (attempt >= 2) throw new Error('the voice page did not answer');
      // The document was just created and is still starting.
      await new Promise((r) => setTimeout(r, 200));
    }
  }
  const doc = (globalThis as { document?: Document }).document;
  if (!doc) throw new Error('no page to run the voice in');
  const api = await frameHost(doc);
  if (global === 'mitaiiTtsHost') return api.handle(message as HostMessage);
  // Every host of the page is installed before the voices' (entrypoints/offscreen/main.ts).
  const other = (frameElement?.contentWindow as unknown as Record<string, { handle(m: unknown): Promise<HostReply> } | undefined> | null)?.[global];
  if (!other) throw new Error('no such host in the page');
  return other.handle(message);
}
