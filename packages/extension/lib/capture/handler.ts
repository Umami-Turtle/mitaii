/**
 * Background messages for capture (`capture:*`, see messages.ts). Listed in lib/modules/index.ts.
 */
import { detectSpeech } from '@mitaii/engine';
import { engineReady } from '../languages.ts';
import type { ModuleHandler } from '../modules/types.ts';
import type { CaptureMessage } from './messages.ts';
import { fetchImage } from './poster.ts';
import { unpackSpeech } from './speech.ts';
import { CAPTURE_TEXT } from './strings.ts';
import { markAudioMissing, markClipMissing, markPosterFrame, saveAroundAudio, saveSceneAudio, saveSceneClip } from './store.ts';
import { saveMomentAudio, saveMomentFrame } from './moments.ts'; // W51 (SUB-78)
import { loadCaptureSettings } from './settings.ts';
import { protectedSeen, startTabAudio, stopTabAudio, tabAudioStatus, tabClip } from './tab-audio.ts';

export const captureHandler: ModuleHandler = (raw, sender) => {
  if (typeof raw?.type !== 'string' || !raw.type.startsWith('capture:')) return undefined;
  const message = raw as unknown as CaptureMessage;
  const tabId = sender.tab?.id;
  switch (message.type) {
    case 'capture:speech':
      return engineReady().then(() => detectSpeech(unpackSpeech(message), message.sampleRate));
    case 'capture:saveAudio':
      return saveSceneAudio(message.cardId, message.sceneId, message.clip);
    case 'capture:markPoster':
      return markPosterFrame(message.sceneId).then(() => null);
    case 'capture:image':
      return fetchImage(message.url).then((data) => data ?? null);
    case 'capture:tabStatus':
      // The toolbar popup names the tab; the overlay asks for its own.
      return tabAudioStatus(message.tabId ?? tabId);
    case 'capture:protectedSeen':
      return tabId == null ? Promise.resolve(null) : protectedSeen(tabId).then(() => null);
    case 'capture:audioMissing':
      return markAudioMissing(message.cardId, message.sceneId, message.reason);
    case 'capture:tabStart': {
      const target = message.tabId ?? tabId;
      if (target == null) return Promise.reject(new Error(CAPTURE_TEXT.noTab));
      return startTabAudio(target);
    }
    case 'capture:tabStop':
      return stopTabAudio(message.tabId ?? tabId);
    case 'capture:tabClip':
      if (tabId == null) return Promise.resolve(null);
      return tabClip(tabId, message);
    // W51: the lines around (MINE-08), the clip (MINE-09), a saved line's moment (SUB-78).
    case 'capture:saveAround':
      return saveAroundAudio(message.cardId, message.sceneId, message.clip);
    case 'capture:saveClip':
      return loadCaptureSettings().then((settings) => saveSceneClip(message.cardId, message.sceneId, message.clip, settings.clipStorageMb * 1_000_000));
    case 'capture:clipMissing':
      return markClipMissing(message.cardId, message.sceneId, message.reason);
    case 'capture:momentFrame':
      return saveMomentFrame(message.lang, message.id, message.frame, message.poster);
    case 'capture:momentAudio':
      return saveMomentAudio(message.lang, message.id, message.clip);
    default:
      return undefined;
  }
};
