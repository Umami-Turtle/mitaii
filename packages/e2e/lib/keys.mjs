// Real key presses in both browsers, for checks that need the browser's own handling of a key
// (Tab moving the focus, Enter on a focused button counting as the learner's input).
//
// Chromium: the DevTools protocol's `Input.dispatchKeyEvent` (puppeteer's `page.keyboard`).
// Firefox: its debugging port has no key input for pages, so the key is typed in Firefox's parent
// process with `nsITextInputProcessor`, as Firefox's own browser tests do (EventUtils.synthesizeKey):
// the event is trusted and goes to whatever has the focus, so Tab moves the focus and a click handler
// run from Enter counts as user input. This needs a chrome-privileged evaluation, which the test
// profile allows (`devtools.chrome.enabled`).

const KEYS = {
  Tab: { key: 'Tab', code: 'Tab', keyCode: 9 },
  Enter: { key: 'Enter', code: 'Enter', keyCode: 13 },
  Escape: { key: 'Escape', code: 'Escape', keyCode: 27 },
  Space: { key: ' ', code: 'Space', keyCode: 32 },
  ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40 },
  ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', keyCode: 38 },
  ArrowLeft: { key: 'ArrowLeft', code: 'ArrowLeft', keyCode: 37 },
  ArrowRight: { key: 'ArrowRight', code: 'ArrowRight', keyCode: 39 },
  KeyK: { key: 'k', code: 'KeyK', keyCode: 75 }, // wave7-know.mjs: the sweep's answers
  KeyO: { key: 'o', code: 'KeyO', keyCode: 79 }, // wave13-comfort.mjs: the small window
  KeyN: { key: 'n', code: 'KeyN', keyCode: 78 },
  KeyG: { key: 'g', code: 'KeyG', keyCode: 71 }, // wave13-sites.mjs: couch mode
  KeyE: { key: 'e', code: 'KeyE', keyCode: 69 },
  Shift: { key: 'Shift', code: 'ShiftLeft', keyCode: 16 }, // does nothing by itself: brings the page to the front
};

/** A console actor of Firefox's parent process, where chrome code runs. */
async function parentConsole(rdp) {
  if (rdp.parentConsole) return rdp.parentConsole;
  const { processDescriptor } = await rdp.request({ to: 'root', type: 'getProcess', id: 0 });
  const { process } = await rdp.request({ to: processDescriptor.actor, type: 'getTarget' });
  rdp.parentConsole = process.consoleActor;
  return rdp.parentConsole;
}

/** Evaluates chrome code in Firefox's parent process and returns its JSON value. */
export async function firefoxChrome(rdp, code) {
  const consoleActor = await parentConsole(rdp);
  const wrapped = `(async () => JSON.stringify(await (async () => { ${code} })()))()`;
  const started = await rdp.request({ to: consoleActor, type: 'evaluateJSAsync', text: wrapped, mapped: { await: true } });
  const res = await rdp.wait((m) => m.type === 'evaluationResult' && m.resultID === started.resultID, 20000);
  if (res.exception || res.hasException) throw new Error(`chrome: ${res.exceptionMessage ?? JSON.stringify(res.exception).slice(0, 300)}`);
  const v = res.result;
  if (v && typeof v === 'object' && v.type === 'undefined') return undefined;
  return v === undefined ? undefined : JSON.parse(v);
}

/**
 * Presses `name` (a key of KEYS, optionally with `shift`) in the tab whose address contains `urlPart`
 * (Firefox: that tab is selected first). Returns once the key is down and up.
 */
export async function press(b, urlPart, name, { shift = false } = {}) {
  const k = KEYS[name];
  if (!k) throw new Error(`no key ${name}`);
  if (b.name === 'chromium') {
    const page = (await b.browser.pages()).find((p) => p.url().includes(urlPart));
    if (!page) throw new Error(`no tab matching ${urlPart}`);
    if (shift) await page.keyboard.down('Shift');
    await page.keyboard.press(name === 'Space' ? 'Space' : name);
    if (shift) await page.keyboard.up('Shift');
    return;
  }
  const result = await firefoxChrome(b.rdp, `
    const win = Services.wm.getMostRecentWindow('navigator:browser');
    const tab = win.gBrowser.tabs.find((t) => t.linkedBrowser.currentURI.spec.includes(${JSON.stringify(urlPart)}));
    if (!tab) return { error: 'no tab' };
    let switched = false;
    if (win.gBrowser.selectedTab !== tab) { win.gBrowser.selectedTab = tab; switched = true; }
    if (Services.focus.focusedWindow !== win) { win.focus(); switched = true; }
    // The page, not the address bar, must have the focus for the key to reach it.
    if (!tab.linkedBrowser.matches(':focus')) { tab.linkedBrowser.focus(); switched = true; }
    // Just after a tab switch the key reaches the page but a focused button is not activated by
    // Enter (W26, Firefox 162): give the tab a moment to become the active one.
    if (switched) await new Promise((r) => win.setTimeout(r, 500));
    const tip = Cc['@mozilla.org/text-input-processor;1'].createInstance(Ci.nsITextInputProcessor);
    if (!tip.beginInputTransactionForTests(win)) return { error: 'no input transaction' };
    const shift = new win.KeyboardEvent('', { key: 'Shift', code: 'ShiftLeft', keyCode: 16 });
    if (${shift}) tip.keydown(shift);
    const event = new win.KeyboardEvent('', ${JSON.stringify(k)});
    tip.keydown(event);
    tip.keyup(event);
    if (${shift}) tip.keyup(shift);
    return { ok: true };
  `);
  if (result?.error) throw new Error(`Firefox key ${name}: ${result.error}`);
}
