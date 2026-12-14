/**
 * Recording a tab's sound, for protected videos (MINE-06), in Chromium. Background side.
 *
 * Flow (Documented: developer.chrome.com "Audio recording and screen capture", Chrome 116+):
 * the service worker calls `chrome.tabCapture.getMediaStreamId({ targetTabId })`, which only
 * works after the learner invoked the extension on that tab (toolbar button, popup, keyboard
 * command: the activeTab grant), then hands the id to an offscreen document (reason
 * `USER_MEDIA`), which opens it with `getUserMedia({ audio: { mandatory: { chromeMediaSource:
 * 'tab', chromeMediaSourceId } } })`. Capturing mutes the tab, so the offscreen document plays
 * the sound back. Needs the `tabCapture` and `offscreen` permissions (Chromium only).
 *
 * Firefox has no `tabCapture` and cannot capture the sound of EME-protected media at all, so
 * protected videos there get no audio, and the overlay says so once.
 */
import { browser } from 'wxt/browser';
import type { AudioClip } from './clip.ts';
import type { OffscreenMessage, TabAudioStatus, TabClipRequest } from './messages.ts';
import { CAPTURE_TEXT } from './strings.ts';

interface ChromeTabApis {
  tabCapture?: { getMediaStreamId(options: { targetTabId: number }): Promise<string> };
  offscreen?: { createDocument(options: { url: string; reasons: string[]; justification: string }): Promise<void> };
  runtime: { getContexts?(filter: { contextTypes: string[] }): Promise<unknown[]>; getURL(path: string): string };
}

export const OFFSCREEN_PATH = '/offscreen.html';

const chromeApis = (): ChromeTabApis | undefined => (globalThis as { chrome?: ChromeTabApis }).chrome;

export function tabAudioSupported(apis = chromeApis()): boolean {
  return Boolean(apis?.tabCapture?.getMediaStreamId && apis.offscreen?.createDocument);
}

let creating: Promise<void> | undefined;

async function ensureOffscreen(apis: ChromeTabApis): Promise<void> {
  const existing = await apis.runtime.getContexts?.({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
  if (existing?.length) return;
  creating ??= apis
    .offscreen!.createDocument({ url: OFFSCREEN_PATH, reasons: ['USER_MEDIA'], justification: 'Records the sound of the line you save as a flashcard on protected video sites.' })
    .finally(() => (creating = undefined));
  await creating;
}

const toOffscreen = <T>(message: OffscreenMessage): Promise<T> => browser.runtime.sendMessage(message) as Promise<T>;

/**
 * Whether this browser can record a tab at all (Chromium: offscreen documents exist). `tabCapture` is
 * an optional permission asked for at the popup's click, so before that it is missing although
 * recording is possible: the popup must still offer the button and the overlay must not say the
 * browser cannot do it (found on a Widevine page by packages/e2e/drm.mjs).
 */
function tabAudioPossible(apis = chromeApis()): boolean {
  return Boolean(apis?.offscreen?.createDocument);
}

export async function tabAudioStatus(tabId: number | undefined, apis = chromeApis()): Promise<TabAudioStatus> {
  if (!tabAudioPossible(apis) || tabId == null) return { supported: tabAudioPossible(apis), running: false };
  if (!tabAudioSupported(apis)) return { supported: true, running: false }; // tabCapture not granted yet
  const contexts = await apis!.runtime.getContexts?.({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
  if (!contexts?.length) return { supported: true, running: false };
  const status = await toOffscreen<{ tabId?: number }>({ type: 'captureOffscreen:status' }).catch(() => undefined);
  return { supported: true, running: status?.tabId === tabId };
}

/** Start recording a tab's sound. Call from a learner's action on the extension (popup, command). */
export async function startTabAudio(tabId: number, apis = chromeApis()): Promise<TabAudioStatus> {
  if (!tabAudioSupported(apis)) throw new Error(CAPTURE_TEXT.tabAudioUnsupported);
  let streamId: string;
  try {
    streamId = await apis!.tabCapture!.getMediaStreamId({ targetTabId: tabId });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    // "Extension has not been invoked for the current page (see activeTab permission)."
    throw new Error(/invoked|activeTab/i.test(message) ? CAPTURE_TEXT.tabAudioNotInvoked : message);
  }
  await ensureOffscreen(apis!);
  await toOffscreen({ type: 'captureOffscreen:start', streamId, tabId });
  return { supported: true, running: true };
}

export async function stopTabAudio(tabId: number | undefined, apis = chromeApis()): Promise<TabAudioStatus> {
  if (tabAudioSupported(apis)) await toOffscreen({ type: 'captureOffscreen:stop', tabId }).catch(() => undefined);
  return { supported: tabAudioSupported(apis), running: false };
}

export async function tabClip(tabId: number, request: TabClipRequest): Promise<AudioClip | null> {
  return (await toOffscreen<AudioClip | null>({ type: 'captureOffscreen:clip', tabId, ...request }).catch(() => null)) ?? null;
}
