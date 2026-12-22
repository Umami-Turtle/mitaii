// Minimal client for Firefox's developer-tools remote debugging protocol.
import net from 'node:net';
export async function connect(port = 6080) {
  const sock = net.connect(port, '127.0.0.1');
  let buf = Buffer.alloc(0); const waiters = []; const events = [];
  const pump = () => {
    for (;;) {
      const colon = buf.indexOf(58); if (colon < 0) return;
      const len = Number(buf.subarray(0, colon).toString()); if (buf.length < colon + 1 + len) return;
      const msg = JSON.parse(buf.subarray(colon + 1, colon + 1 + len).toString()); buf = buf.subarray(colon + 1 + len);
      const i = waiters.findIndex(w => w.match(msg));
      if (i >= 0) waiters.splice(i, 1)[0].resolve(msg); else events.push(msg);
    }
  };
  sock.on('data', d => { buf = Buffer.concat([buf, d]); pump(); });
  await new Promise((res, rej) => { sock.once('connect', res); sock.once('error', rej); });
  const wait = (match, ms = 20000) => new Promise((resolve, reject) => {
    const i = events.findIndex(match); if (i >= 0) return resolve(events.splice(i, 1)[0]);
    const w = { match, resolve }; waiters.push(w);
    setTimeout(() => { const k = waiters.indexOf(w); if (k >= 0) { waiters.splice(k, 1); reject(new Error('rdp timeout')); } }, ms);
  });
  const send = (packet) => { const s = JSON.stringify(packet); sock.write(`${Buffer.byteLength(s)}:${s}`); };
  // A reply comes from the actor asked and is not an unsolicited event.
  const request = async (packet, ms) => { send(packet); const r = await wait(m => m.from === packet.to && !('type' in m && EVENTS.has(m.type)), ms); if (r.error) throw new Error(`${packet.type}: ${r.error} ${r.message ?? ''}`); return r; };
  const EVENTS = new Set(['evaluationResult', 'tabListChanged', 'frameUpdate', 'tabNavigated', 'target-available-form', 'target-destroyed-form', 'resources-available-array', 'resources-updated-array', 'resources-destroyed-array', 'addonListChanged', 'forwardingCancelled']);
  await wait(m => m.from === 'root' && m.applicationType);
  const root = await request({ to: 'root', type: 'getRoot' });
  return {
    root, request, wait, close: () => sock.destroy(),
    installAddon: (path) => request({ to: root.addonsActor, type: 'installTemporaryAddon', addonPath: path, openDevTools: false }),
    async tabs() { return (await request({ to: 'root', type: 'listTabs' })).tabs; },
    // The page to talk to. A tab can be replaced between the two questions (a new browser swaps its blank
    // tab when an extension opens its welcome page): asked again then, nothing has run in it yet.
    async target(url, tries = 5) {
      const tabs = await this.tabs();
      const tab = (url ? tabs.find(t => t.url.includes(url)) : null) ?? tabs.find(t => t.selected) ?? tabs[0];
      try {
        return (await request({ to: tab.actor, type: 'getTarget' })).frame;
      } catch (error) {
        if (tries <= 1 || !/tabDestroyed|noSuchActor/.test(error.message)) throw error;
        await new Promise((r) => setTimeout(r, 200));
        return this.target(url, tries - 1);
      }
    },
    // Loads a URL in the selected tab through the target actor, which (unlike `location.href` set from a
    // web page) may open extension pages.
    async navigate(url) {
      const target = await this.target();
      await request({ to: target.actor, type: 'navigateTo', url });
    },
    // Evaluates an expression in the selected tab's page and returns its JSON-serialisable value.
    async evaluate(expr, { url, timeout = 20000 } = {}) {
      const target = await this.target(url);
      const wrapped = `(async () => JSON.stringify(await (${expr})))()`;
      const started = await request({ to: target.consoleActor, type: 'evaluateJSAsync', text: wrapped, mapped: { await: true } });
      const res = await wait(m => m.type === 'evaluationResult' && m.resultID === started.resultID, timeout);
      if (res.exception || res.hasException) throw new Error('page: ' + (res.exceptionMessage ?? JSON.stringify(res.exception).slice(0, 300)));
      const v = res.result; if (v && typeof v === 'object') { if (v.type === 'undefined') return undefined; if (v.type === 'longString') return JSON.parse((await request({ to: v.actor, type: 'substring', start: 0, end: v.length })).substring); return v; }
      return v === undefined ? undefined : JSON.parse(v);
    },
  };
}
