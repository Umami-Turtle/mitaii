// A one-page Japanese volume (the generated demo page) with its text as a .mokuro file, put into the manga library
// through the page's own file field (W59, a11y.mjs; W70, wave13-comfort.mjs). Returns the volume's id.
import fs from 'node:fs';
import { createRequire } from 'node:module';

export async function importMangaVolume(h, page) {
  const { site } = h;
  const fixture = new URL('../manga-ocr/fixtures/', import.meta.url);
  const truth = JSON.parse(fs.readFileSync(new URL('demo-ja.json', fixture), 'utf8'));
  const { zipSync } = await import(createRequire(new URL('../../extension/package.json', import.meta.url)).resolve('fflate'));
  const dir = fs.mkdtempSync(`${site.dir}/a11y-manga-`);
  const name = dir.slice(dir.lastIndexOf('/') + 1);
  fs.writeFileSync(`${dir}/v.cbz`, zipSync({ '001.png': [new Uint8Array(fs.readFileSync(new URL('demo-ja.png', fixture))), { level: 0 }] }));
  const mokuro = { version: '0.2.5', title: 'アクセス', title_uuid: '00000000-0000-4000-8000-0000000000a1', volume: 'アクセス 1', volume_uuid: '00000000-0000-4000-8000-0000000000a2', pages: [{ version: '0.2.5', img_width: truth.width, img_height: truth.height, img_path: '001.png', blocks: truth.blocks.map((b) => ({ box: b.box, vertical: b.vertical, font_size: b.fontSize, lines_coords: b.linesCoords, lines: b.lines })) }] };
  fs.writeFileSync(`${dir}/v.mokuro`, JSON.stringify(mokuro));
  const list = [[`${site.origin}/${name}/v.cbz`, 'アクセス 1.cbz'], [`${site.origin}/${name}/v.mokuro`, 'アクセス 1.mokuro']];
  // Started once and then asked about: late in a long run Firefox's driver can lose the answer of a call that waits.
  const put = async () => {
    await h.evaluate(page, (list) => {
      if (window.__put) return 1;
      window.__put = 'files';
      void (async () => {
        const dt = new DataTransfer();
        for (const [url, file] of list) dt.items.add(new File([await (await fetch(url)).blob()], file));
        const input = document.querySelector('.import input[type="file"]:not([webkitdirectory])');
        if (!input || input.disabled) return void (window.__put = '');
        input.files = dt.files;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
        window.__put = 'done';
      })().catch((e) => { window.__why = String(e); window.__put = ''; });
      return 1;
    }, list);
    return h.evaluate(page, () => (window.__put === 'done' ? 1 : { error: `${window.__put} ${window.__why ?? ''}` }));
  };
  const imported = (seconds) => h.until(() => h.evaluate(page, async () => {
    const db = await new Promise((res, rej) => { const r = indexedDB.open('mitaii-manga'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const all = await new Promise((res) => { const r = db.transaction('volumes').objectStore('volumes').getAll(); r.onsuccess = () => res(r.result); });
    db.close();
    return all.find((v) => v.title.startsWith('アクセス'))?.id ?? { error: document.querySelector('.import')?.innerText.slice(0, 400) ?? 'no import part' };
  }), 'the manga volume was not imported', seconds);
  // The page may not listen yet when its input is just drawn (sooner than anyone could choose a file): once more then.
  await h.until(put, 'the manga page takes no files', 20);
  return imported(12).catch(async () => { await h.evaluate(page, () => { window.__put = ''; return 1; }); await h.until(put, 'the manga page takes no files', 20); return imported(40); });
}
