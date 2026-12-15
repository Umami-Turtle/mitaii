/**
 * Offscreen document (Chromium): records the sound of a tab for cards mined on protected video
 * sites. Started and asked for clips by the background (lib/capture/tab-audio.ts).
 *
 * It also runs mitaii's built-in computer voices (lib/tts/host.ts), here in Chromium and in a hidden
 * frame of Firefox's background page, and the subtitle reader's recogniser (lib/ocr/host.ts, W31).
 */
import { browser } from 'wxt/browser';
import { encodeClip } from '../../lib/capture/encode.ts';
import type { OffscreenMessage } from '../../lib/capture/messages.ts';
import { packSpeech } from '../../lib/capture/speech.ts';
import { TabRecorder } from '../../lib/capture/tab-recorder.ts';
import { callModule } from '../../lib/modules/types.ts';
import { installTtsHost } from '../../lib/tts/host.ts';
import { installOcrHost } from '../../lib/ocr/host.ts'; // W31
import type { SpeechSpan } from '@mitaii/engine';

const recorder = new TabRecorder({
  getUserMedia: (constraints) => navigator.mediaDevices.getUserMedia(constraints),
  createContext: () => new AudioContext(),
  tools: {
    detectSpeech: (samples, rate) => callModule<SpeechSpan[]>({ type: 'capture:speech', ...packSpeech(samples, rate) }),
    encode: encodeClip,
  },
});

browser.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
  const type = (message as { type?: unknown } | null)?.type;
  if (typeof type !== 'string' || !type.startsWith('captureOffscreen:')) return false;
  const work = recorder.handle(message as OffscreenMessage);
  if (!work) return false;
  work.then(sendResponse, (error) => {
    console.error('[mitaii] tab sound', error);
    sendResponse(null);
  });
  return true;
});

// W31: the subtitle reader's recogniser (lib/ocr/host.ts). Installed before the voices' host, which
// Firefox's background waits for (lib/tts/bridge.ts `callPageHost`).
installOcrHost();
installTtsHost();
