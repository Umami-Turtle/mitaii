// End-to-end check of the learner's data and the dictionaries, on the local site, in a real browser:
//
// - Your data (ONB-04/05/07, DATA-06, KNOW-23): an Anki package with a real sound and a known-word
//   list imported in the settings page; a note on a word; everything exported (the zip and the
//   .apkg inside it opened with unzip and SQLite); a backup taken, data changed, the backup restored;
//   the daily backup alarm registered and firing.
// - Dictionaries (DICT-02/03/05/07/09/12/14, LANG-23): a small and a 50 MB Yomitan dictionary
//   imported while a timer checks the page stays responsive; the pinned panel stacks them in the
//   learner's order and folds them; band, rank, the German grammar line, the play button, monolingual
//   labels; Shift-pointing at a word on an ordinary page.
// - The engine panics in the background and the next lookup works (PLAT-21).
// - The beginner's starter deck shows up in reviews (ONB-03); the toolbar popup's comprehension
//   figure for the local video (DISC-01).
//
//   node data.mjs <chromium|firefox> [--shots <dir>] [--visible] [--only data,dict,...] [--no-build]
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ankiPackageWithSound, bigDictionary, BIG_TITLE, smallDictionary, SMALL_TITLE, WORD_LIST } from './lib/fixtures.mjs';
import { CATCH_DOWNLOADS, CLICK, PUT_FILE, setUp, sleep } from './lib/harness.mjs';

const h = await setUp('data.mjs');
const { b, site } = h;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mitaii-data-'));

fs.writeFileSync(path.join(site.dir, 'sound.apkg'), ankiPackageWithSound());
fs.writeFileSync(path.join(site.dir, 'words.txt'), WORD_LIST);
fs.writeFileSync(path.join(site.dir, 'small.zip'), smallDictionary());
const big = bigDictionary(50);
fs.writeFileSync(path.join(site.dir, 'big.zip'), big.bytes);
fs.writeFileSync(path.join(site.dir, 'text.html'), `<!doctype html><html lang="de"><head><meta charset="utf-8"><title>Ein Artikel</title></head>
<body style="font: 20px/1.6 sans-serif; margin: 40px; max-width: 700px">
<h1>Ein ganz normaler Artikel</h1>
<p id="p">Ich habe heute leider keine Zeit, aber morgen gehen wir zusammen ins Kino.</p>
</body></html>`);

/** Hovers a word of the overlay's line and pins it with Enter; returns the panel's state. */
const PIN = async (text) => {
  const pause = (ms) => new Promise((res) => setTimeout(res, ms));
  const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
  await pause(200);
  const word = [...r.querySelectorAll('.word')].find((w) => w.textContent === text);
  if (!word) return { error: `no word ${text} in “${r.querySelector('.line')?.textContent}”` };
  r.querySelector('.stack').dispatchEvent(new MouseEvent('mouseenter'));
  word.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
  await pause(800);
  const quick = r.querySelector('.popup');
  const out = { quickBand: quick.querySelector('.band')?.textContent ?? '', quickArticle: quick.querySelector('.article')?.className ?? '', quickForms: quick.querySelector('.forms')?.textContent ?? '' };
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true }));
  await pause(1500);
  const p = r.querySelector('.popup');
  return {
    ...out,
    pinned: p.classList.contains('pinned'),
    rank: p.querySelector('.rank')?.textContent ?? '',
    band: p.querySelector('.band')?.textContent ?? '',
    grammar: p.querySelector('.grammar')?.textContent ?? '',
    article: p.querySelector('.panel-head .article')?.textContent ?? '',
    play: !!p.querySelector('button.play'),
    facts: [...p.querySelectorAll('.facts')].map((f) => f.textContent),
    sections: [...p.querySelectorAll('section.dict')].map((s) => ({ title: s.querySelector('.section-head').textContent.replace(/^[▾▸]/, ''), open: s.querySelector('.section-head').getAttribute('aria-expanded') === 'true', text: s.querySelector('.section-body')?.textContent.slice(0, 80) ?? '' })),
  };
};

const UNPIN = () => {
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
  document.querySelector('[data-mitaii="overlay"]')?.shadowRoot.querySelector('.stack')?.dispatchEvent(new MouseEvent('mouseleave'));
  return 1;
};

