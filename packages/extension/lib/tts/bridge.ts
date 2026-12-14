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
  offscreen?: { createDocument(options: { url: string; reasons: string[]; justification: string }): Promise<void> };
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
      justification: 'Runs the built-in computer voice that says words aloud, and records the sound of the line you save as a flashcard on protected video sites.',
    })
    .catch((error: unknown) => {
      // Created meanwhile by tab-sound recording: fine.
      if (!String(error).includes('Only a single offscreen')) throw error;
    })
    .finally(() => (creating = undefined));
  await creating;
}

let frame: Promise<HostApi> | undefined;

/** Firefox: the host in a hidden frame of the background page. */
function frameHost(doc: Document): Promise<HostApi> {
  frame ??= new Promise<HostApi>((resolve, reject) => {
    const iframe = doc.createElement('iframe');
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

/** Sends a message to the voice host and returns its reply. */
export async function callHost(message: HostMessage): Promise<HostReply> {
  const apis = chromeApis();
  if (apis?.offscreen?.createDocument) {
    await ensureOffscreen(apis);
    for (let attempt = 0; ; attempt++) {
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
  return (await frameHost(doc)).handle(message);
}
