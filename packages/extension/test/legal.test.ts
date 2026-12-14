/**
 * LEGAL-04: mitaii captures rendered output only. It never downloads protected streams and
 * never touches decryption or licence exchange. These checks keep it that way: no source
 * file may use the Encrypted Media Extensions, and the network watcher only ever picks up
 * subtitle files and subtitle playlists, never video or audio.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { looksLikeDash, looksLikeHls, looksLikeSubtitles } from '../lib/page-tracks.ts';

const ROOT = join(import.meta.dirname, '..');

function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.')) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) sources(path, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(path);
  }
  return out;
}

describe('captures rendered output only (LEGAL-04)', () => {
  it('never uses the Encrypted Media Extensions', () => {
    const eme = /requestMediaKeySystemAccess|\bMediaKeys\b|setMediaKeys|MediaKeySession|onencrypted|['"]encrypted['"]/;
    const offenders = [...sources(join(ROOT, 'lib')), ...sources(join(ROOT, 'entrypoints'))].filter((f) => eme.test(readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
  });

  it('only notices subtitle files on the network, never media', () => {
    for (const url of ['https://cdn.example/seg-12.m4s', 'https://cdn.example/seg-12.ts', 'https://cdn.example/video.mp4', 'https://cdn.example/audio.aac', 'https://cdn.example/init.mp4']) {
      expect(looksLikeSubtitles(url, 'video/mp4')).toBe(false);
    }
    expect(looksLikeSubtitles('https://cdn.example/de.vtt')).toBe(true);
  });

  it('reads playlists only to find their subtitle renditions', () => {
    // Playlists are text; recognising one does not fetch any of its media.
    expect(looksLikeHls('https://cdn.example/master.m3u8')).toBe(true);
    expect(looksLikeDash('https://cdn.example/manifest.mpd')).toBe(true);
    expect(looksLikeHls('https://cdn.example/seg.ts', 'video/mp2t')).toBe(false);
  });
});
