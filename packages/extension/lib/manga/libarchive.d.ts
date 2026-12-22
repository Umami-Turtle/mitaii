/** The parts of libarchive.js 2.0.2's compiled module that `unrar.ts` uses (the package has no types for it). */
declare module 'libarchive.js/src/webworker/wasm-gen/libarchive.js' {
  export interface LibArchiveModule {
    HEAPU8: Uint8Array;
    cwrap(name: string, returns: string | null, args: string[]): (...args: never[]) => unknown;
  }
  export default function create(options?: Record<string, unknown>): Promise<LibArchiveModule>;
}
