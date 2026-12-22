/**
 * W74: two browsers through real servers over HTTP (DATA-04, DATA-03): the strict WebDAV server of the browser
 * checks (packages/e2e/lib/webdav.mjs), mitaii's own server when it is built (`cargo build -p mitaii-sync`), and
 * any other WebDAV server named in the environment: WEBDAV_URL, WEBDAV_USER, WEBDAV_PASSWORD (a folder that is
 * there and empty). What a server that is not there leaves out is reported as skipped.
 */
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error: a plain script, shared with the browser checks.
import { startWebdav } from '../../../e2e/lib/webdav.mjs';
import { syncServer, webdav, type Remote } from '../../lib/sync/remote.ts';
import { answer, clock, makeDevice, MemoryPlace, mine, T0 } from './devices.ts';

const MIN = 60_000;
const none = new MemoryPlace();
beforeEach(() => {
  clock.now = T0;
});

/** What every place must do. */
function works(remote: () => Remote) {
  it('writes, lists and removes, and never over a file that is there', async () => {
    const r = remote();
    expect(await r.list('try')).toEqual([]);
    expect(await r.get('try/a.mts')).toBeUndefined();
    const bytes = Uint8Array.from({ length: 300_000 }, (_, i) => i % 256);
    expect(await r.put('try/a.mts', bytes, { create: true })).toBe(true);
    expect(await r.put('try/a.mts', new Uint8Array(3), { create: true })).toBe(false);
    expect(await r.get('try/a.mts')).toEqual(bytes);
    expect(await r.put('try/b/c.mts', new Uint8Array(5))).toBe(true);
    expect(await r.list('try')).toEqual([{ name: 'try/a.mts', size: 300_000 }]);
    // Two that make the same file at the same moment: one does.
    const both = await Promise.all([1, 2, 3, 4].map((n) => r.put('try/one', new Uint8Array([n]), { create: true })));
    expect(both.filter(Boolean)).toHaveLength(1);
    await r.remove('try/one');
    await r.remove('try/a.mts');
    await r.remove('try/a.mts');
    await r.remove('try/b/c.mts');
    expect(await r.list('try')).toEqual([]);
  });

  it('two browsers end with the same data, pictures and all, encrypted', async () => {
    const [a, b] = [await makeDevice('A'), await makeDevice('B')];
    await mine(a, 'hund', T0 - 9000, 'a picture of a dog');
    await answer(a, 'hund', T0 - 5000);
    await mine(b, 'katze', T0 - 8000, 'a cat');
    await b.see('hund', T0 - 7000);
    const passphrase = 'correct horse battery';
    for (const d of [a, b]) await d.engine.enter({ remote: remote(), passphrase });
    for (const d of [a, b, a, b]) {
      clock.now += MIN;
      const report = await d.sync(none, { remote: remote(), passphrase });
      expect(report.hold).toBeUndefined();
    }
    const [x, y] = [await a.everything(), await b.everything()];
    expect(x).toEqual(y);
    expect(x.cards).toHaveLength(2);
    expect(x.reviews).toHaveLength(1);
    expect(x.media).toHaveLength(2);
    // At the same moment, each with something new.
    await mine(a, 'maus', clock.now);
    await mine(b, 'vogel', clock.now);
    clock.now += MIN;
    await Promise.all([a.sync(none, { remote: remote() }), b.sync(none, { remote: remote() })]);
    clock.now += MIN;
    for (const d of [a, b]) await d.sync(none, { remote: remote() });
    expect(await a.everything()).toEqual(await b.everything());
    expect((await a.everything()).cards).toHaveLength(4);
  }, 90_000);
}

describe('a strict WebDAV server', () => {
  let dav: Awaited<ReturnType<typeof startWebdav>>;
  beforeAll(async () => {
    dav = await startWebdav();
  });
  afterAll(() => dav.stop());
  works(() => webdav(dav));
  it('says what is wrong', async () => {
    await expect(webdav({ ...dav, password: 'no' }).list('ops')).rejects.toMatchObject({ kind: 'auth' });
    await expect(webdav({ ...dav, url: `${dav.url}/not/here` }).put('ops/x', new Uint8Array(1))).rejects.toMatchObject({ kind: 'missing' });
    dav.fail(0);
    await expect(webdav(dav).list('ops')).rejects.toMatchObject({ kind: 'offline' });
    dav.heal();
  });
});

const { WEBDAV_URL, WEBDAV_USER, WEBDAV_PASSWORD } = process.env;
describe.skipIf(!WEBDAV_URL)('the WebDAV server in the environment', () => {
  works(() => webdav({ url: WEBDAV_URL!, user: WEBDAV_USER, password: WEBDAV_PASSWORD }));
});

const TARGET = fileURLToPath(new URL('../../../../target/', import.meta.url));
const BINARY = `${TARGET}debug/mitaii-sync`;
describe.skipIf(!existsSync(BINARY))('mitaii’s own server', () => {
  let url = '';
  let token = '';
  let stop = () => {};
  beforeAll(async () => {
    mkdirSync(`${TARGET}tmp`, { recursive: true });
    const data = mkdtempSync(`${TARGET}tmp/sync-server-`);
    token = execFileSync(BINARY, ['user', 'add', 'ada', '--data', data], { encoding: 'utf8' }).trim();
    const server = spawn(BINARY, ['serve', '--data', data, '--listen', '127.0.0.1:0'], { stdio: ['ignore', 'ignore', 'pipe'] });
    stop = () => {
      server.kill();
      rmSync(data, { recursive: true, force: true });
    };
    url = await new Promise((done) => server.stderr.on('data', (d: Buffer) => /http:\/\/[\d.:]+/.exec(String(d)) && done(/http:\/\/[\d.:]+/.exec(String(d))![0])));
  });
  afterAll(() => stop());
  works(() => syncServer({ url, token }));
  it('says what is wrong', async () => {
    await expect(syncServer({ url, token: 'no' }).list('ops')).rejects.toMatchObject({ kind: 'auth' });
    await expect(syncServer({ url: `${url}/x`, token }).list('ops')).rejects.toMatchObject({ kind: 'missing' });
  });
});
