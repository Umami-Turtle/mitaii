/**
 * W71 (ACQ-28): the RAR decoder's WebAssembly (1 MB) is one file of the extension, `libarchive.wasm`, given by
 * address to whoever loads it (`subtitle-rar.ts`, `manga/unrar.worker.ts`). Its own code would look for it beside
 * itself, which the build answers with a second copy, written into the background script as text.
 */
export function oneLibarchive() {
  return {
    name: 'mitaii:one-libarchive',
    enforce: 'pre' as const,
    transform(code: string, id: string) {
      if (!id.split('?')[0]!.endsWith('wasm-gen/libarchive.js')) return undefined;
      const own = 'new URL("libarchive.wasm", import.meta.url).href';
      if (!code.includes(own)) throw new Error('libarchive.js looks for its WebAssembly in another way now: see lib/one-wasm.ts');
      return { code: code.replace(own, '"/libarchive.wasm"'), map: null };
    },
  };
}
