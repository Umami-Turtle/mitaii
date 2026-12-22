/**
 * Says whether a folder holds files that were not there at the last look. All are new at the first look:
 * a file may have come just before it. The look after news says yes once more, since the round that was
 * then asked for may have been under way already, and have listed the folder before the file came.
 */
export function newsFrom(list: () => Promise<string[]>): () => Promise<boolean> {
  let seen = new Set<string>();
  let fresh = false;
  return async () => {
    const now = await list();
    const before = fresh;
    fresh = now.some((name) => !seen.has(name));
    seen = new Set(now);
    return fresh || before;
  };
}
