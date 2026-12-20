// Runs a function in an extension page without waiting on the driver's call: its answer (or error)
// lands in `window.__w49[key]`, which is polled. Firefox's driver gives up on an evaluation after 20 s,
// and a download or a page read can take longer.
//
// The starter is put together here, in Node, and sent as source: an extension page's content
// security policy forbids `new Function` and `eval` inside the page (Firefox enforces it on code
// the driver runs there).
export async function inPage(h, page, key, fn, arg, seconds = 120) {
  const starter = `(arg) => {
    window.__w49 ??= {};
    window.__w49[${JSON.stringify(key)}] = { pending: true };
    Promise.resolve()
      .then(() => (${fn.toString()})(arg))
      .then((value) => (window.__w49[${JSON.stringify(key)}] = { value }))
      .catch((error) => (window.__w49[${JSON.stringify(key)}] = { error: String(error?.message ?? error), name: error?.name }));
    return 1;
  }`;
  await h.evaluate(page, { toString: () => starter }, arg);
  return h.until(() => h.evaluate(page, (key) => (window.__w49[key].pending ? null : window.__w49[key]), key), `${key} did not finish`, seconds);
}
