/**
 * Writes `public/_locales/<lang>/messages.json` from the interface texts. Run after changing
 * `manifest.name` or `manifest.description`, or adding a language:
 *
 *     bun lib/i18n/write-manifest-locales.ts      (in packages/extension)
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { allManifestMessages } from './manifest.ts';

const root = fileURLToPath(new URL('../../public/_locales/', import.meta.url));
for (const { folder, json } of await allManifestMessages()) {
  mkdirSync(`${root}${folder}`, { recursive: true });
  writeFileSync(`${root}${folder}/messages.json`, json);
  console.log(`wrote public/_locales/${folder}/messages.json`);
}
