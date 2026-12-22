// The real Jellyfin server on this machine, for the check of its web player (wave13-sites.mjs, --only jellyfin).
//
// The makers' portable package is fetched once into target/e2e-jellyfin (113 MB; its hash is pinned here) and run
// shut in with bubblewrap: the disk read-only, the home folder out of sight, its own data in a folder that goes with
// the check. The account is made up, the library is one made-up episode with two subtitle files, and nothing is
// asked of any metadata site.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const VERSION = '12.4';
const SHA256 = 'e835e224571ac9186eed1d2239eeb0e972ab31eb61ade44594289afc94c15875';
const HOME = path.join(import.meta.dirname, '../../../target/e2e-jellyfin');
export const LOGIN = { name: 'viewer', password: 'viewer-local' };

async function server() {
  const dir = path.join(HOME, VERSION);
  if (fs.existsSync(path.join(dir, 'jellyfin/jellyfin'))) return dir;
  const res = await fetch(`https://repo.jellyfin.org/files/server/linux/stable/v${VERSION}/amd64/jellyfin_${VERSION}-amd64.tar.gz`, { signal: AbortSignal.timeout(300_000) });
  const body = Buffer.from(await res.arrayBuffer());
  assert.equal(createHash('sha256').update(body).digest('hex'), SHA256, `Jellyfin ${VERSION} is not the file this check was written with`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(HOME, 'j.tar.gz'), body);
  execFileSync('tar', ['-xzf', path.join(HOME, 'j.tar.gz'), '-C', dir]);
  fs.rmSync(path.join(HOME, 'j.tar.gz'));
  return dir;
}

const srt = (lines) => lines.map((l, i) => `${i + 1}\n00:00:${String(i * 4 + 1).padStart(2, '0')},000 --> 00:00:${String(i * 4 + 4).padStart(2, '0')},500\n${l}\n`).join('\n');

/** Starts it with two episodes of “Der Fluss”; `video` is the file they play. Returns its address and the episodes' ids. */
export async function startJellyfin(dir, port, video, german, english) {
  const install = await server();
  const [run, media] = [path.join(dir, 'jellyfin'), path.join(dir, 'jellyfin-media')];
  for (const d of ['data', 'cache', 'config', 'log']) fs.mkdirSync(path.join(run, d), { recursive: true });
  const season = path.join(media, 'shows/Der Fluss/Season 01');
  fs.mkdirSync(season, { recursive: true });
  for (const n of [1, 2]) {
    const name = path.join(season, `Der Fluss - S01E0${n}`);
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', video, '-c', 'copy', '-metadata:s:a:0', 'language=jpn', '-movflags', '+faststart', `${name}.mp4`]);
    // The second episode's lines come in another order, so the two cannot be taken for one another.
    fs.writeFileSync(`${name}.de.srt`, srt(n === 1 ? german : [...german].reverse()));
    fs.writeFileSync(`${name}.en.srt`, srt(n === 1 ? english : [...english].reverse()));
  }
  fs.writeFileSync(path.join(run, 'config/network.xml'), `<?xml version="1.0" encoding="utf-8"?>\n<NetworkConfiguration><InternalHttpPort>${port}</InternalHttpPort><PublicHttpPort>${port}</PublicHttpPort><AutoDiscovery>false</AutoDiscovery><EnableIPv6>false</EnableIPv6><LocalNetworkAddresses><string>127.0.0.1</string></LocalNetworkAddresses></NetworkConfiguration>\n`);
  const process_ = spawn('bwrap', ['--ro-bind', '/', '/', '--dev', '/dev', '--proc', '/proc', '--tmpfs', '/home', '--tmpfs', '/tmp', '--tmpfs', '/root', '--tmpfs', '/srv', '--ro-bind', install, '/srv/jf', '--ro-bind', media, '/mnt', '--bind', run, '/home/run',
    '--unshare-pid', '--unshare-ipc', '--die-with-parent', '--clearenv', '--setenv', 'PATH', '/usr/bin', '--setenv', 'HOME', '/home/run',
    '/srv/jf/jellyfin/jellyfin', '--datadir', '/home/run/data', '--cachedir', '/home/run/cache', '--configdir', '/home/run/config', '--logdir', '/home/run/log', '--webdir', '/srv/jf/jellyfin/jellyfin-web', '--ffmpeg', '/usr/bin/ffmpeg'], { stdio: 'ignore' });
  const origin = `http://127.0.0.1:${port}`;
  const stop = () => process_.kill('SIGKILL');
  let token = '';
  const ask = async (route, body, method = body === undefined ? 'GET' : 'POST') => {
    const res = await fetch(origin + route, { method, headers: { 'content-type': 'application/json', authorization: `MediaBrowser Client="check", Device="check", DeviceId="check", Version="1"${token && `, Token="${token}"`}` }, ...(body && { body: JSON.stringify(body) }), signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error(`${route}: ${res.status}`);
    return res.headers.get('content-type')?.includes('json') ? res.json() : undefined;
  };
  const wait = async (what, check, nudge) => {
    for (let i = 0; i < 240; i++) {
      if (i && i % 40 === 0) await nudge?.().catch(() => {});
      const got = await check().catch(() => undefined);
      if (got) return got;
      await new Promise((r) => setTimeout(r, 500));
    }
    throw new Error(`Jellyfin: ${what}`);
  };
  try {
    await wait('did not start', () => ask('/System/Info/Public'));
    await wait('is not ready', () => ask('/Startup/User'));
    await ask('/Startup/Configuration', { UICulture: 'en-US', MetadataCountryCode: 'US', PreferredMetadataLanguage: 'en' });
    await ask('/Startup/User', { Name: LOGIN.name, Password: LOGIN.password });
    await ask('/Startup/Complete', {});
    token = (await ask('/Users/AuthenticateByName', { Username: LOGIN.name, Pw: LOGIN.password })).AccessToken;
    const none = (Type) => ({ Type, MetadataFetchers: [], ImageFetchers: [] });
    await ask('/Library/VirtualFolders?name=Shows&collectionType=tvshows&refreshLibrary=true', { LibraryOptions: { PathInfos: [{ Path: '/mnt/shows' }], EnableInternetProviders: false, TypeOptions: ['Series', 'Season', 'Episode'].map(none) } });
    const items = await wait('found no episodes', async () => { const { Items } = await ask('/Items?recursive=true&includeItemTypes=Episode&sortBy=IndexNumber&fields=MediaStreams'); const both = [1, 2].map((n) => Items.find((i) => i.IndexNumber === n)); return both.every((i) => i?.MediaStreams?.length > 2) ? both : undefined; }, () => ask('/Library/Refresh', undefined, 'POST')); // a busy machine: its first look can come before the files are read
    return { origin, stop, episodes: items.map((i) => i.Id), version: VERSION };
  } catch (error) {
    stop();
    throw error;
  }
}
