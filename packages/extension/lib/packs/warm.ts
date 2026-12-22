/**
 * W75 (PLAT-18): a language ready again before it is asked for.
 *
 * The browser stops the extension's background about 30 s after its last message, and the languages loaded
 * there go with it. That is worth keeping: an idle dictionary holds 11 to 45 MB. The first answer
 * afterwards takes 65–142 ms in Chromium and 135–309 ms in Firefox instead of 2–5 ms (measured, see
 * docs/architecture.md), which a learner feels when a word is pointed at after a pause. So the page asks
 * for the language as soon as the learner is back: the pointer moves, a key is pressed or the video plays,
 * all of which come before the first word is looked up. At most one short message every 20 s, none while
 * nobody is there.
 */
const EVERY_MS = 20_000;
const SIGNS = ['pointermove', 'pointerdown', 'keydown', 'play'] as const;

/** Keeps `lang` ready while the learner is active in this page; returns how to stop. */
export function warmOnReturn(lang: string, ask: (message: { type: 'packs:warm'; lang: string }) => Promise<unknown>): () => void {
  let last = Date.now();
  const back = () => {
    if (Date.now() - last < EVERY_MS) return;
    last = Date.now();
    void ask({ type: 'packs:warm', lang }).catch(() => {});
  };
  // On the window, while capturing: "play" does not bubble.
  for (const sign of SIGNS) window.addEventListener(sign, back, { capture: true, passive: true });
  return () => {
    for (const sign of SIGNS) window.removeEventListener(sign, back, { capture: true });
  };
}
