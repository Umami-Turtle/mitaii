// Files the data and dictionary checks import: Yomitan dictionaries (a small German one and a large
// generated one), an Anki package with a real sound, and a known-word list.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { zip } from './site.mjs';

/** Words of the local site's German lines (lib/site.mjs), with an entry in the small dictionary. */
export const DICTIONARY_WORDS = {
  Zeit: { reading: '', tags: 'n', glosses: ['time (Testwörterbuch)', 'period, age'], freq: 120 },
  heute: { reading: '', tags: 'adv', glosses: ['today (Testwörterbuch)'], freq: 80 },
  leider: { reading: '', tags: 'adv', glosses: ['unfortunately (Testwörterbuch)'], freq: 900 },
};
export const SMALL_TITLE = 'mitaii e2e Wörterbuch';
export const BIG_TITLE = 'mitaii e2e big dictionary';

/** A small German Yomitan dictionary (format 3) with terms and a frequency bank. */
export function smallDictionary() {
  const terms = Object.entries(DICTIONARY_WORDS).map(([word, e], i) => [word, e.reading, e.tags, '', 10, e.glosses, i + 1, '']);
  const freq = Object.entries(DICTIONARY_WORDS).map(([word, e]) => [word, 'freq', e.freq]);
  return zip({
    'index.json': JSON.stringify({ title: SMALL_TITLE, revision: '1', format: 3, sourceLanguage: 'de', author: 'mitaii tests', attribution: 'made up for the end-to-end test' }),
    'term_bank_1.json': JSON.stringify(terms),
    'term_meta_bank_1.json': JSON.stringify(freq),
  }, { deflate: true });
}

/**
 * A large German dictionary of made-up words: about `megabytes` MB of term JSON, in banks of
 * 10,000 entries as real dictionaries are split. Deflated, as real ones are.
 */
export function bigDictionary(megabytes = 50) {
  const files = { 'index.json': JSON.stringify({ title: BIG_TITLE, revision: '1', format: 3, sourceLanguage: 'de' }) };
  let bytes = 0, n = 0, bank = 0;
  while (bytes < megabytes * 1e6) {
    const rows = [];
    for (let i = 0; i < 10_000; i++, n++) {
      rows.push([`Testwort${n}`, '', 'n', '', 0, [`made-up word number ${n}, used to measure how a large import behaves`, { type: 'structured-content', content: { tag: 'ul', content: [{ tag: 'li', content: `a second sense of word ${n}` }, { tag: 'li', content: 'with a list, as JMdict-style dictionaries have' }] } }], n, '']);
    }
    const json = JSON.stringify(rows);
    files[`term_bank_${++bank}.json`] = json;
    bytes += json.length;
  }
  return { bytes: zip(files, { deflate: true }), entries: n, jsonBytes: bytes };
}

const ANKI_FIXTURE = fileURLToPath(new URL('../../extension/test/fixtures/anki/legacy.apkg', import.meta.url));

/**
 * The unit tests' Anki package (made by Anki 26.11; Japanese and one German note) with its
 * stand-in sound replaced by a real 1.5 s MP3, so the import measures a real sound's length.
 */
export function ankiPackageWithSound() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mitaii-apkg-'));
  try {
    execFileSync('unzip', ['-q', ANKI_FIXTURE, '-d', dir]);
    const media = JSON.parse(fs.readFileSync(path.join(dir, 'media'), 'utf8'));
    const soundKey = Object.keys(media).find((k) => media[k].endsWith('.mp3'));
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=330:duration=1.5', '-c:a', 'libmp3lame', '-b:a', '64k', path.join(dir, 'sound.mp3')]);
    fs.renameSync(path.join(dir, 'sound.mp3'), path.join(dir, soundKey));
    const files = Object.fromEntries(fs.readdirSync(dir).map((name) => [name, fs.readFileSync(path.join(dir, name))]));
    return zip(files);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** A plain known-word list, as a learner would paste or save it. */
export const WORD_LIST = ['Kino', 'Wetter', 'Garten', 'Bahnhof', 'Schule', 'Kaffee', 'Fensterbank'].join('\n') + '\n';
