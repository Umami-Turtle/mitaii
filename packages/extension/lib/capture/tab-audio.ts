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
 * protected videos there get no audio, and the overlay says so once. Checked again for Firefox 162
 * (W32, 2026-12-15): `browser.tabCapture` does not exist (**Tested**: the API is absent in the e2e
 * Firefox; bug 1391223 "Implement tabCapture API" is still open, **Documented**); `getDisplayMedia`
 * returns no audio track in Firefox (**Documented**: Bugzilla and MDN compatibility data), and would
 * need a screen-sharing prompt anyway; `tabs.captureTab` takes a picture only (**Documented**). A
 * captured stream of EME media is silent in Firefox (**Assumed**, as it is in Chromium for the
 * element's own capture). So there is no route in Firefox; the messages say so.
 *
 * Discoverability (W32): when the overlay sees a protected video playing it reports it
 * (`protectedSeen`); in Chromium the toolbar button then shows ♪ on that tab with a tooltip, and its
 * popup explains why recording the tab helps. A click inside the page cannot start recording: only
 * invoking the extension (its toolbar button, a context menu item or a keyboard command) grants the
 * tab (**Documented**: developer.chrome.com, tabCapture and activeTab), so the overlay points at the
 * toolbar button.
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

/** `storage.session` key: tabs where the overlay saw a copy-protected video playing. */
export const PROTECTED_TABS_KEY = 'captureProtectedTabs';

interface ActionApis {
  setBadgeText(details: { tabId: number; text: string }): Promise<void>;
  setBadgeBackgroundColor?(details: { tabId: number; color: string }): Promise<void>;
  setTitle(details: { tabId: number; title: string }): Promise<void>;
}

const actionApis = (): ActionApis | undefined => (browser as unknown as { action?: ActionApis }).action;

async function protectedTabs(): Promise<number[]> {
  try {
    return ((await browser.storage.session.get(PROTECTED_TABS_KEY))[PROTECTED_TABS_KEY] as number[] | undefined) ?? [];
  } catch {
    return [];
  }
}

/** Marks the toolbar button on a protected tab: ♪ to offer recording, ● while it records. */
async function markButton(tabId: number, recording: boolean, action = actionApis()): Promise<void> {
  if (!action) return;
  await Promise.all([
    action.setBadgeText({ tabId, text: recording ? '●' : '♪' }),
    action.setBadgeBackgroundColor?.({ tabId, color: recording ? '#b3261e' : '#1a73e8' }),
    action.setTitle({ tabId, title: recording ? CAPTURE_TEXT.badgeTitleRecording : CAPTURE_TEXT.badgeTitle }),
  ]).catch(() => undefined);
}

/**
 * The overlay saw a copy-protected video playing in this tab. In Chromium the toolbar button then
 * offers to record the tab's sound (♪), so the way to card audio is visible where it is needed.
 */
export async function protectedSeen(tabId: number, apis = chromeApis(), action = actionApis()): Promise<void> {
  const tabs = await protectedTabs();
  if (!tabs.includes(tabId)) await browser.storage.session.set({ [PROTECTED_TABS_KEY]: [...tabs.slice(-49), tabId] }).catch(() => undefined);
  if (!tabAudioPossible(apis)) return;
  const status = await tabAudioStatus(tabId, apis);
  await markButton(tabId, status.running, action);
}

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
  const protectedVideo = tabId != null && (await protectedTabs()).includes(tabId);
  const status = (running: boolean): TabAudioStatus => ({ supported: tabAudioPossible(apis), running, ...(protectedVideo && { protectedVideo }) });
  if (!tabAudioPossible(apis) || tabId == null) return status(false);
  if (!tabAudioSupported(apis)) return status(false); // tabCapture not granted yet
  const contexts = await apis!.runtime.getContexts?.({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
  if (!contexts?.length) return status(false);
  const recording = await toOffscreen<{ tabId?: number }>({ type: 'captureOffscreen:status' }).catch(() => undefined);
  return status(recording?.tabId === tabId);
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
  if ((await protectedTabs()).includes(tabId)) await markButton(tabId, true);
  return { supported: true, running: true };
}

export async function stopTabAudio(tabId: number | undefined, apis = chromeApis()): Promise<TabAudioStatus> {
  if (tabAudioSupported(apis)) await toOffscreen({ type: 'captureOffscreen:stop', tabId }).catch(() => undefined);
  if (tabId != null && (await protectedTabs()).includes(tabId)) await markButton(tabId, false);
  return { supported: tabAudioSupported(apis), running: false };
}

export async function tabClip(tabId: number, request: TabClipRequest): Promise<AudioClip | null> {
  // W63: the request arrives as the overlay's message, with a type of its own: it must not replace the recorder's.
  return (await toOffscreen<AudioClip | null>({ ...request, type: 'captureOffscreen:clip', tabId }).catch(() => null)) ?? null;
}
