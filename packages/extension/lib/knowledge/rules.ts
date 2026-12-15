/**
 * The knowledge rules the extension records and rebuilds with (see `KnowledgeRules` in the
 * engine). One place, so recording and rebuilding always agree.
 *
 * "Assumed known" (KNOW-10, W35): a word seen about 8 times across 3 or more sessions with no lookup
 * is taken as known (the cause `seenOften`). It is never silent: the word popup explains it ("Seen 9
 * times in 4 sessions, never looked up."), the post-watch summary lists it, and the weekly sweep
 * (KNOW-11, the progress page) asks the learner to confirm or reject it; any of those can take it
 * back. Records already stored are reinterpreted the next time the word changes, or all at once by
 * `rebuildKnowledge()`.
 *
 * Forgetting (KNOW-22): the engine's defaults (`stabilityDays: 90`, `fadeBelow: 0.85`) decide when a
 * word only taken as known has gone unseen long enough to be drawn as fading. Decay is read at a
 * moment (`decayOf`, `explainStateAt`), never stored, so it needs no rebuild.
 *
 * Glances (KNOW-12 / KNOW-24, the owner's decision of 2026-12-14): hovering a word taken as known,
 * from exposures or from the vocabulary check, leaves it known; opening the full entry drops the
 * assumption. The engine's default (`glanceDropsAssumed: false`) is that rule.
 *
 * One look per visit (KNOW-14, the owner's decision of 2026-12-15): hovering a word long enough for
 * the quick popup and then clicking it within a minute counts once, as the lookup, so one Undo takes
 * the visit back. The engine's default (`visitMs: 60_000`) is that rule; the log keeps both events.
 */
import type { KnowledgeRules } from '@mitaii/engine/view';

export const KNOWLEDGE_RULES: KnowledgeRules = { assumeKnown: true };
