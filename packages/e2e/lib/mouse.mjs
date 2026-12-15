// A real pointer move in both browsers, for checks that need the browser's own `:hover` (W29).
//
// Chromium: the DevTools protocol's mouse input (puppeteer's `page.mouse`).
// Firefox: its debugging port has no mouse input for pages, so the move is sent from Firefox's
// parent process with the browser window's `synthesizeMouseEvent` (chrome only; Firefox 162 has it
// on the window, older ones had `windowUtils.sendMouseEvent`), at the page's position inside the
// window, as Firefox's own browser tests do: the event goes through the window's hit testing into the
// tab's content process, so the page sees a trusted move and `:hover` follows it.
import { firefoxChrome } from './keys.mjs';

/** Moves the pointer to (`x`, `y`), in CSS pixels of the viewport of the tab whose address contains `urlPart`. */
export async function moveMouse(b, urlPart, x, y) {
  if (b.name === 'chromium') {
    const page = (await b.browser.pages()).find((p) => p.url().includes(urlPart));
    if (!page) throw new Error(`no tab matching ${urlPart}`);
    await page.mouse.move(x, y, { steps: 4 });
    return;
  }
  const result = await firefoxChrome(b.rdp, `
    const win = Services.wm.getMostRecentWindow('navigator:browser');
    const tab = win.gBrowser.tabs.find((t) => t.linkedBrowser.currentURI.spec.includes(${JSON.stringify(urlPart)}));
    if (!tab) return { error: 'no tab' };
    if (win.gBrowser.selectedTab !== tab) { win.gBrowser.selectedTab = tab; await new Promise((r) => win.setTimeout(r, 300)); }
    const box = tab.linkedBrowser.getBoundingClientRect();
    const zoom = tab.linkedBrowser.fullZoom || 1;
    const at = [box.left + ${x} * zoom, box.top + ${y} * zoom];
    // A few steps, as a real pointer arrives, so enter and over events fire on the way.
    for (let i = 1; i <= 4; i++) {
      const x = at[0] - (4 - i) * 6, y = at[1] - (4 - i) * 3;
      if (win.synthesizeMouseEvent) win.synthesizeMouseEvent('mousemove', x, y, {}, {});
      else win.windowUtils.sendMouseEvent('mousemove', x, y, 0, 0, 0);
      await new Promise((r) => win.setTimeout(r, 30));
    }
    return { ok: true, at };
  `);
  if (result?.error) throw new Error(`Firefox mouse: ${result.error}`);
}
