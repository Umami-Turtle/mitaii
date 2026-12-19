/**
 * The reason a seeded word gives in the word popup, by where the seeding came from (KNOW-24,
 * ONB-08, ONB-11). The background marks the explanation with `seedSource` (seed.ts,
 * `withSeedExplanation`); the popup's reason text (lib/overlay/explain-text.ts) asks here. Imports
 * nothing, so it adds nothing to the content scripts.
 */
import type { Key } from '../i18n/core.ts';

const REASONS: Record<string, Key> = {
  'onboarding:level-preset': 'seed.why.level',
  'onboarding:pasted-text': 'seed.why.pasted',
};

/** The reason for a word seeded from a level or a pasted text; undefined for the vocabulary check. */
export function seedReason(explanation: object, say: (key: Key) => string): string | undefined {
  const source = (explanation as { seedSource?: unknown }).seedSource;
  const key = typeof source === 'string' ? REASONS[source] : undefined;
  return key ? say(key) : undefined;
}
