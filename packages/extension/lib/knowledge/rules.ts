/**
 * The knowledge rules the extension records and rebuilds with (see `KnowledgeRules` in the
 * engine). One place, so recording and rebuilding always agree.
 *
 * "Assumed known" (KNOW-10) stays off until the overlay tells the learner when it happens (with
 * KNOW-11's sweep or the explain-this-state popup): turning it on here and calling
 * `rebuildKnowledge()` reinterprets the whole history with it.
 *
 * Glances (KNOW-12 / KNOW-24, the owner's decision of 2026-12-14): hovering a word taken as known,
 * from exposures or from the vocabulary check, leaves it known; opening the full entry drops the
 * assumption. The engine's default (`glanceDropsAssumed: false`) is that rule.
 */
import type { KnowledgeRules } from '@mitaii/engine/view';

export const KNOWLEDGE_RULES: KnowledgeRules = {};
