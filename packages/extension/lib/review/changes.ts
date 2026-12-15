/**
 * "Cards changed": the review code says so after anything that can change what is due (an answer,
 * mining, a bulk action), and the toolbar badge (badge.ts) listens. Kept apart so the review code
 * does not import the badge, nor the badge the review code's callers.
 */
type Listener = (lang?: string) => void;
const listeners = new Set<Listener>();

export function onCardsChanged(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function cardsChanged(lang?: string): void {
  for (const listener of listeners) {
    try {
      listener(lang);
    } catch {
      // A listener's failure is its own.
    }
  }
}
