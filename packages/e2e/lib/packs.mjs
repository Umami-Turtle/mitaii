// Serves language packs from a folder the way the packs repository's site does (W75), so a check can install
// packs that are not published yet, and publish a "newer version" of one while the browser runs. The build
// must look there: `setUp(script, { env: packHostEnv() })`.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PUBLIC = fileURLToPath(new URL('../../extension/public/packs/', import.meta.url));

/** The build settings for a store build (no packs inside) that downloads its packs from the local site. */
export const packHostEnv = () => ({ MITAII_STORE_BUILD: '1', WXT_PACK_INDEX: `http://127.0.0.1:${process.env.E2E_SITE_PORT || 8765}/cdn/packs.json` });

/** Where a language's pack is: the first of `E2E_PACKS` (folders, `:` between them) and the extension's own that has it. */
export const packFolder = (lang) => [...(process.env.E2E_PACKS ?? '').split(':').filter(Boolean).map((d) => path.resolve(d)), PUBLIC].map((d) => path.join(d, lang)).find((d) => fs.existsSync(path.join(d, 'dictionary.json')));

/** Publishes packs on the local site; `versions` gives some of them another version than their own. Returns what is there. */
export function publishPacks(site, langs, versions = {}) {
  const cdn = path.join(site.dir, 'cdn');
  fs.mkdirSync(cdn, { recursive: true });
  const languages = langs.flatMap((lang) => {
    const dir = packFolder(lang);
    if (!dir) return [];
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'dictionary.json'), 'utf8'));
    if (!fs.existsSync(path.join(cdn, lang))) fs.symlinkSync(dir, path.join(cdn, lang));
    const glosses = new Map((manifest.glosses ?? []).map((g) => [g.file, g.lang]));
    const spec = manifest.tokenizer;
    const names = ['dictionary.json', 'dictionary.pack', ...(spec?.files ?? []).map((f) => `${spec.dir}/${f}`), ...glosses.keys()];
    const files = names.map((name) => {
      const bytes = fs.readFileSync(path.join(dir, name));
      return { path: name, asset: `${lang}/${name}`, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), ...(glosses.has(name) && { glossLang: glosses.get(name) }) };
    });
    return [{ lang, version: versions[lang] ?? manifest.version, size: files.reduce((n, f) => n + (f.glossLang ? 0 : f.size), 0), files }];
  });
  fs.writeFileSync(path.join(cdn, 'packs.json'), JSON.stringify({ format: 2, created: new Date().toISOString(), base: '', languages }));
  return languages.map((l) => l.lang);
}
