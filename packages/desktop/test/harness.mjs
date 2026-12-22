/**
 * Starts the built app on a display nobody sees, with a data folder of its own under `target/`, and
 * drives it through the `driver` feature's socket (src-tauri/src/driver.rs).
 *
 * It gets a D-Bus session of its own as well: on the learner's, a portal would ask on the real screen
 * and "one instance at a time" would find the app they are using.
 */
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
export const OUT = path.join(ROOT, 'target/wave14/w84');
const BINARY = process.env.MITAII_BINARY ?? path.join(ROOT, 'target/desktop/debug/mitaii');
const XVFB = process.env.XVFB ?? [path.join(ROOT, 'target/wave15/xvfb/root/usr/bin/Xvfb'), '/usr/bin/Xvfb'].find((p) => fs.existsSync(p));
export const BASE = 'mitaii://localhost';
/** GStreamer's good plugins, unpacked here for the tests when the system has none (see formats.mjs). */
const PLUGINS = path.join(OUT, 'gst/usr/lib/gstreamer-1.0');
export const plugins = !fs.existsSync('/usr/lib/gstreamer-1.0/libgstautodetect.so') && fs.existsSync(PLUGINS) ? { GST_PLUGIN_PATH: PLUGINS } : {};

export const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** Whatever this process started ends with it, also when it is stopped from outside. */
const children = new Set();
export const mine = (child) => (children.add(child), child.once('exit', () => children.delete(child)), child);
process.on('exit', () => children.forEach((c) => c.kill()));
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => process.exit(1));

/** Asks until the answer is truthy. An error counts as "not yet". */
export async function until(what, ask, ms = 30_000) {
  const end = Date.now() + ms;
  let last;
  for (;;) {
    try {
      last = await ask();
      if (last) return last;
    } catch (error) {
      last = error;
    }
    if (Date.now() > end) throw new Error(`waited ${ms / 1000} s for ${what}; last: ${last instanceof Error ? last.message : JSON.stringify(last)}`);
    await sleep(60);
  }
}

/** A hidden display: the first free number from :90 to :96. */
export async function display(size = '1280x900') {
  for (let n = 90; n <= 96; n++) {
    // A lock whose server is gone is no lock; Xvfb takes it over by itself.
    const holder = fs.existsSync(`/tmp/.X${n}-lock`) && Number(fs.readFileSync(`/tmp/.X${n}-lock`, 'utf8'));
    if (holder && fs.existsSync(`/proc/${holder}`)) continue;
    fs.rmSync(`/tmp/.X11-unix/X${n}`, { force: true });
    const child = mine(spawn(XVFB, [`:${n}`, '-screen', '0', `${size}x24`, '-nolisten', 'tcp'], { stdio: 'ignore' }));
    await until('the hidden display', () => fs.existsSync(`/tmp/.X11-unix/X${n}`), 10_000);
    if (child.exitCode === null) return { name: `:${n}`, stop: () => child.kill() };
  }
  throw new Error('no free display from :90 to :96');
}

function client(socket) {
  const waiting = new Map();
  let n = 0;
  let text = '';
  socket.setEncoding('utf8');
  socket.on('data', (part) => {
    text += part;
    for (let end; (end = text.indexOf('\n')) >= 0; text = text.slice(end + 1)) {
      const { id, value, error } = JSON.parse(text.slice(0, end));
      const w = waiting.get(id);
      waiting.delete(id);
      error === undefined ? w?.resolve(value) : w?.reject(new Error(error));
    }
  });
  const end = () => {
    for (const w of waiting.values()) w.reject(new Error('the app has ended'));
    waiting.clear();
  };
  socket.on('close', end);
  socket.on('error', end);
  return (op, more = {}) =>
    new Promise((resolve, reject) => {
      if (socket.destroyed) return reject(new Error('the app has ended'));
      const id = ++n;
      waiting.set(id, { resolve, reject });
      setTimeout(() => waiting.delete(id) && reject(new Error(`the app did not answer: ${op} ${JSON.stringify(more).slice(0, 200)}`)), 30_000).unref();
      socket.write(`${JSON.stringify({ id, op, ...more })}\n`);
    });
}

const KEYS = { Alt: 0xffe9, Shift: 0xffe1, Ctrl: 0xffe3, Home: 0xff50, Left: 0xff51, Escape: 0xff1b, Enter: 0xff0d, Tab: 0xff09, F11: 0xffc8 };

/**
 * A session bus that starts nothing by itself, and on it, if wanted, a desktop portal that asks nobody
 * (portal.py). To be given to `start` as `bus`, so that the portal is there before the app.
 */
