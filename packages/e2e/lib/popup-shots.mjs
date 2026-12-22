// The toolbar popup opened as a page: what sticks out of it, and a picture of all of it.
import fs from 'node:fs';
import { sleep } from './harness.mjs';

/** Page-side: elements of `.popup` that reach past the body's width, or whose text is cut. */
export const OVERFLOW = () => {
  const width = document.body.clientWidth;
  const hidden = (el) => el.closest('[data-slot="select-form-input"], [hidden]') || el.getBoundingClientRect().width <= 1;
  const label = (el) => `${el.tagName.toLowerCase()}${el.className && typeof el.className === 'string' ? `.${el.className.trim().split(/\s+/).join('.')}` : ''}${el.dataset.slot ? `[${el.dataset.slot}]` : ''} “${(el.textContent ?? '').trim().slice(0, 40)}”`;
  const out = [];
  for (const el of document.querySelectorAll('.popup *')) {
    const r = el.getBoundingClientRect();
    if (!r.width || hidden(el)) continue;
    if (r.right > width + 0.5) out.push(`${label(el)} reaches ${Math.round(r.right)} px of ${width}`);
    else if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX !== 'visible') out.push(`${label(el)} cuts its text (${el.scrollWidth} > ${el.clientWidth})`);
  }
  return { width, scroll: document.body.scrollWidth, out };
};

/**
 * The top-left `width` × the page's height, scrolled or not: the harness's screenshot is the
 * viewport only, and the popup's footer is below it.
 */
export async function clipShot(h, page, name, width) {
  const height = await h.evaluate(page, () => Math.ceil(Math.max(...[...document.body.children].map((el) => el.getBoundingClientRect().bottom))) + 8);
  fs.mkdirSync(h.shots, { recursive: true });
  const file = `${h.shots}/${h.prefix ?? 'popup'}-${h.browserName}-${name}.png`;
  if (h.browserName === 'chromium') {
    const tab = (await h.b.browser.pages()).find((p) => p.url().includes(page));
    // A background tab is never painted: bring it forward (it read the active page when it loaded).
    // Capturing past the viewport of a hidden window hangs; a viewport of the popup's size does not.
    await tab.setViewport({ width, height });
    for (let attempt = 1; ; attempt++) {
      await tab.bringToFront();
      const painted = await Promise.race([tab.evaluate(() => new Promise((r) => requestAnimationFrame(() => r(true)))), sleep(3000).then(() => false)]);
      const done = painted && (await Promise.race([tab.screenshot({ path: file }).then(() => true), sleep(10000).then(() => false)]));
      if (done) break;
      if (attempt === 4) throw new Error(`no screenshot of ${page} (painted: ${painted})`);
      h.note(`(screenshot of ${page} did not come, attempt ${attempt}; trying again)`);
    }
  } else {
    const { browsingContextID } = (await h.b.rdp.tabs()).find((t) => t.url.includes(page));
    const reply = await h.b.rdp.request({ to: h.b.rdp.root.screenshotActor, type: 'capture', args: { browsingContextID, fullpage: false, rect: { left: 0, top: 0, width, height }, dpr: 1, snapshotScale: 1 } });
    const data = reply.value?.data ?? reply.data;
    if (!data) throw new Error('Firefox returned no screenshot');
    fs.writeFileSync(file, Buffer.from(data.split(',')[1], 'base64'));
  }
}
