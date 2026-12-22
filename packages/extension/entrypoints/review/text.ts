/** The review page's texts that depend on the card or the plan; the words are in lib/i18n/en/review.ts. */
import type { Rating } from '@mitaii/engine';
import type { Card, CardFlag, CardStage } from '../../lib/cards.ts';
import { t } from '../../lib/i18n/index.ts';

export function promptText(stage: CardStage, fresh: boolean): string {
  switch (stage) {
    case 'recognize':
      return fresh ? t('review.prompt.recognizeFresh') : t('review.prompt.recognize');
    case 'recall':
      return t('review.prompt.recall');
    case 'produce':
      return t('review.prompt.produce');
    case 'reading':
      return t('review.prompt.reading');
    case 'sentence':
      return t('review.prompt.sentence');
  }
}

/** A short name for each kind of question, shown next to the prompt. */
export function stageName(stage: CardStage): string {
  return t(`review.stage.${stage}`);
}

export function flagText(flag: CardFlag, card?: Pick<Card, 'scenes'>): { title: string; detail: string } {
  // A card saved from a copy-protected video says why it has no sound, and what helps (MINE-06).
  const missing = flag === 'audio' ? card?.scenes.find((s) => s.audioMissing)?.audioMissing : undefined;
  if (missing === 'protectedFirefox') return { title: t('review.flag.audio'), detail: t('capture.cardProtectedFirefox') };
  if (missing === 'protectedNeedsTab') return { title: t('review.flag.audio'), detail: t('capture.cardProtectedNeedsTab') };
  if (missing === 'textOnly') return { title: t('mining.flag.textOnly'), detail: t('mining.flag.textOnlyDetail') }; // W51 (MINE-18)
  if (missing === 'otherLanguage') return { title: t('review.flag.audio'), detail: t('sites.sound.card') }; // W71 (ACQ-31)
  // W36: raised by the reviews (SRS-13) or by the learner from the card list (SRS-25).
  if (flag === 'leech' || flag === 'marked') return { title: t(`cards.flag.${flag}`), detail: t(`cards.flag.${flag}Detail`) };
  return { title: t(`review.flag.${flag}`), detail: t(`review.flag.${flag}Detail`) };
}

/** The label of an answer button; simple mode says "Forgot" and "Remembered". */
export function answerLabel(rating: Rating, simple: boolean): string {
  if (simple) return rating === 'again' ? t('review.answer.forgot') : t('review.answer.remembered');
  return t(`review.answer.${rating}`);
}

export function catchUpText(days: number | null, heldBack: number): string {
  const waiting = t('review.overdueWaiting', { count: heldBack });
  if (days == null) return t('review.catchUpNoRoom', { waiting });
  return t('review.catchUpDays', { count: days, waiting });
}
