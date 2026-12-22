/**
 * Everything capture says to the learner, in the interface language (`capture.*`).
 * Short enough for the overlay's toast.
 */
import type { ClipMissing } from '../cards.ts';
import { t } from '../i18n/core.ts';

/** Notes and errors of capturing pictures and sound. */
export const CAPTURE_TEXT = {
  get blackFrame() {
    return t('capture.blackFrame');
  },
  get crossSiteFrame() {
    return t('capture.crossSiteFrame');
  },
  get crossSiteNoFrame() {
    return t('capture.crossSiteNoFrame');
  },
  get noAudioYet() {
    return t('capture.noAudioYet');
  },
  get audioOff() {
    return t('capture.audioOff');
  },
  get audioWaitingForClick() {
    return t('capture.audioWaitingForClick');
  },
  get audioUnavailable() {
    return t('capture.audioUnavailable');
  },
  get audioSilent() {
    return t('capture.audioSilent');
  },
  get protectedNeedsTab() {
    return t('capture.protectedNeedsTab');
  },
  get protectedFirefox() {
    return t('capture.protectedFirefox');
  },
  get cardProtectedNeedsTab() {
    return t('capture.cardProtectedNeedsTab');
  },
  get cardProtectedFirefox() {
    return t('capture.cardProtectedFirefox');
  },
  get badgeTitle() {
    return t('capture.badgeTitle');
  },
  get badgeTitleRecording() {
    return t('capture.badgeTitleRecording');
  },
  get popupProtected() {
    return t('capture.popupProtected');
  },
  get tabAudioUnsupported() {
    return t('capture.tabAudioUnsupported');
  },
  get tabAudioNotInvoked() {
    return t('capture.tabAudioNotInvoked');
  },
  get noTab() {
    return t('capture.noTab');
  },
  /** W71 (ACQ-31): the video's sound is in another language than its line. */
  otherLanguage: (language: string) => t('sites.sound.left', { language }),
  fastPlayback: (rate: number) => t('capture.fastPlayback', { rate }),
  /** W51 (MINE-09): why the card keeps a still instead of a clip. */
  clipMissing: (reason: ClipMissing) => t(`miningContent.clip.${reason}`),
  saveFailed: (detail: string) => t('capture.saveFailed', { detail }),
  get replaying() {
    return t('capture.replaying');
  },
};
