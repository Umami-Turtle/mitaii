// Setting up (wave 9, W47), with a fresh profile and the usual test build: the settings search,
// settings for each language, a level preset, a pasted text and the first tips over the video.
//
// - search   UX-10: "retention" typed in the search at the top of Settings (on the About tab) lists
//            "Target retention"; a real Enter opens the Reviews tab and puts the focus on its control,
//            which is marked for a moment.
// - coach    ONB-09: on the local video, the first hover on a word brings the first tip ("Press … to
//            save this word"); "Got it" puts it away for good: after a reload and another hover it
//            does not come back.
// - perlang  UX-11: "Settings for" Japanese and "Blur the translation" turned off there, through the
//            page; German keeps the blur. The overlay follows: the translation is blurred over a
//            German video and clear over a Japanese one, and a German value changed while the video
//            plays reaches the overlay at once.
// - level    ONB-11: "A1" chosen in Settings → What you know takes the most common German words as
//            known (assumed, logged with the level as the source); Undo takes every one of them back.
// - paste    ONB-08: a pasted German text shows its words first, names and numbers left out; "Take
//            them as known" takes them as known (logged with the pasted text as the source).
//
//   node wave9-setup.mjs <chromium|firefox> [--shots dir] [--only search,coach,perlang,level,paste] [--no-build]
import assert from 'node:assert/strict';
import { setUp, sleep } from './lib/harness.mjs';
import { firefoxChrome, press } from './lib/keys.mjs';

const h = await setUp('wave9-setup.mjs');
const { b, site } = h;
const OPTIONS = 'options.html?w47'; // not the harness's helper tab, which is options.html?e2e-helper

// ------------------------------------------------------------------ page-side helpers

const SEEK = async ([s, play]) => {
  const v = document.querySelector('video');
  await new Promise((done) => { v.addEventListener('seeked', done, { once: true }); v.currentTime = s; setTimeout(done, 3000); });
  if (play) await v.play().catch(() => {}); else v.pause();
  return 1;
};

const LINE = () => {
  const r = document.querySelector('[data-mitaii="overlay"]')?.shadowRoot;
  const line = r?.querySelector('.line');
  if (!line || line.hidden || !line.querySelector('.word')) return null;
  return { text: line.textContent, words: [...line.querySelectorAll('.word')].map((w) => w.textContent) };
};

/** The overlay's translation line: blurred unless it has the class `clear`. */
const TRANSLATION = () => {
  const el = document.querySelector('[data-mitaii="overlay"]')?.shadowRoot?.querySelector('.translation');
  return el ? { clear: el.classList.contains('clear'), filter: getComputedStyle(el).filter } : null;
};

/** The tip over the video, if one shows. */
const TIP = () => {
  const box = document.querySelector('[data-mitaii="overlay"]')?.shadowRoot?.querySelector('.coach');
  if (!box || box.hidden) return null;
  const r = box.getBoundingClientRect();
  return { tip: box.dataset.tip, text: box.querySelector('.coach-text')?.textContent, role: box.getAttribute('role'), label: box.getAttribute('aria-label'), live: box.parentElement?.querySelector('.coach-live')?.textContent ?? box.querySelector('.coach-live')?.textContent ?? null, buttons: [...box.querySelectorAll('button')].map((x) => x.textContent), top: Math.round(r.top), height: Math.round(r.height) };
};

const GOT_IT = () => {
  const box = document.querySelector('[data-mitaii="overlay"]').shadowRoot.querySelector('.coach');
  const button = [...box.querySelectorAll('button')].find((x) => x.textContent === 'Got it');
  if (!button) throw new Error('no “Got it” on the tip');
  button.click();
  return 1;
};