export async function session({ portal = [], home } = {}) {
  const run = path.join(home, 'run');
  fs.mkdirSync(run, { recursive: true, mode: 0o700 });
  const env = { PATH: process.env.PATH, HOME: home, XDG_RUNTIME_DIR: run };
  const bus = mine(spawn('dbus-daemon', [`--config-file=${fileURLToPath(new URL('./dbus.conf', import.meta.url))}`, '--nofork', '--print-address=1'], { env, stdio: ['ignore', 'pipe', 'ignore'] }));
  env.DBUS_SESSION_BUS_ADDRESS = await new Promise((done) => bus.stdout.once('data', (d) => done(String(d).trim())));
  const child = mine(spawn('python3', [fileURLToPath(new URL('./portal.py', import.meta.url)), ...portal], { env, stdio: ['pipe', 'pipe', 'inherit'] }));
  let said = '';
  child.stdout.on('data', (d) => (said += d));
  await until('the portal', () => said.includes('ready'));
  return { address: env.DBUS_SESSION_BUS_ADDRESS, said: () => said, tell: (line) => child.stdin.write(`${line}\n`), stop: () => (child.kill(), bus.kill()) };
}

/** Starts the app. `home` is its data folder, kept between starts; `args` its command line. */
export async function start({ home, on, args = [], env = {} }) {
  fs.mkdirSync(home, { recursive: true });
  // A socket's path must be short.
  const socketPath = path.join(fs.mkdtempSync('/tmp/mitaii-'), 's');
  const variables = {
    PATH: process.env.PATH,
    USER: process.env.USER,
    LANG: 'en_US.UTF-8',
    HOME: home,
    XDG_DATA_HOME: path.join(home, 'data'),
    XDG_CONFIG_HOME: path.join(home, 'config'),
    XDG_CACHE_HOME: path.join(home, 'cache'),
    XDG_RUNTIME_DIR: path.join(home, 'run'),
    TMPDIR: path.join(ROOT, 'target/tmp'),
    DISPLAY: on.name,
    GDK_BACKEND: 'x11',
    LIBGL_ALWAYS_SOFTWARE: '1',
    NO_AT_BRIDGE: '1',
    GTK_USE_PORTAL: '0',
    MITAII_APP_DIR: path.join(ROOT, 'target/desktop-app'),
    MITAII_DRIVER: socketPath,
    ...plugins,
    ...env,
  };
  fs.mkdirSync(variables.XDG_RUNTIME_DIR, { recursive: true, mode: 0o700 });
  // The session bus is kept for a second start (`again`), so it is started apart from the app.
  const bus = env.DBUS_SESSION_BUS_ADDRESS ? undefined : mine(spawn('dbus-daemon', [`--config-file=${fileURLToPath(new URL('./dbus.conf', import.meta.url))}`, '--nofork', '--print-address=1'], { env: variables, stdio: ['ignore', 'pipe', 'ignore'] }));
  if (bus) variables.DBUS_SESSION_BUS_ADDRESS = await new Promise((done) => bus.stdout.once('data', (d) => done(String(d).trim())));
  const child = mine(spawn(BINARY, args, { env: variables, stdio: ['ignore', 'pipe', 'pipe'] }));
  let log = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (d) => (log += d));
  const ended = new Promise((done) => child.once('exit', (code) => (bus?.kill(), done(code))));
  try {
    const gone = ended.then((code) => Promise.reject(new Error(`the app ended with ${code}`)));
    await Promise.race([gone, until('the app to start', () => fs.existsSync(socketPath), 45_000)]);
    gone.catch(() => {});
  } catch (error) {
    child.kill();
    fs.rmSync(path.dirname(socketPath), { recursive: true, force: true });
    throw new Error(`${error.message}\n${log}`);
  }
  const ask = client(net.connect(socketPath));

  const app = {
    ask,
    env: variables,
    pid: child.pid,
    log: () => log,
    ended,
    windows: () => ask('windows'),
    /** Runs an expression in a page; a promise is waited for. */
    async run(id, js) {
      const label = id === 0 ? 'background' : `page-${id}`;
      const key = `r${Math.random().toString(36).slice(2)}`;
      await ask('eval', { window: label, js: `(() => { const out = (globalThis.__out ??= {}); (async () => (${js}))().then((v) => (out.${key} = { v: v === undefined ? null : v }), (e) => (out.${key} = { e: String(e) + ' ' + (e?.stack ?? '') })); return 1; })()` });
      const got = await until(`the page: ${js.slice(0, 120)}`, () => ask('eval', { window: label, js: `globalThis.__out ? (__out.${key} ?? 0) : 'gone'` }), 25_000);
      if (got === 'gone') throw new Error('the page changed');
      if ('e' in got) throw new Error(got.e);
      return got.v;
    },
    /** Runs an expression in a window with another site: in the page's own world, or in mitaii's. */
    async site(id, js, world = '') {
      const key = `r${Math.random().toString(36).slice(2)}`;
      await ask('site-eval', { window: id, world, js: `(() => { const out = (globalThis.__out ??= {}); (async () => (${js}))().then((v) => (out.${key} = { v: v === undefined ? null : v }), (e) => (out.${key} = { e: String(e) })); return 1; })()` });
      const got = await until(`the site: ${js.slice(0, 120)}`, () => ask('site-eval', { window: id, world, js: `globalThis.__out ? (__out.${key} ?? 0) : 'gone'` }), 25_000);
      if (got === 'gone') throw new Error('the page changed');
      if ('e' in got) throw new Error(got.e);
      return got.v;
    },
    /** Runs something without waiting for it, such as closing the page it runs in. */
    tell: (id, js) => ask('eval', { window: id === 0 ? 'background' : `page-${id}`, js: `(setTimeout(() => { ${js} }), 1)` }),
    /** The window showing a page, once there is one. */
    page: (part, ms) => until(`a window with ${part}`, async () => (await ask('windows')).find((w) => w.url.includes(part)), ms),
    waitFor: (id, js, ms) => until(js, () => app.run(id, js), ms),
    /** Gives files to a file field, as choosing them does. `files` are paths. */
    async choose(id, find, files) {
      const data = files.map((f) => [path.basename(f), fs.readFileSync(f).toString('base64')]);
      await app.waitFor(id, `Boolean(${find})`);
      await app.run(id, `(() => { const dt = new DataTransfer(); for (const [name, b] of ${JSON.stringify(data)}) dt.items.add(new File([Uint8Array.from(atob(b), (c) => c.charCodeAt(0))], name)); const i = ${find}; i.files = dt.files; i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
    },
    /** A real click in the middle of an element. */
    async click(id, find) {
      const at = await app.waitFor(id, `(() => { const e = ${find}; if (!e) return null; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return r.width ? [r.x + r.width / 2, r.y + r.height / 2] : null; })()`);
      const [x, y] = await app.at(id, at);
      await ask('click', { x, y });
    },
    /** Where a point of a page is on the display. */
    async at(id, [x, y]) {
      const [left, top, height] = await ask('place', { window: `page-${id}` });
      // The menu bar is above the page.
      return [Math.round(left + x), Math.round(top + height - (await app.run(id, 'innerHeight')) + y)];
    },
    async point(id, at) {
      const [x, y] = await app.at(id, at);
      await ask('move', { x, y });
    },
    key: (text) => ask('key', { keys: text.split('+').map((k) => KEYS[k] ?? k.toLowerCase().codePointAt(0)) }),
    shot(name) {
      const file = path.join(OUT, `${name}.png`);
      fs.mkdirSync(OUT, { recursive: true });
      execFileSync('import', ['-window', 'root', file], { env: { ...process.env, DISPLAY: on.name, WAYLAND_DISPLAY: '' } });
      return file;
    },
    async stop() {
      if (child.exitCode === null) {
        ask('quit').catch(() => {});
        await Promise.race([ended, sleep(5000).then(() => child.kill('SIGKILL'))]);
      }
      fs.rmSync(path.dirname(socketPath), { recursive: true, force: true });
    },
  };
  return app;
}

/** Runs named steps and says how each went; `--only a,b` picks some. Ends the process with the result. */
export async function check(title, steps) {
  const at = process.argv.indexOf('--only');
  const only = at > 0 ? process.argv[at + 1].split(',') : undefined;
  let failed = 0;
  for (const [name, step] of Object.entries(steps)) {
    if (only && !only.includes(name)) continue;
    const began = Date.now();
    try {
      const said = await step();
      console.log(`ok    ${name}  ${Date.now() - began} ms${said ? `  ${typeof said === 'string' ? said : JSON.stringify(said)}` : ''}`);
    } catch (error) {
      failed++;
      console.log(`FAIL  ${name}  ${error.stack}`);
    }
  }
  console.log(`${title}: ${failed ? `${failed} failed` : 'passed'}`);
  return failed;
}

export function expect(ok, what) {
  if (!ok) throw new Error(what);
}
