/**
 * Ships the Japanese accent list (lib/tts/vendor/ja-accent.txt, about 270 KB) as a file of its own,
 * `tts/ja-accent.txt`, fetched by the background the first time the Piper Japanese voice speaks
 * (`loadAccents` in lib/tts/handler.ts). Imported into the background code instead, it was inlined
 * as a base64 data: URL (about 360 KB) and parsed on every background start (W26's finding).
 *
 * Only the Japanese voice under a non-commercial licence uses the list, so it is left out of the
 * build when those voices are not offered (`OFFER_NON_COMMERCIAL_VOICES` in lib/tts/catalog.ts).
 * WXT loads every file in `modules/` on its own.
 */
import { fileURLToPath } from 'node:url';
import { defineWxtModule } from 'wxt/modules';
import { ACCENT_LIST_PATH } from '../lib/tts/accent-file.ts';
import { OFFER_NON_COMMERCIAL_VOICES } from '../lib/tts/catalog.ts';

export default defineWxtModule((wxt) => {
  if (!OFFER_NON_COMMERCIAL_VOICES) return;
  wxt.hook('build:publicAssets', (_wxt, files) => {
    files.push({
      absoluteSrc: fileURLToPath(new URL('../lib/tts/vendor/ja-accent.txt', import.meta.url)),
      relativeDest: ACCENT_LIST_PATH.replace(/^\//, ''),
    });
  });
});