/** Rests the pointer on a word of the line until the quick popup shows, then takes it away. */
const HOVER = async (text) => {
  const pause = (ms) => new Promise((res) => setTimeout(res, ms));
  const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
  const word = [...r.querySelectorAll('.word')].find((w) => w.textContent === text);
  if (!word) return { error: `no word ${text} in “${r.querySelector('.line')?.textContent}”` };
  r.querySelector('.stack').dispatchEvent(new MouseEvent('mouseenter'));
  word.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
  let popup = null;
  for (let i = 0; i < 40 && !popup; i++) { await pause(100); const p = r.querySelector('.popup'); popup = p && !p.hidden && p.textContent ? p.textContent : null; }
  await pause(800);
  word.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }));
  r.querySelector('.stack').dispatchEvent(new MouseEvent('mouseleave'));
  return { popup };
};

/** Types into the first element matching `selector` as React sees typing (the native value setter, then `input`). */
const TYPE = ([selector, value]) => {
  const el = document.querySelector(selector);
  if (!el) throw new Error(`no ${selector}`);
  el.focus();
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  return 1;
};


/**
 * Opens the ui-sdk select named `name` and picks the option whose text matches `option`; checks the
 * select shows it. A click opens it; pointer events and ArrowDown are tried if it did not. (No `eval`
 * in page-side helpers: the extension page's CSP refuses it in Firefox.)
 */
const PICK = async ([name, option]) => {
  const pause = (ms) => new Promise((res) => setTimeout(res, ms));
  const named = (el) => el.getAttribute('aria-label') ?? (el.getAttribute('aria-labelledby') ?? '').split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? '').join(' ').trim();
  const re = new RegExp(option);
  const trigger = [...document.querySelectorAll('[role="combobox"]')].find((el) => named(el) === name);
  if (!trigger) throw new Error(`no select “${name}”; selects: ${[...document.querySelectorAll('[role="combobox"]')].map(named).join(', ')}`);
  const shown = () => [...document.querySelectorAll('[role="option"]')].find((o) => re.test(o.textContent) && o.getClientRects().length);
  const opens = [
    () => trigger.click(),
    () => {
      for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup']) trigger.dispatchEvent(new (type.startsWith('pointer') ? PointerEvent : MouseEvent)(type, { bubbles: true, cancelable: true, composed: true, button: 0, pointerType: 'mouse', isPrimary: true }));
      trigger.click();
    },
    () => { trigger.focus(); trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', code: 'ArrowDown', bubbles: true, cancelable: true })); },
  ];
  const tried = [];
  for (const open of opens) {
    trigger.focus();
    open();
    let pick;
    for (let i = 0; i < 20 && !pick; i++) { await pause(100); pick = shown(); }
    tried.push(`${trigger.getAttribute('aria-expanded')}:${Boolean(pick)}`);
    if (!pick) continue;
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup']) pick.dispatchEvent(new (type.startsWith('pointer') ? PointerEvent : MouseEvent)(type, { bubbles: true, cancelable: true, composed: true, button: 0, pointerType: 'mouse', isPrimary: true }));
    pick.click();
    let took = false;
    for (let i = 0; i < 20 && !took; i++) { await pause(100); took = re.test(trigger.textContent.trim()); }
    // It must stay picked (Firefox has been seen to show the pick and then go back).
    await pause(800);
    tried.push(`picked ${took}, then “${trigger.textContent.trim()}”, open ${trigger.getAttribute('aria-expanded')}`);
    if (took && re.test(trigger.textContent.trim())) return trigger.textContent.trim();
    if (trigger.getAttribute('aria-expanded') === 'true') document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await pause(200);
  }
  throw new Error(`could not pick /${option}/ in “${name}” (tries ${tried.join(', ')}; shows “${trigger.textContent.trim()}”)`);
};

/** Clicks the ui-sdk button (or link) whose text or label matches `pattern`. */
const CLICK = ([pattern, scope = 'body']) => {
  const re = new RegExp(pattern);
  const button = [...(document.querySelector(scope)?.querySelectorAll('[data-slot="button"], button, a') ?? [])].find((x) => re.test(x.textContent) || re.test(x.getAttribute('aria-label') ?? ''));
  if (!button) throw new Error(`no button /${pattern}/ in ${scope}`);
  if (button.disabled || button.getAttribute('aria-disabled') === 'true') throw new Error(`button /${pattern}/ is disabled`);
  button.click();
  return button.textContent;
};

