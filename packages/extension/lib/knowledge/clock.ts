/**
 * The knowledge module's clock (W35). Forgetting (KNOW-22) and the weekly sweep (KNOW-11) depend on
 * how much time has passed; the end-to-end test build can move this clock forward
 * (`knowledge:testClock`), so months can pass in a test while the real code runs. A normal build
 * never moves it.
 */
let offsetMs = 0;

export function now(): number {
  return Date.now() + offsetMs;
}

/** Test builds only (see handler.ts): move the clock by `ms` from the real time. */
export function setClockOffset(ms: number): void {
  offsetMs = ms;
}
