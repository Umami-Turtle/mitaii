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
import { markPosterFrame, saveSceneAudio } from './store.ts';
import { startTabAudio, stopTabAudio, tabAudioStatus, tabClip } from './tab-audio.ts';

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
      return tabAudioStatus(tabId);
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
    default:
      return undefined;
  }
};