const SWITCH = (name) => {
  const el = [...document.querySelectorAll('[role="switch"]')].find((s) => (s.closest('[data-slot="field"]')?.textContent ?? s.getAttribute('aria-label') ?? '').includes(name));
  return el ? { checked: el.getAttribute('aria-checked') } : null;
};

const CLICK_SWITCH = (name) => {
  const el = [...document.querySelectorAll('[role="switch"]')].find((s) => (s.closest('[data-slot="field"]')?.textContent ?? '').includes(name));
  if (!el) throw new Error(`no switch “${name}”`);
  el.click();
  return el.getAttribute('aria-checked');
};

const TEXT = (selector) => document.querySelector(selector)?.innerText.replace(/\n+/g, ' | ') ?? null;

// ------------------------------------------------------------------ background helpers

const getStore = (key) => h.inExtension(async (k) => (await (globalThis.browser ?? chrome).storage.local.get(k))[k] ?? null, key);
const setTarget = (lang) => h.inExtension(async (l) => { const api = globalThis.browser ?? chrome; const { settings } = await api.storage.local.get('settings'); await api.storage.local.set({ settings: { ...settings, targetLang: l } }); return 1; }, lang);
const setWatching = (change) => h.inExtension(async (c) => { const api = globalThis.browser ?? chrome; const { watching } = await api.storage.local.get('watching'); await api.storage.local.set({ watching: { ...watching, ...c } }); return 1; }, change);
/** The keys of words taken as known by a seeding from `source`, and still taken as known. */
async function seededBy(source) {
  const events = (await h.records('events')).filter((e) => e.lang === 'de' && e.type === 'assumeKnown' && e.source === source);
  const known = new Map((await h.records('knowledge')).filter((r) => r.lang === 'de').map((r) => [r.key, r]));
  const keys = [...new Set(events.map((e) => e.key))];
  return { logged: keys.length, still: keys.filter((k) => known.get(k)?.state === 'known' && !known.get(k)?.confirmed).length, keys };
}

// ------------------------------------------------------------------ tabs

