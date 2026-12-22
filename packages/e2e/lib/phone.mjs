// A phone's screen and fingers in both browsers (W70, wave13-comfort.mjs): a narrow viewport, and real touches
// that go through the browser's own hit testing and arrive in the page as trusted touch and pointer events.
//
// Chromium: the DevTools protocol (`Emulation.setDeviceMetricsOverride`, `Input.dispatchTouchEvent`).
// Firefox: its debugging port has neither, so the tab's browser element is made narrow and the touch is sent
// from the parent process, as Firefox's own browser tests do. It has no gesture detection there: the mouse
// events and the text selection a browser adds after a touch do not come (Chromium adds them).
//
// No phone is involved: a real one also has its own keyboard, browser bars and thumb.
import { sleep } from './harness.mjs';
import { firefoxChrome } from './keys.mjs';

const sessions = new WeakMap();
async function session(b, urlPart) {
  const page = (await b.browser.pages()).find((p) => p.url().includes(urlPart));
  if (!page) throw new Error(`no tab matching ${urlPart}`);
  if (!sessions.has(page)) sessions.set(page, await page.createCDPSession());
  return sessions.get(page);
}
const TAB = (urlPart) => `
  const win = Services.wm.getMostRecentWindow('navigator:browser');
  const tab = win.gBrowser.tabs.find((t) => t.linkedBrowser.currentURI.spec.includes(${JSON.stringify(urlPart)}));
  if (!tab) return { error: 'no tab' };
  if (win.gBrowser.selectedTab !== tab) { win.gBrowser.selectedTab = tab; await new Promise((r) => win.setTimeout(r, 300)); }
  const browser = tab.linkedBrowser;`;

/** The page's viewport: `{ width, height, touch }`, or nothing for the window's own size again. */
export async function viewport(b, urlPart, size) {
  if (b.name === 'chromium') {
    const cdp = await session(b, urlPart);
    if (size) await cdp.send('Emulation.setDeviceMetricsOverride', { width: size.width, height: size.height, deviceScaleFactor: 1, mobile: Boolean(size.touch) });
    else await cdp.send('Emulation.clearDeviceMetricsOverride');
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: Boolean(size?.touch), maxTouchPoints: 5 });
  } else {
    const result = await firefoxChrome(b.rdp, `${TAB(urlPart)}
      const s = browser.style;
      for (const [k, v] of Object.entries(${JSON.stringify(size ? { width: `${size.width}px`, height: `${size.height}px`, 'max-width': `${size.width}px`, 'min-width': '0', flex: 'none' } : { width: '', height: '', 'max-width': '', 'min-width': '', flex: '' })})) s.setProperty(k, v);
      if (${Boolean(size)} && ${size?.width ?? 0} > win.outerWidth) win.resizeTo(${(size?.width ?? 0) + 20}, win.outerHeight);
      return 1;`);
    if (result?.error) throw new Error(`Firefox viewport: ${result.error}`);
  }
  await sleep(250);
}

/** One finger along `points` ([x, y] in CSS pixels of the viewport): down at the first, resting `ms` there, on through the others, up at the last. */
export async function finger(b, urlPart, points, ms = 60) {
  if (b.name === 'chromium') {
    const cdp = await session(b, urlPart);
    const at = ([x, y]) => [{ x, y, id: 1, radiusX: 8, radiusY: 8, force: 1 }];
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(points[0]) });
    await sleep(ms);
    for (const p of points.slice(1)) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(p) });
      await sleep(60);
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    return;
  }
  const result = await firefoxChrome(b.rdp, `${TAB(urlPart)}
    const box = browser.getBoundingClientRect();
    const zoom = browser.fullZoom || 1;
    // Firefox 162 has it on the window (as its own tests use it), older ones on windowUtils.
    const send = (type, [x, y]) => new Promise((done) => {
      const [left, top] = [box.left + x * zoom, box.top + y * zoom];
      if (!win.synthesizeTouchEvent) return done(win.windowUtils.sendTouchEvent(type, [1], [left], [top], [8], [8], [0], [1], [0], [0], [0], 0));
      const force = type === 'touchend' ? 0 : 1;
      win.synthesizeTouchEvent(type, [{ identifier: 1, offsetX: Math.round(left), offsetY: Math.round(top), radiiX: 8, radiiY: 8, rotationAngle: 0, pressure: force, tiltX: 0, tiltY: 0, twist: 0 }], 0, { isAsyncEnabled: true }, () => done());
      win.setTimeout(done, 400);
    });
    const points = ${JSON.stringify(points)};
    const wait = (ms) => new Promise((r) => win.setTimeout(r, ms));
    await send('touchstart', points[0]);
    await wait(${ms});
    for (const p of points.slice(1)) { await send('touchmove', p); await wait(60); }
    await send('touchend', points.at(-1));
    return { ok: true };`);
  if (result?.error) throw new Error(`Firefox touch: ${result.error}`);
}
