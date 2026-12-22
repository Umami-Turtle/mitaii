// What does not fit on a page (W70): used at a phone's width (wave13-comfort.mjs) and with text twice as large
// (a11y.mjs). Runs in the page. Text shortened with "…" on purpose does not count.

/** What sticks out or is cut on a page. */
export const CRAMPED = () => {
  const out = [];
  // The popup is as wide as its body: opened as a page there is room beside it that a real one does not have.
  const w = location.pathname === '/popup.html' ? Math.round(document.body.getBoundingClientRect().right) : document.documentElement.clientWidth;
  const name = (el) => `${el.tagName.toLowerCase()}${el.dataset.slot ? `[${el.dataset.slot}]` : ''}${typeof el.className === 'string' && el.className ? `.${el.className.split(/\s+/)[0]}` : ''} “${el.textContent.trim().replace(/\s+/g, ' ').slice(0, 40)}”`;
  const page = document.documentElement;
  if (page.scrollWidth > page.clientWidth + 1) out.push(`the page is ${page.scrollWidth} px wide on ${page.clientWidth}`);
  const scrolls = (el) => { for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) if (/auto|scroll|hidden|clip/.test(getComputedStyle(p).overflowX)) return true; return false; };
  for (const el of document.body.querySelectorAll('*')) {
    const s = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height || s.visibility === 'hidden' || r.width <= 2) continue;
    if (r.right > w + 1 && !scrolls(el) && out.length < 12) out.push(`${Math.round(r.right - w)} px past the edge: ${name(el)}`);
    if (el.scrollWidth > el.clientWidth + 1 && s.overflowX !== 'visible' && /hidden|clip/.test(s.overflowX) && el.textContent.trim() && s.textOverflow !== 'ellipsis' && el.clientWidth > 2 && out.length < 12) out.push(`cut by ${el.scrollWidth - el.clientWidth} px: ${name(el)}`);
  }
  return out;
};
