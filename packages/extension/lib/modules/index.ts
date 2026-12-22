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
import { miningHandler } from '../mining/handler.ts'; // W51
import { ankiHandler } from '../anki-connect/handler.ts'; // W51 (MINE-21, ONB-06)
import { mangaHandler } from '../manga/handler.ts'; // W48
import { readerMenuHandler } from '../reader/context-menu.ts'; // W52 (READ-20, test build only)
import { libraryHandler } from '../library/handler.ts'; // W55
import { depthHandler } from '../lang-details/handler.ts'; // W57
import { readyHandler } from '../watch/ready.ts'; // W63 (DISC-03)
import { syncHandler } from '../watch/sync-handler.ts'; // W63 (ACQ-23)
import { accountHandler } from '../sources/account.ts'; // W63 (ACQ-25)
import { germanHandler } from '../lang-details/german-handler.ts'; // W60
import { comfortHandler } from '../overlay/comfort-handler.ts'; // W70
import { dataSyncHandler } from '../sync/handler.ts'; // W74 (DATA-04)
import { profilesHandler } from '../profiles/profiles.ts'; // W74 (DATA-12)
import type { ModuleHandler } from './types.ts';

export const MODULE_HANDLERS: ModuleHandler[] = [reviewsHandler, aiHandler, portabilityHandler, dictionariesHandler, audioHandler, knowledgeHandler, packsHandler, captureHandler, overlayHandler, onboardingHandler, ttsHandler, ocrHandler, subtitleMemoryHandler, miningHandler, ankiHandler, mangaHandler, readerMenuHandler, libraryHandler, depthHandler, readyHandler, syncHandler, accountHandler, germanHandler, comfortHandler, dataSyncHandler, profilesHandler, e2eHandler];
