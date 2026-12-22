/** One of the browser's event objects (`browser.<area>.on…`). */
export interface HostEvent<A extends unknown[]> {
  addListener(listener: (...args: A) => unknown): void;
  removeListener(listener: (...args: A) => unknown): void;
  hasListener(listener: (...args: A) => unknown): boolean;
  hasListeners(): boolean;
}

export interface OwnEvent<A extends unknown[]> extends HostEvent<A> {
  /** Calls every listener; one that throws does not keep the others from hearing. */
  fire(...args: A): unknown[];
  readonly size: number;
  list(): ((...args: A) => unknown)[];
}

export function event<A extends unknown[]>(): OwnEvent<A> {
  const listeners = new Set<(...args: A) => unknown>();
  return {
    addListener: (l) => void listeners.add(l),
    removeListener: (l) => void listeners.delete(l),
    hasListener: (l) => listeners.has(l),
    hasListeners: () => listeners.size > 0,
    get size() {
      return listeners.size;
    },
    list: () => [...listeners],
    fire(...args) {
      const out: unknown[] = [];
      for (const listener of [...listeners]) {
        try {
          out.push(listener(...args));
        } catch (error) {
          console.error('[mitaii]', error);
        }
      }
      return out;
    },
  };
}