const SEEK = async (s) => {
  const v = document.querySelector('video');
  await new Promise((done) => { v.addEventListener('seeked', done, { once: true }); v.currentTime = s; setTimeout(done, 3000); });
  v.pause();
  return 1;
};

const LINE = () => document.querySelector('[data-mitaii="overlay"]')?.shadowRoot?.querySelector('.line')?.textContent ?? '';

try {
  await sleep(2000);
  const origin = await h.extensionOrigin();
  const options = `${origin}/options.html`;

  // ------------------------------------------------------------------ your data
  if (h.wants('data')) {
    h.step = 'anki';
    await h.open(`${options}#data`);
    await h.until(() => h.evaluate('/options.html', () => document.querySelector('input[accept^=".apkg"]') ? 1 : null), 'the Your data tab has no Anki file input');
    await h.evaluate('/options.html', CATCH_DOWNLOADS);
    await h.evaluate('/options.html', PUT_FILE, ['input[accept^=".apkg"]', `${site.origin}/sound.apkg`, 'deck.apkg']);
    const summary = await h.until(() => h.evaluate('/options.html', () => {
      const block = document.querySelector('input[accept^=".apkg"]').closest('.data-block');
      const error = block.querySelector('[role="alert"]')?.textContent;
      if (error) return { error };
      return [...block.querySelectorAll('[data-slot="button"]')].some((x) => /Bring in/.test(x.textContent)) ? block.querySelector('.data-status')?.innerText ?? 'ready' : null;
    }), 'the Anki package was not read');
    await h.evaluate('/options.html', CLICK, ['Bring in', '.data-block']);
    const anki = await h.until(() => h.evaluate('/options.html', () => {
      const block = document.querySelector('input[accept^=".apkg"]').closest('.data-block');
      const error = block.querySelector('[role="alert"]')?.textContent;
      if (error) return { error };
      return block.querySelector('.data-result')?.innerText.replace(/\n+/g, ' | ') ?? null;
    }), 'the Anki import did not finish', 60);
    const cards = await h.records('cards');
    const media = await h.records('media');
    const sound = media.find((m) => m.audio);
    assert.ok(cards.length >= 6, `only ${cards.length} cards after the Anki import`);
    assert.ok(sound && Math.abs(sound.audio.durationMs - 1500) < 150, `the imported sound's length was not measured (OfflineAudioContext): ${JSON.stringify(sound?.audio && { ...sound.audio, data: undefined })}`);
    h.say('anki import', `${summary.split('\n')[0]} → ${anki.slice(0, 120)}; sound ${Math.round(sound.audio.durationMs)} ms`);

    // ---- a known-word list
    h.step = 'word list';
    await h.evaluate('/options.html', PUT_FILE, ['input[accept^=".txt"]', `${site.origin}/words.txt`, 'known.txt']);
    await h.until(() => h.evaluate('/options.html', () => [...document.querySelector('input[accept^=".txt"]').closest('.data-block').querySelectorAll('[data-slot="button"]')].some((x) => /^Bring in/.test(x.textContent.trim())) || null), 'the word list was not read');
    await h.evaluate('/options.html', ([sel]) => {
      const block = document.querySelector(sel).closest('.data-block');
      [...block.querySelectorAll('[data-slot="button"]')].find((x) => /^Bring in/.test(x.textContent.trim())).click();
      return 1;
    }, ['input[accept^=".txt"]']);
    const listed = await h.until(() => h.evaluate('/options.html', () => document.querySelector('input[accept^=".txt"]').closest('.data-block').querySelector('.data-result, [role="alert"]')?.innerText.replace(/\n+/g, ' | ') ?? null), 'the word list import did not finish', 60);
    assert.doesNotMatch(listed, /went wrong|error/i, listed);
    const analysed = await h.message({ type: 'analyze', lang: 'de', lines: ['Kino'] });
    const kinoKey = JSON.stringify(analysed).match(/"itemKey":"([^"]+)"/)?.[1];
    const knowledge = await h.records('knowledge');
    const kino = knowledge.find((k) => k.lang === 'de' && k.key === kinoKey);
    assert.ok(kino, `no knowledge record for Kino (${kinoKey}) after the list import`);
    h.say('word list', `${listed.slice(0, 90)}; Kino → ${JSON.stringify(kino).slice(0, 120)}`);

    // ---- a note on a word: in the notes panel, later in the export and the backup
    h.step = 'note';
    await h.message({ type: 'notes:set', note: { lang: 'de', key: kinoKey, word: 'Kino', text: 'e2e: Kino ist das Kino', tags: ['e2e'] } });
    await h.open(`${options}?reload=1#data`);
    await h.evaluate('/options.html', CATCH_DOWNLOADS);
    const notesPanel = await h.until(() => h.evaluate('/options.html', () => { const t = document.body.innerText; return t.includes('Kino ist das Kino') ? t.match(/[^\n]*Kino ist das Kino[^\n]*/)[0] : null; }), 'the note does not show in the notes panel');
    h.say('note', `listed in Your data: “${notesPanel.trim().slice(0, 60)}”`);

    // ---- export everything; open the zip and the .apkg in it
    h.step = 'export';
    await h.evaluate('/options.html', CLICK, ['Download everything']);
    const exported = await h.until(() => h.evaluate('/options.html', () => { const d = window.__downloads.find((x) => x.name.endsWith('.zip')); return d?.done ? d : null; }), 'no export download', 60);
    const zipFile = path.join(tmp, exported.name);
    fs.writeFileSync(zipFile, Buffer.from(exported.base64, 'base64'));
    const listing = execFileSync('unzip', ['-Z1', zipFile], { encoding: 'utf8' }).trim().split('\n');
    const apkgName = listing.find((n) => n.endsWith('.apkg'));
    assert.ok(apkgName, `no .apkg in the export: ${listing.join(', ')}`);
    const outDir = path.join(tmp, 'export');
    execFileSync('unzip', ['-q', '-o', zipFile, '-d', outDir]);
    const apkgDir = path.join(tmp, 'apkg');
    execFileSync('unzip', ['-q', '-o', path.join(outDir, apkgName), '-d', apkgDir]);
    const collection = fs.readdirSync(apkgDir).find((n) => /^collection\.anki2/.test(n));
    const counts = execFileSync('python3', ['-I', '-c', `import sqlite3,sys,json
c = sqlite3.connect(sys.argv[1])
print(json.dumps({t: c.execute('select count(*) from ' + t).fetchone()[0] for t in ['notes', 'cards', 'revlog']} | {'check': c.execute('pragma integrity_check').fetchone()[0]}))`, path.join(apkgDir, collection)], { encoding: 'utf8' });
    const apkg = JSON.parse(counts);
    assert.ok(apkg.notes > 0 && apkg.check === 'ok', `the exported .apkg's collection: ${counts}`);
    const notesCsv = listing.find((n) => /notes.*\.csv$/.test(n));
    const notesText = notesCsv ? fs.readFileSync(path.join(outDir, notesCsv), 'utf8') : '';
    assert.match(notesText, /Kino ist das Kino/, `the note is not in the export (${notesCsv})`);
    h.say('export', `${exported.name}: ${listing.length} files (${listing.filter((n) => !n.includes('/')).join(', ').slice(0, 160)}); ${apkgName}: ${apkg.notes} notes, ${apkg.cards} cards, ${apkg.revlog} answers, integrity ${apkg.check}`);

    // ---- back up, change something, restore
    h.step = 'backup';
    const before = (await h.records('cards')).length;
    const listedBackups = () => h.evaluate('/options.html', () => [...document.querySelectorAll('section[aria-label] ul.data-list > li')].map((li) => li.innerText.replace(/\n+/g, ' | ')));
    const backupsBefore = (await listedBackups()).length;
    await h.evaluate('/options.html', CLICK, ['^Back up now$']);
    const backups = await h.until(async () => { const l = await listedBackups(); return l.length > backupsBefore ? l : null; }, 'the manual backup did not appear in the list');
    // Change the data: drop a card straight from the database.
    const dropped = await h.inExtension(async () => {
      const db = await new Promise((res) => { const r = indexedDB.open('mitaii'); r.onsuccess = () => res(r.result); });
      const tx = db.transaction('cards', 'readwrite');
      const all = await new Promise((res) => { const r = tx.objectStore('cards').getAll(); r.onsuccess = () => res(r.result); });
      tx.objectStore('cards').delete(all[0].id);
      await new Promise((res) => (tx.oncomplete = res));
      db.close();
      return all[0].headword;
    });
    assert.equal((await h.records('cards')).length, before - 1);
    // The newest backup is first: restore it, answering the confirmation.
    await h.evaluate('/options.html', () => { document.querySelector('ul.data-list > li [data-slot="alert-dialog-trigger"], ul.data-list > li button').click(); return 1; });
    await h.until(() => h.evaluate('/options.html', () => document.querySelector('[role="alertdialog"]') ? 1 : null), 'no confirmation before restoring');
    await h.evaluate('/options.html', () => { [...document.querySelectorAll('[role="alertdialog"] button')].find((x) => x.getAttribute('data-variant') === 'solid').click(); return 1; });
    const restored = await h.until(async () => ((await h.records('cards')).length === before ? 1 : null), `restoring did not bring the card “${dropped}” back`, 30);
    const status = await h.evaluate('/options.html', () => [...document.querySelectorAll('.data-status')].map((s) => s.innerText).filter(Boolean).join(' | '));
    const notesAfter = await h.records('notes');
    assert.ok(restored && notesAfter.some((n) => n.text?.includes('Kino ist das Kino')), 'the note did not survive the restore');
    h.say('backup and restore', `${backups[0].slice(0, 70)}; dropped “${dropped}”, restored ${before} cards and the note (${status.slice(0, 60)})`);

    // ---- the daily backup: the alarm is registered; fired now, it makes a daily backup
    h.step = 'alarm';
    const alarm = await h.inExtension(async () => (globalThis.browser ?? chrome).alarms.get('mitaii-backup-check'));
    assert.ok(alarm?.periodInMinutes === 60, `the daily backup alarm is not registered: ${JSON.stringify(alarm)}`);
    await h.inExtension(async () => { await (globalThis.browser ?? chrome).alarms.create('mitaii-backup-check', { when: Date.now() + 1000, periodInMinutes: 60 }); return 1; });
    let visit = 0;
    const daily = await h.until(async () => {
      await h.open(`${options}?visit=${++visit}#data`);
      const l = await listedBackups();
      return l.find((x) => /daily|automatic/i.test(x)) ?? null;
    }, 'firing the alarm made no daily backup', 75);
    h.say('daily backup', `alarm every ${alarm.periodInMinutes} min; fired: “${daily.slice(0, 70)}”`);
    await h.shot('/options.html', 'data');
  }

  // ------------------------------------------------------------------ dictionaries
  if (h.wants('dict')) {
    h.step = 'dictionary import';
    await h.open(`${options}#dictionaries`);
    await h.until(() => h.evaluate('/options.html', () => document.querySelector('.dictionaries input[type="file"]') ? 1 : null), 'no dictionary file input');
    await h.evaluate('/options.html', PUT_FILE, ['.dictionaries input[type="file"]', `${site.origin}/small.zip`, 'small.zip']);
    await h.until(() => h.evaluate('/options.html', (t) => document.querySelector('.dictionaries').innerText.includes(`Added “${t}”`) || null, SMALL_TITLE), 'the small dictionary was not added');
    // The large one, with a timer in the page measuring how long the page is ever held up.
    // Up to two minutes: longer than Firefox's debugging port waits for an answer by default.
    const imported = await h.b.evaluate('/options.html', async ([url, title]) => {
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      let ticks = 0, worst = 0, last = performance.now();
      const timer = setInterval(() => { const now = performance.now(); worst = Math.max(worst, now - last); last = now; ticks++; }, 50);
      const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer());
      const input = document.querySelector('.dictionaries input[type="file"]');
      const dt = new DataTransfer(); dt.items.add(new File([bytes], 'big.zip'));
      const t0 = performance.now();
      last = t0; worst = 0;
      input.files = dt.files; input.dispatchEvent(new Event('change', { bubbles: true }));
      const progress = new Set();
      let bar = false, text = '';
      for (let i = 0; i < 1200; i++) {
        await pause(100);
        text = document.querySelector('.dictionaries').innerText;
        const m = text.match(/Saving… \d+%/);
        if (m) progress.add(m[0]);
        if (document.querySelector('.dictionaries [data-slot="progress"], .dictionaries [role="progressbar"]')) bar = true;
        if (text.includes(`Added “${title}”`) || /went wrong|could not|error/i.test(text)) break;
      }
      clearInterval(timer);
      return { seconds: (performance.now() - t0) / 1000, ticks, worst: Math.round(worst), progress: [...progress], bar, added: text.includes(`Added “${title}”`), tail: text.slice(-300) };
    }, [`${site.origin}/big.zip`, BIG_TITLE], { timeout: 150_000 });
    assert.ok(imported.added, `the large dictionary was not added: ${JSON.stringify(imported)}`);
    assert.ok(imported.worst < 500, `the page was held up for ${imported.worst} ms during the import`);
    assert.ok(imported.progress.length >= 3, `the progress hardly moved: ${imported.progress.join(', ')}`);
    h.say('dictionary import', `${big.entries.toLocaleString('en')} entries, ${(big.jsonBytes / 1e6).toFixed(0)} MB of JSON in ${imported.seconds.toFixed(1)} s; page timer worst gap ${imported.worst} ms over ${imported.ticks} ticks; progress ${imported.progress[0]} … ${imported.progress.at(-1)} (bar ${imported.bar})`);
    await h.shot('/options.html', 'dictionaries');

    // ---- the learner's order: move the small dictionary above the built-in one
    h.step = 'order';
    await h.evaluate('/options.html', CLICK, [`Move ${SMALL_TITLE} up`, '.dictionaries', 'button, [data-slot="button"]']);
    await sleep(500);
    const order = await h.inExtension(async () => (await (globalThis.browser ?? chrome).storage.local.get('dictionaries')).dictionaries?.order ?? null);
    await h.open(`${site.origin}/plain.html`);
    await h.evaluate('plain.html', SEEK, 2);
    await h.until(() => h.evaluate('plain.html', LINE).then((l) => (l.includes('Zeit') ? l : null)), 'no first line on the plain page');
    let panel = await h.evaluate('plain.html', PIN, 'Zeit');
    assert.ok(panel.pinned, `Zeit was not pinned: ${JSON.stringify(panel)}`);
    assert.equal(panel.sections[0]?.title, SMALL_TITLE, `the panel does not follow the learner's order (${JSON.stringify(order)}): ${JSON.stringify(panel.sections)}`);
    assert.ok(panel.sections.some((s) => s.title === 'Built-in dictionary'), 'the built-in dictionary is not stacked under it');
    h.say('stacked', panel.sections.map((s) => `${s.title} (${s.text.slice(0, 30)})`).join(' / '));

    // ---- band, rank, gender and plural, play button (LANG-23, DICT-07, DICT-09)
    h.step = 'facts';
    assert.match(panel.quickBand, /common|rare/i, 'no frequency band in the quick popup');
    assert.match(panel.rank, /most frequent/, 'no rank in the full panel');
    assert.match(panel.quickArticle, /\bf\b/, `the quick popup's article is not marked feminine: ${panel.quickArticle}`);
    assert.match(panel.grammar, /Zeiten/, `no plural in the grammar line: ${panel.grammar}`);
    assert.match(panel.grammar, /der Zeit/, `no genitive in the grammar line: ${panel.grammar}`);
    h.say('facts', `quick: “${panel.quickBand}”, ${panel.quickArticle}, “${panel.quickForms}”; panel: “${panel.rank}”, “${panel.grammar}”`);

    // ---- word audio: the browser's voice (recordings need a permission a test cannot grant)
    h.step = 'audio';
    const voice = await h.evaluate('plain.html', async () => {
      const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
      const spoken = [];
      const synth = globalThis.speechSynthesis;
      const speak = synth?.speak.bind(synth);
      if (synth) synth.speak = (u) => { spoken.push({ text: u.text, lang: u.lang, voice: u.voice?.name ?? '' }); u.addEventListener('start', () => spoken.push('start')); u.addEventListener('end', () => spoken.push('end')); u.addEventListener('error', (e) => spoken.push(`error ${e.error}`)); speak(u); };
      r.querySelector('.popup button.play').click();
      await new Promise((res) => setTimeout(res, 2500));
      const p = r.querySelector('.popup');
      return { spoken, label: [...p.querySelectorAll('.audio-note, .voice, small, .muted')].map((e) => e.textContent).find((t) => /voice|recording/i.test(t)) ?? p.innerText.match(/[^\n]*(voice|recording)[^\n]*/i)?.[0] ?? '', voices: synth?.getVoices().length ?? 0 };
    });
    assert.ok(voice.spoken.length || /recording/i.test(voice.label), `the play button neither spoke nor played: ${JSON.stringify(voice)}`);
    h.say('word audio', `${JSON.stringify(voice.spoken).slice(0, 120)}; label “${voice.label}”; ${voice.voices} voices`);

    // ---- folding: click the small dictionary's name; it stays folded for the next word
    h.step = 'fold';
    await h.evaluate('plain.html', (title) => { [...document.querySelector('[data-mitaii="overlay"]').shadowRoot.querySelectorAll('.popup .section-head')].find((x) => x.textContent.includes(title)).click(); return 1; }, SMALL_TITLE);
    await sleep(600);
    await h.evaluate('plain.html', UNPIN);
    panel = await h.evaluate('plain.html', PIN, 'heute');
    const folded = panel.sections.find((s) => s.title === SMALL_TITLE);
    assert.ok(folded && !folded.open, `the small dictionary did not stay folded: ${JSON.stringify(panel.sections)}`);
    const collapsed = await h.inExtension(async () => (await (globalThis.browser ?? chrome).storage.local.get('dictionaries')).dictionaries?.collapsed ?? []);
    h.say('fold', `folded for “heute” too (${collapsed.length} folded in settings)`);

    // ---- a note from the word popup (KNOW-23): written in the pinned panel, saved, shown again
    h.step = 'popup note';
    const written = await h.evaluate('plain.html', async () => {
      const pause = (ms) => new Promise((res) => setTimeout(res, ms));
      const p = document.querySelector('[data-mitaii="overlay"]').shadowRoot.querySelector('.popup');
      const add = [...p.querySelectorAll('.note button')].find((x) => /note/i.test(x.textContent));
      if (!add) return { error: `no note button: ${p.querySelector('.note')?.outerHTML ?? 'no .note'}` };
      add.click();
      await pause(300);
      const input = p.querySelector('textarea.note-input');
      input.value = 'e2e: heute = today';
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));
      await pause(1000);
      return { shown: p.querySelector('.note .note-text')?.textContent ?? '', editing: !!p.querySelector('textarea.note-input') };
    });
    assert.equal(written.shown, 'e2e: heute = today', `the note written in the popup does not show: ${JSON.stringify(written)}`);
    await h.evaluate('plain.html', UNPIN);
    const again = await h.evaluate('plain.html', PIN, 'heute');
    const shownAgain = await h.evaluate('plain.html', () => document.querySelector('[data-mitaii="overlay"]').shadowRoot.querySelector('.popup .note .note-text')?.textContent ?? '');
    const savedNotes = await h.records('notes');
    assert.ok(again.pinned && shownAgain === 'e2e: heute = today' && savedNotes.some((n) => n.text === 'e2e: heute = today'), `the popup note was not kept: ${shownAgain}, ${JSON.stringify(savedNotes).slice(0, 200)}`);
    h.say('popup note', `written in the panel, saved (${savedNotes.length} notes) and shown again on the next pin`);
    await h.shot('plain.html', 'panel');
    await h.evaluate('plain.html', UNPIN);

    // ---- monolingual definitions (DICT-12): German definitions, labelled
    h.step = 'monolingual';
    await h.inExtension(async () => { await (globalThis.browser ?? chrome).storage.local.set({ glossLanguage: { lang: '', monolingual: true } }); return 1; });
    await h.open(`${site.origin}/plain.html`);
    await h.evaluate('plain.html', SEEK, 2);
    await h.until(() => h.evaluate('plain.html', LINE).then((l) => (l.includes('Zeit') ? l : null)), 'no first line after turning monolingual definitions on');
    panel = await h.until(async () => { const p = await h.evaluate('plain.html', PIN, 'Zeit'); return p?.facts?.some((f) => /German/.test(f)) ? p : { error: JSON.stringify(p) }; }, 'no “Meanings in German” label with monolingual definitions on', 10);
    const pack = panel.sections.find((s) => s.title === 'Built-in dictionary');
    assert.ok(panel.facts.some((f) => /German/.test(f)), `no “Meanings in German” label with monolingual definitions on: ${JSON.stringify(panel)}`);
    h.say('monolingual', `${panel.facts.find((f) => /German/.test(f))}: “${pack?.text.slice(0, 60)}”`);
    await h.evaluate('plain.html', UNPIN);
    await h.inExtension(async () => { await (globalThis.browser ?? chrome).storage.local.set({ glossLanguage: { lang: '', monolingual: false } }); return 1; });

    // ---- lookup on an ordinary page with Shift held (DICT-14)
    h.step = 'page lookup';
    await h.open(`${site.origin}/text.html`);
    await sleep(1500);
    const looked = await h.until(() => h.evaluate('text.html', async (point) => {
      const at = ((sel, word) => {
        const el = document.querySelector(sel);
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          const i = n.data.indexOf(word);
          if (i < 0) continue;
          const range = document.createRange(); range.setStart(n, i + 1); range.setEnd(n, i + 2);
          const r = range.getBoundingClientRect();
          return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        }
        return null;
      })('#p', 'Kino');
      const target = document.elementFromPoint(at.x, at.y);
      target.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: at.x, clientY: at.y, shiftKey: true }));
      await new Promise((res) => setTimeout(res, 1200));
      const hosts = [...document.querySelectorAll('[data-mitaii]')];
      const popup = hosts.map((x) => x.shadowRoot?.querySelector('.popup')).find((p) => p && p.innerText.trim());
      const marked = typeof CSS !== 'undefined' && CSS.highlights ? [...CSS.highlights.keys()] : null;
      return popup ? { text: popup.innerText.replace(/\n+/g, ' | ').slice(0, 120), marked } : { error: `no popup (${hosts.length} mitaii elements)` };
    }), 'Shift-pointing at “Kino” on an ordinary page showed nothing', 20);
    assert.match(looked.text, /Kino/, looked.text);
    h.say('page lookup', `“${looked.text}”; highlights: ${JSON.stringify(looked.marked)}`);
    await h.shot('text.html', 'page-lookup');
  }

  // ------------------------------------------------------------------ engine crash
  if (h.wants('crash')) {
    h.step = 'crash';
    if (!(await b.tabs()).some((u) => u.startsWith(origin))) await h.open(options);
    const crashed = await h.message({ type: 'e2e:crashEngine' });
    assert.match(crashed.message, /crash/i, `the engine did not crash: ${JSON.stringify(crashed)}`);
    const after = await h.message({ type: 'analyze', lang: 'de', lines: ['Wir gehen morgen zusammen ins Kino.'] });
    const words = JSON.stringify(after).match(/"itemKey":"[^"]+"/g) ?? [];
    assert.ok(words.length >= 4, `the first lookup after the crash failed: ${JSON.stringify(after).slice(0, 300)}`);
    await h.open(`${site.origin}/plain.html`);
    await h.evaluate('plain.html', SEEK, 2);
    await h.until(() => h.evaluate('plain.html', LINE).then((l) => (l.includes('Zeit') ? l : null)), 'no subtitles after the crash');
    const popup = await h.evaluate('plain.html', async () => {
      const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
      const word = [...r.querySelectorAll('.word')].find((w) => w.textContent === 'leider');
      r.querySelector('.stack').dispatchEvent(new MouseEvent('mouseenter'));
      word.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
      await new Promise((res) => setTimeout(res, 900));
      return r.querySelector('.popup').innerText.replace(/\n+/g, ' | ');
    });
    assert.ok(popup.length > 10, `no lookup on the page after the crash: ${popup}`);
    h.say('engine crash', `“${crashed.message.slice(0, 80)}” (restarts ${crashed.restartsBefore} → ${crashed.restartsAfter}); then ${words.length} words analysed, popup “${popup.slice(0, 50)}”`);
  }

  // ------------------------------------------------------------------ beginner path and the toolbar popup
  if (h.wants('beginner')) {
    h.step = 'starter deck';
    await h.open(`${origin}/onboarding.html?step=beginner`);
    await h.until(() => h.evaluate('/onboarding.html', () => [...document.querySelectorAll('[data-slot="button"]')].some((x) => x.textContent === 'Add these cards') || null), 'no starter deck on the beginner page');
    const voices = await h.evaluate('/onboarding.html', async () => {
      const synth = globalThis.speechSynthesis;
      if (!synth) return { voices: 'none (no speechSynthesis)' };
      await new Promise((res) => { if (synth.getVoices().length) res(); else { synth.addEventListener('voiceschanged', res, { once: true }); setTimeout(res, 2000); } });
      const de = synth.getVoices().filter((v) => v.lang.startsWith('de'));
      return { voices: synth.getVoices().length, german: de.map((v) => v.name).slice(0, 3) };
    });
    await h.evaluate('/onboarding.html', () => { [...document.querySelectorAll('[data-slot="segmented-control-item"], [role="radio"]')].find((x) => x.textContent.trim() === '50')?.click(); return 1; });
    await h.evaluate('/onboarding.html', CLICK, ['^Add these cards$']);
    const added = await h.until(() => h.evaluate('/onboarding.html', () => { const s = document.querySelector('.starter [role="status"]')?.textContent; return s && /\d/.test(s) ? s : null; }), 'the starter deck was not added', 60);
    const starter = (await h.records('cards')).filter((c) => c.scenes?.some((s) => s.source?.title === 'Starter deck') || c.source === 'Starter deck' || JSON.stringify(c).includes('Starter deck'));
    assert.ok(starter.length > 0, `no starter cards in the database (${added})`);
    await h.open(`${origin}/review.html`);
    const review = await h.until(() => h.evaluate('/review.html', () => { const t = document.body.innerText; return t.length > 40 ? t.replace(/\n+/g, ' | ').slice(0, 300) : null; }), 'the review page did not draw');
    const front = starter.map((c) => c.headword);
    assert.ok(front.some((w) => review.includes(w)) || /new/i.test(review), `no starter card in reviews: ${review}`);
    h.say('starter deck', `“${added}” (${starter.length} in the database); reviews: “${review.slice(0, 120)}”; voices: ${JSON.stringify(voices)}`);
    await h.shot('/review.html', 'starter-review');

    // ---- the toolbar popup for the video tab: open popup.html in a background tab of the same window
    h.step = 'popup estimate';
    await h.open(options);
    await h.inExtension(async (url) => { await (globalThis.browser ?? chrome).tabs.create({ url, active: true }); return 1; }, `${site.origin}/plain.html?popup`);
    await h.until(() => h.evaluate('plain.html?popup', LINE).then((l) => (l ? l : null)), 'no subtitles in the video tab');
    // Let a few lines play, as a learner would.
    await h.evaluate('plain.html?popup', () => { document.querySelector('video').play(); return 1; });
    await sleep(3000);
    await h.evaluate('plain.html?popup', async () => {
      const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
      const word = r.querySelectorAll('.word')[1];
      r.querySelector('.stack').dispatchEvent(new MouseEvent('mouseenter'));
      word.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
      await new Promise((res) => setTimeout(res, 900));
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', code: 'KeyK', bubbles: true }));
      await new Promise((res) => setTimeout(res, 600));
      r.querySelector('.stack').dispatchEvent(new MouseEvent('mouseleave'));
      return 1;
    });
    await h.inExtension(async (url) => { await (globalThis.browser ?? chrome).tabs.create({ url, active: false }); return 1; }, `${origin}/popup.html`);
    const estimate = await h.until(() => h.evaluate('/popup.html', () => { const t = document.body.innerText; return /You know \d+%/.test(t) ? t.match(/[^\n]*You know[^\n]*(\n[^\n]*){0,2}/)[0].replace(/\n+/g, ' | ') : null; }), 'the toolbar popup shows no comprehension figure for the video tab', 40);
    h.say('popup estimate', estimate);
    await h.shot('/popup.html', 'popup');
  }

  console.log(`\nAll data checks passed in ${b.version}.`);
} catch (error) {
  console.error(`\n✗ failed at ${h.step}: ${error.message}`);
  if (process.env.E2E_DEBUG) console.error(error.stack);
  process.exitCode = 1;
} finally {
  await b.close();
  site.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
