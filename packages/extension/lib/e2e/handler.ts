/**
 * Messages that only the end-to-end test build answers (`WXT_E2E_HOSTS=1`, see wxt.config.ts and
 * packages/e2e). A normal build answers none of them.
 *
 * - `e2e:crashEngine`: panics inside the Rust engine on purpose, so `packages/e2e/data.mjs` can
 *   check that the next lookup works (PLAT-21). Answers with the crash's message.
 * - `e2e:profiles`: reads site profiles from the address given, as the daily update does (PLAT-11). Answers whether
 *   they were taken.
 */
import { refreshProfiles } from '../adapters/profiles/update.ts';
import { crashEngineForTesting, engineRestarts } from '@mitaii/engine';
import { engineReady } from '../languages.ts';
import type { ModuleHandler } from '../modules/types.ts';

const ENABLED = Boolean(import.meta.env.WXT_E2E_HOSTS);

export const e2eHandler: ModuleHandler = (message) => {
  if (ENABLED && message.type === 'e2e:profiles') return refreshProfiles(String((message as { url?: unknown }).url));
  if (!ENABLED || message.type !== 'e2e:crashEngine') return undefined;
  return (async () => {
    await engineReady();
    const before = engineRestarts();
    try {
      crashEngineForTesting();
    } catch (error) {
      return { message: error instanceof Error ? error.message : String(error), restartsBefore: before, restartsAfter: engineRestarts() };
    }
    return { message: 'no crash', restartsBefore: before, restartsAfter: engineRestarts() };
  })();
};