/** Opens a page in a tab of its own, made by the extension, closing older tabs of that page (never the helper). */
async function go(url) {
  await h.inExtension(async (u) => {
    const api = globalThis.browser ?? chrome;
    const target = new URL(u);
    const old = (await api.tabs.query({})).filter((t) => t.url && !t.url.includes('e2e-helper') && new URL(t.url).pathname === target.pathname);
    if (old.length) await api.tabs.remove(old.map((t) => t.id));
    await api.tabs.create({ url: u, active: true });
    return 1;
  }, url);
  const part = url.replace(/^[a-z-]+:\/\/[^/]+/, '').replace(/#.*/, '');
  await h.until(async () => (await b.tabs()).some((u) => u.includes(part)) && (await h.evaluate(part, () => document.readyState === 'complete')), `${url} did not load`);
  await focusTab(part);
  return part;
}

/** Gives the tab the focus a learner's tab has (the hidden test window does not get it by itself). */
async function focusTab(part) {
  if (b.name === 'chromium') {
    const page = (await b.browser.pages()).find((p) => p.url().includes(part));
    await page?.bringToFront();
    await page?.evaluate(() => window.focus());
    return;
  }
  await firefoxChrome(b.rdp, `
    const win = Services.wm.getMostRecentWindow('navigator:browser');
    const tab = win.gBrowser.tabs.find((t) => t.linkedBrowser.currentURI.spec.includes(${JSON.stringify(part)}));
    if (!tab) return { error: 'no tab' };
    win.gBrowser.selectedTab = tab;
    win.focus();
    tab.linkedBrowser.focus();
    await new Promise((r) => win.setTimeout(r, 300));
    return { ok: true };
  `);
}

async function openVideo(page = 'plain.html') {
  await go(`${site.origin}/${page}`);
  await h.until(() => h.evaluate(page, LINE), `no subtitle line over ${page}`, 30);
  await h.evaluate(page, SEEK, [2, false]); // the first line shows from 1 s to 4.5 s
  return h.until(() => h.evaluate(page, LINE), `no subtitle line over ${page} after seeking`, 10);
}

async function settings(section) {
  const origin = await h.extensionOrigin();
  await go(`${origin}/${OPTIONS}#${section}`);
  await h.until(() => h.evaluate(OPTIONS, () => document.querySelector('[role="combobox"]') && document.querySelector(`[data-section-panel]`) ? 1 : null), 'the settings page did not draw', 20);
}

await h.closeWelcome();
await setTarget('de');

try {
  // ------------------------------------------------------------------ search

  if (h.wants('search')) {
    await settings('about');
    const search = `input[aria-label="Search settings"]`;
    await h.evaluate(OPTIONS, TYPE, [search, 'retention']);
    const hits = await h.until(() => h.evaluate(OPTIONS, () => {
      const list = document.querySelector('[role="listbox"][aria-label="Matching settings"]');
      return list && !list.hidden && list.querySelector('[role="option"]') ? [...list.querySelectorAll('[role="option"]')].map((o) => o.textContent) : null;
    }), 'the search listed nothing for “retention”', 10);
    assert.match(hits[0], /^Target retention/, JSON.stringify(hits));
    await h.shot(OPTIONS, 'search');
    await h.evaluate(OPTIONS, (s) => { document.querySelector(s).focus(); return 1; }, search);
    await press(b, OPTIONS, 'Enter');
    const found = await h.until(() => h.evaluate(OPTIONS, () => {
      const active = document.activeElement;
      const marked = active?.closest('[data-found]');
      if (!marked) return null;
      return { hash: location.hash, field: active.closest('[data-slot="field"]')?.textContent.slice(0, 80), tag: active.tagName, role: active.getAttribute('role'), tab: document.querySelector('[role="tab"][aria-selected="true"]')?.textContent };
    }), 'Enter on the hit did not move the focus to the setting', 10);
    assert.equal(found.hash, '#review');
    assert.equal(found.tab, 'Reviews');
    assert.match(found.field, /Target retention/);
    await h.shot(OPTIONS, 'search-found');
    h.say('search', `“retention” lists ${hits.length} setting(s), first “${hits[0].slice(0, 40)}…”; a real Enter opened “${found.tab}” (${found.hash}) and focused the ${found.tag.toLowerCase()} of “${found.field.slice(0, 30)}…”, marked`);
    // Nothing found says so.
    await h.evaluate(OPTIONS, TYPE, [search, 'zzzzqq']);
    const empty = await h.until(() => h.evaluate(OPTIONS, () => [...document.querySelectorAll('[data-slot="command-empty"], .settings-search [role="status"], .settings-search p')].map((x) => x.textContent).find((t) => /No setting matches/.test(t)) ?? null), 'no “No setting matches”', 10);
    h.say('search', `nothing found says “${empty}”`);
  }

  // ------------------------------------------------------------------ coach

  if (h.wants('coach')) {
    assert.equal((await getStore('coach'))?.done?.length ?? 0, 0, 'a fresh profile has seen no tip');
    const line = await openVideo();
    assert.equal(await h.evaluate('plain.html', TIP), null, 'no tip before the first hover');
    const word = line.words.find((w) => /^[A-ZÄÖÜa-zäöüß]{4,}$/.test(w)) ?? line.words[0];
    const hovered = await h.evaluate('plain.html', HOVER, word);
    assert.ok(hovered.popup, `no quick popup on “${word}”: ${JSON.stringify(hovered)}`);
    const tip = await h.until(() => h.evaluate('plain.html', TIP), 'no tip after the first hover', 10);
    assert.equal(tip.tip, 'save', JSON.stringify(tip));
    assert.match(tip.text, /^Press .+ to save this word as a flashcard, with the line it came from\.$/, tip.text);
    assert.equal(tip.role, 'note');
    assert.deepEqual(tip.buttons, ['Got it', 'No more tips']);
    assert.match(tip.live ?? '', /^Tip: Press/, 'the tip is said to a screen reader');
    await h.shot('plain.html', 'coach-tip');
    // With the word's panel open beside the video or in it, the tip keeps clear of it.
    const rects = await h.until(() => h.evaluate('plain.html', (word) => {
      const r = document.querySelector('[data-mitaii="overlay"]').shadowRoot;
      const panel = r.querySelector('.popup.pinned');
      if (!panel) { [...r.querySelectorAll('.word')].find((w) => w.textContent === word)?.click(); return null; }
      const box = (el) => { const b = el.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom }; };
      const tip = r.querySelector('.coach');
      return tip.hidden ? { error: 'the tip went away' } : { panel: box(panel), tip: box(tip) };
    }, word), 'the word panel did not open beside the tip', 10);
    assert.ok(rects.tip.right <= rects.panel.left || rects.tip.left >= rects.panel.right || rects.tip.bottom <= rects.panel.top, `the tip covers the word panel: ${JSON.stringify(rects)}`);
    await h.shot('plain.html', 'coach-panel');
    await h.evaluate('plain.html', GOT_IT);
    await h.until(async () => ((await h.evaluate('plain.html', TIP)) ? null : 1), '“Got it” did not put the tip away', 5);
    const saved = await h.until(async () => { const c = await getStore('coach'); return c?.done?.includes('save') ? c : null; }, 'the tip was not saved as done', 10);
    h.say('coach', `the first hover on “${word}” showed “${tip.text}” (a note at the top of the video, ${tip.top}px down, with “Got it” and “No more tips”); “Got it” put it away for good (done: ${saved.done.join(', ')})`);

    const again = await openVideo();
    const word2 = again.words.find((w) => /^[A-ZÄÖÜa-zäöüß]{4,}$/.test(w)) ?? again.words[0];
    const hovered2 = await h.evaluate('plain.html', HOVER, word2);
    assert.ok(hovered2.popup, `no quick popup on “${word2}” after the reload`);
    await sleep(2000);
    const after = await h.evaluate('plain.html', TIP);
    assert.notEqual(after?.tip, 'save', `the save tip came back after a reload: ${JSON.stringify(after)}`);
    await h.shot('plain.html', 'coach-reload');
    h.say('coach', `after a reload and a hover on “${word2}” the tip did not come back (showing: ${after?.tip ?? 'nothing'})`);

    // "Show tips again" in Settings → Watching starts them over.
    await settings('general');
    await h.until(() => h.evaluate(OPTIONS, CLICK, ['^Show tips again$']), 'no “Show tips again” button', 15);
    await h.until(async () => (((await getStore('coach'))?.done?.length ?? 0) === 0 ? 1 : null), '“Show tips again” did not start the tips over', 10);
    h.say('coach', '“Show tips again” in Settings starts the tips over');
  }

  // ------------------------------------------------------------------ perlang

  if (h.wants('perlang')) {
    await settings('general');
    await h.until(() => h.evaluate(OPTIONS, SWITCH, 'Blur the translation'), 'no “Blur the translation” switch', 15);
    const picked = await h.evaluate(OPTIONS, PICK, ['Settings for', '^Japanese$']);
    const blurJa = await h.until(async () => { const s = await h.evaluate(OPTIONS, SWITCH, 'Blur the translation'); const note = await h.evaluate(OPTIONS, TEXT, '.per-language p[role="status"]'); return s && /^Japanese (has|uses)/.test(note ?? '') ? { ...s, note } : { error: `switch ${JSON.stringify(s)}, note “${note}”` }; }, 'the settings did not switch to Japanese', 10);
    assert.equal(blurJa.checked, 'true');
    await h.evaluate(OPTIONS, CLICK_SWITCH, 'Blur the translation');
    const stored = await h.until(async () => { const w = await getStore('watching'); return w?.languages?.ja?.blurTranslation === false ? w : null; }, 'turning blur off for Japanese was not saved', 10);
    assert.equal(stored.languages.de, undefined, 'German has no own value');
    assert.notEqual(stored.overrides?.blurTranslation, false, 'the value for all languages stays on');
    await h.shot(OPTIONS, 'perlang');
    h.say('perlang', `“Settings for” ${picked}: “${blurJa.note}”; “Blur the translation” off for Japanese only (saved as watching.languages.ja; German and all languages keep the blur)`);

    const de = await (async () => { await openVideo(); return h.until(() => h.evaluate('plain.html', TRANSLATION), 'no translation line over the German video', 10); })();
    assert.equal(de.clear, false, `German keeps the blur: ${JSON.stringify(de)}`);
    await setTarget('ja');
    await go(`${site.origin}/lang-ja.html`);
    const ja = await h.until(() => h.evaluate('lang-ja.html', TRANSLATION), 'no overlay over the Japanese video', 30);
    assert.equal(ja.clear, true, `Japanese has the blur off: ${JSON.stringify(ja)}`);
    await h.shot('lang-ja.html', 'perlang-ja');
    await setTarget('de');
    await openVideo();
    assert.equal((await h.evaluate('plain.html', TRANSLATION)).clear, false);
    // A German value changed while the German video plays reaches the overlay at once.
    await setWatching({ languages: { ...stored.languages, de: { blurTranslation: false } } });
    await h.until(async () => ((await h.evaluate('plain.html', TRANSLATION))?.clear ? 1 : null), 'the overlay did not follow the German value', 10);
    await setWatching({ languages: stored.languages });
    await h.until(async () => ((await h.evaluate('plain.html', TRANSLATION))?.clear === false ? 1 : null), 'the overlay did not go back to the blur', 10);
    h.say('perlang', `the overlay follows: blurred over the German video (filter ${de.filter}), clear over the Japanese one; a German value set while the video plays shows at once`);
  }

  // ------------------------------------------------------------------ level

  if (h.wants('level')) {
    await settings('level');
    await h.until(() => h.evaluate(OPTIONS, () => ([...document.querySelectorAll('h2, h3')].some((x) => x.textContent === 'Choose your level') ? 1 : null)), 'no “Choose your level” on What you know', 15);
    await h.evaluate(OPTIONS, PICK, ['Your level', '^A1 \\(about 650 words\\)$']);
    await h.evaluate(OPTIONS, CLICK, ['^Take these words as known$']);
    const done = await h.until(() => h.evaluate(OPTIONS, () => [...document.querySelectorAll('[role="status"], p')].map((x) => x.textContent).find((t) => /words? (is|are) now taken as known, from the level you chose/.test(t)) ?? null), 'the level did not say how many words it took', 60);
    const seeded = await seededBy('onboarding:level-preset');
    const count = Number(done.match(/^([\d,]+)/)[1].replace(/,/g, ''));
    assert.ok(seeded.still > 0, JSON.stringify(seeded).slice(0, 200));
    assert.equal(seeded.still, count, `the page says ${count}, the database has ${seeded.still}`);
    // A1 is about 650 words; the first 80% by frequency rank (520) are taken. Entries of one headword
    // share its rank, so the count of words is a little higher than the rank.
    assert.ok(count >= 300 && count <= 800, `A1 takes the words up to rank 520: ${count}`);
    const why = await h.message({ type: 'knowledge:explain', lang: 'de', key: seeded.keys[0] });
    assert.equal(why.text, 'Taken as known from the level you chose. Look it up and it stops counting as known.', JSON.stringify(why));
    const onboarding = await getStore('onboarding');
    assert.equal(onboarding?.levels?.de?.name, 'A1', JSON.stringify(onboarding?.levels));
    await h.shot(OPTIONS, 'level');
    h.say('level', `A1 took ${count} words as known (“${done.slice(0, 60)}…”); the database logs them with the level as the source and explains “${why.text}”`);
    await h.evaluate(OPTIONS, CLICK, ['^Undo$', '.level-preset']);
    const undone = await h.until(() => h.evaluate(OPTIONS, () => [...document.querySelectorAll('[role="status"], p')].map((x) => x.textContent).find((t) => /back to how (it was|they were)/.test(t)) ?? null), 'Undo did not say it was done', 30);
    const after = await seededBy('onboarding:level-preset');
    assert.equal(after.still, 0, `Undo left ${after.still} words taken as known`);
    assert.equal((await getStore('onboarding'))?.levels?.de, undefined, 'the level is forgotten');
    h.say('level', `Undo: “${undone}”, none of them is still taken as known`);
  }

  // ------------------------------------------------------------------ paste

  if (h.wants('paste')) {
    await settings('level');
    const pasted = 'Anna hat heute leider keine Zeit.\nSie geht morgen mit dem Hund in den Park. Er ist 3 Jahre alt.';
    await h.until(() => h.evaluate(OPTIONS, TYPE, ['.paste-text textarea', pasted]), 'no text box for the pasted text', 15);
    const boxes = await h.evaluate(OPTIONS, () => [...document.querySelectorAll('textarea')].map((x) => ({ lang: x.getAttribute('lang'), in: x.closest('section')?.className, name: x.getAttribute('aria-labelledby') })));
    assert.equal(boxes.find((x) => /paste-text/.test(x.in ?? ''))?.lang, 'de', JSON.stringify(boxes));
    await h.evaluate(OPTIONS, CLICK, ['^Find the words$']);
    const preview = await h.until(() => h.evaluate(OPTIONS, () => { const p = document.querySelector('.paste-preview'); return p && /found/.test(p.textContent) ? { text: p.innerText.replace(/\n+/g, ' | '), sampleLang: p.querySelector('[lang]')?.getAttribute('lang') } : null; }), 'no preview of the pasted words', 30);
    assert.match(preview.text, /different words found/, preview.text);
    assert.ok(!/\bAnna\b/.test(preview.text), `a name is left out: ${preview.text}`);
    assert.ok(!/\b3\b/.test(preview.text.replace(/^\d+/, '')), `a number is left out: ${preview.text}`);
    assert.equal(preview.sampleLang, 'de');
    assert.equal((await seededBy('onboarding:pasted-text')).logged, 0, 'nothing changes before the learner says so');
    await h.evaluate(OPTIONS, () => { document.querySelector('.paste-text')?.scrollIntoView({ block: 'end' }); return 1; });
    await h.shot(OPTIONS, 'paste-preview');
    await h.evaluate(OPTIONS, CLICK, ['^Take them as known$']);
    const done = await h.until(() => h.evaluate(OPTIONS, () => [...document.querySelectorAll('[role="status"], p')].map((x) => x.textContent).find((t) => /now taken as known, from your text/.test(t)) ?? null), 'the pasted text did not say how many words it took', 30);
    const seeded = await seededBy('onboarding:pasted-text');
    const count = Number(done.match(/^([\d,]+)/)[1]);
    assert.equal(seeded.still, count, `the page says ${count}, the database has ${seeded.still}`);
    assert.ok(count >= 5, `${count} words`);
    const why = await h.message({ type: 'knowledge:explain', lang: 'de', key: seeded.keys[0] });
    assert.equal(why.text, 'Taken as known from a text you pasted. Look it up and it stops counting as known.', JSON.stringify(why));
    await h.evaluate(OPTIONS, () => { document.querySelector('.paste-text')?.scrollIntoView({ block: 'end' }); return 1; });
    await h.shot(OPTIONS, 'paste-done');
    h.say('paste', `preview “${preview.text.slice(0, 90)}…” (no name, no number, lang="de"); taking them seeded ${count} words with the pasted text as the source (“${why.text}”)`);
  }
  console.log(`\nAll checks passed in ${b.version}: ${h.results.join(', ')}`);
} catch (error) {
  for (const tab of await b.tabs().catch(() => [])) {
    const part = tab.replace(/^[a-z-]+:\/\/[^/]+/, '').replace(/#.*/, '');
    if (/options\.html\?w47|plain\.html|lang-ja\.html/.test(part)) await h.shot(part, `failed-${h.step}`).catch(() => {});
  }
  throw error;
} finally {
  await b.close();
  site.close();
}
