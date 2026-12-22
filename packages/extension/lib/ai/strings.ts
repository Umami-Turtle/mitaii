import { t } from '../i18n/core.ts';

/** Every sentence AI help shows the learner, in the interface language (`ai.*`). */
export const AI_TEXT = {
  get noKey() {
    return t('ai.noKey');
  },
  get noModel() {
    return t('ai.noModel');
  },
  get noAddress() {
    return t('ai.noAddress');
  },
  get badAddress() {
    return t('ai.badAddress');
  },
  get noPermission() {
    return t('ai.noPermission');
  },
  get authFailed() {
    return t('ai.authFailed');
  },
  get rateLimited() {
    return t('ai.rateLimited');
  },
  get overloaded() {
    return t('ai.overloaded');
  },
  get billing() {
    return t('ai.billing');
  },
  get modelMissing() {
    return t('ai.modelMissing');
  },
  get unreachable() {
    return t('ai.unreachable');
  },
  get ollamaUnreachable() {
    return t('ai.ollamaUnreachable');
  },
  get ollamaOrigins() {
    return t('ai.ollamaOrigins');
  },
  get refused() {
    return t('ai.refused');
  },
  get truncated() {
    return t('ai.truncated');
  },
  get badAnswer() {
    return t('ai.badAnswer');
  },
  get serverError() {
    return t('ai.serverError');
  },
  get internal() {
    return t('ai.internal');
  },
  get rejected() {
    return t('ai.rejected');
  },
  get timeout() {
    return t('ai.timeout');
  },
  get limitReached() {
    return t('ai.limitReached');
  },
  get testOk() {
    return t('ai.testOk');
  },
  get openrouterRateLimited() {
    return t('ai.openrouter.rateLimited');
  },
  // W58
  get capReached() {
    return t('aiTools.capReached');
  },
  get noQuestion() {
    return t('aiTools.noQuestion');
  },
  // W72
  get noEpisode() {
    return t('aiWriting.noEpisode');
  },
  get stopped() {
    return t('aiWriting.stopped');
  },
  testOkModels: (n: number) => t('ai.testOkModels', { count: n }),
  testModelMissing: (model: string) => t('ai.testModelMissing', { model }),
};
