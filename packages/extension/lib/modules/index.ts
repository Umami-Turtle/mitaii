/**
 * Every feature module's background handler, tried in order before the core messages.
 * Add one import and one entry per module; keep this file to that.
 */
import { reviewsHandler } from '../review/handler.ts';
import { aiHandler } from '../ai/handler.ts';
import { portabilityHandler } from '../portability/handler.ts';
import { dictionariesHandler } from '../dictionaries/handler.ts';
import { audioHandler } from '../dictionaries/audio-handler.ts';
import { knowledgeHandler } from '../knowledge/handler.ts';
import { packsHandler } from '../packs/handler.ts';
import { captureHandler } from '../capture/handler.ts';
import { overlayHandler } from '../overlay/handler.ts';
import { onboardingHandler } from '../onboarding/handler.ts';
import { e2eHandler } from '../e2e/handler.ts';
import { ttsHandler } from '../tts/handler.ts';
import { ocrHandler } from '../ocr/handler.ts';
import { subtitleMemoryHandler } from '../subtitle-memory/handler.ts'; // W34
import type { ModuleHandler } from './types.ts';

export const MODULE_HANDLERS: ModuleHandler[] = [reviewsHandler, aiHandler, portabilityHandler, dictionariesHandler, audioHandler, knowledgeHandler, packsHandler, captureHandler, overlayHandler, onboardingHandler, ttsHandler, ocrHandler, subtitleMemoryHandler, e2eHandler];
