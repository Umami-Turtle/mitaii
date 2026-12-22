/** Subtitle files from elsewhere: decoding, every format, archives, timing and alignment, through WebAssembly. */
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  alignToReference,
  alignToSpeech,
  applyAlignment,
  archiveKind,
  createSpeechDetector,
  decodeSubtitleBytes,
  detectSpeech,
  extractArchive,
  framerateRatio,
  listArchive,
  parseSubtitles,
  parseVttOrSrt,
  readSubtitleFile,
  retimeCues,
  shiftCues,
  type Cue,
  type SpeechSpan,
} from '../src/index';
import { startEngine } from './helpers';

beforeAll(startEngine);

const fixture = (name: string) => new Uint8Array(readFileSync(new URL(`./fixtures/subtitles/${name}`, import.meta.url)));

describe('decoding', () => {
  it.each([
    ['de-windows-1252.srt', 'de', 'windows-1252', 'Müßiggang ist aller Laster Anfang.'],
    ['zh-gbk.srt', 'zh', 'GBK', '我们明天去哪儿吃饭？'],
    ['zh-big5.srt', 'zh', 'Big5', '我們明天去哪裡吃飯？'],
    ['ja-shift_jis.srt', 'ja', 'Shift_JIS', 'ちょっと待ってください。'],
    ['zh-gbk.srt', undefined, 'GBK', '我们明天去哪儿吃饭？'],
    ['zh-big5.srt', undefined, 'Big5', '我們明天去哪裡吃飯？'],
  ])('%s (hint %s) is %s', (file, hint, encoding, firstLine) => {
    const bytes = fixture(file);
    const decoded = decodeSubtitleBytes(bytes, hint);
    expect(decoded).toMatchObject({ encoding, source: 'detected', hadErrors: false });
    expect(parseVttOrSrt(decoded.text)[0]!.text).toBe(firstLine);
    // The name is one the browser's own decoder accepts, and decodes the same way.
    expect(new TextDecoder(decoded.encoding).decode(bytes)).toBe(decoded.text);
  });

  it('reads UTF-16 with a byte-order mark', () => {
    const decoded = decodeSubtitleBytes(fixture('ja-utf16le-bom.ass'));
    expect(decoded).toMatchObject({ encoding: 'UTF-16LE', source: 'bom' });
    expect(decoded.text.startsWith('[Script Info]')).toBe(true);
  });
});

describe('formats', () => {
  it('reads a file from bytes in one call', () => {
    const file = readSubtitleFile(fixture('ja-utf16le-bom.ass'), 'episode.ass');
    expect(file).toMatchObject({ format: 'ass', encoding: 'UTF-16LE', encodingSource: 'bom', framerateAssumed: false });
    expect(file.cues).toEqual([
      { startMs: 1000, endMs: 3000, text: 'お前はもう\n死んでいる。', style: 'Default' },
      // Written at the top left by \pos: a sign, with its place as shares of the picture.
      { startMs: 4000, endMs: 6000, text: 'ラーメン屋', style: 'Sign', role: 'sign', place: { an: 2, x: 0.026, y: 0.035 } },
    ]);
  });

  it('recognises formats by content and reports what it assumed', () => {
    const cases: [string, string | undefined, string][] = [
      ['1\n00:00:01,000 --> 00:00:02,000\nHallo\n', 'a.txt', 'srt'],
      ['WEBVTT\n\n00:01.000 --> 00:02.000\nHallo\n', undefined, 'vtt'],
      ['0:00:01.000,0:00:02.000\nHallo\n', undefined, 'sbv'],
      ['[INFORMATION]\n[END INFORMATION]\n00:00:01.00,00:00:02.00\nHallo[br]Welt\n', undefined, 'subviewer'],
      ['{24}{48}Hallo|Welt\n', 'a.sub', 'microdvd'],
      ['[10][20]Hallo\n', 'a.txt', 'mpl2'],
      ['<tt xmlns="http://www.w3.org/ns/ttml"><body><p begin="1s" end="2s">Hallo</p></body></tt>', 'a.xml', 'ttml'],
      ['{"events":[{"tStartMs":1000,"dDurationMs":1000,"segs":[{"utf8":"Hallo"}]}]}', undefined, 'json3'],
    ];
    for (const [text, name, format] of cases) {
      const parsed = parseSubtitles(text, name);
      expect(parsed.format, format).toBe(format);
      expect(parsed.cues[0]!.text.startsWith('Hallo'), format).toBe(true);
    }
    const microdvd = parseSubtitles('{24}{48}Hallo\n');
    expect(microdvd).toMatchObject({ framerate: 23.976, framerateAssumed: true });
    expect(microdvd.notes).toEqual(['frame-timed file with no framerate: 23.976 fps assumed']);
    expect(parseSubtitles('{25}{50}Hallo\n', undefined, { framerate: 25 }).cues[0]).toMatchObject({ startMs: 1000, endMs: 2000 });
  });

  it('reads EBU-TT-D with prefixed tags and no file name, as ARD Mediathek serves it (W29)', () => {
    const ebu = `<?xml version="1.0" encoding="UTF-8"?>
<!--Profile: EBU-TT-D-Basic-DE-->
<tt:tt xmlns:tt="http://www.w3.org/ns/ttml" xmlns:ttp="http://www.w3.org/ns/ttml#parameter" xmlns:tts="http://www.w3.org/ns/ttml#styling" ttp:timeBase="media" xml:lang="de-DE">
  <tt:head><tt:styling><tt:style xml:id="textYellow" tts:color="#ffff00"/></tt:styling></tt:head>
  <tt:body><tt:div>
    <tt:p xml:id="sub5" region="bottom" begin="00:00:13.800" end="00:00:17.240"><tt:span style="textYellow">Ich kenne niemanden,</tt:span><tt:br/><tt:span style="textYellow">der so offen, direkt</tt:span></tt:p>
    <tt:p xml:id="sub6" begin="00:00:17.320" end="00:00:19.480"><tt:span style="textYellow">und ohne jede Scheu ist.</tt:span></tt:p>
  </tt:div></tt:body>
</tt:tt>`;
    const parsed = parseSubtitles(ebu, 'urn:ard:subtitle:bca3502cd1bfe43a');
    expect(parsed.format).toBe('ttml');
    expect(parsed.cues.map((c) => [c.startMs, c.endMs, c.text])).toEqual([
      [13800, 17240, 'Ich kenne niemanden,\nder so offen, direkt'],
      [17320, 19480, 'und ohne jede Scheu ist.'],
    ]);
  });

  it('throws a readable error for what it cannot read', () => {
    expect(() => parseSubtitles('Dear diary')).toThrow(/not a subtitle format/);
    expect(() => readSubtitleFile(fixture('subs.zip'))).toThrow(/archive/);
    expect(() => readSubtitleFile(new Uint8Array([0, 0, 1, 0xba, 0x44, 0, 4, 0, 4, 1, 1, 0x89, 0xc3, 0xf8]))).toThrow(/binary/);
  });
});

describe('archives', () => {
  it('lists and extracts a zip made by Info-ZIP', () => {
    const zip = fixture('subs.zip');
    expect(archiveKind(zip)).toBe('zip');
    expect(listArchive(zip)).toEqual([
      { name: 'Show.S01E01/Show.S01E01.de.srt', size: 155, isSubtitle: true },
      { name: 'Show.S01E01/Show.S01E01.zh.srt', size: 136, isSubtitle: true },
      { name: 'readme.nfo', size: 26, isSubtitle: false },
    ]);
    const srt = extractArchive(zip, 'Show.S01E01/Show.S01E01.de.srt');
    expect(srt).toEqual(fixture('de-windows-1252.srt'));
    expect(readSubtitleFile(srt, 'Show.S01E01.de.srt', { lang: 'de' }).cues[1]!.text).toBe('Ärger über Öl? Größer wird\'s nicht – „schön“.');
    expect(() => extractArchive(zip, 'missing.srt')).toThrow(/no file named/);
  });

  it('opens gzip, with or without a stored name', () => {
    expect(listArchive(fixture('de-named.srt.gz'))).toEqual([{ name: 'de-windows-1252.srt', size: 155, isSubtitle: true }]);
    expect(extractArchive(fixture('de.srt.gz'), 'subtitle')).toEqual(fixture('de-windows-1252.srt'));
    expect(extractArchive(gzipSync(fixture('zh-gbk.srt')), 'subtitle')).toEqual(fixture('zh-gbk.srt'));
  });

  it('refuses RAR and 7-Zip clearly', () => {
    const rar = new Uint8Array([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00]);
    const sevenZip = new Uint8Array([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c, 0x00, 0x04]);
    expect(archiveKind(rar)).toBe('rar');
    expect(archiveKind(sevenZip)).toBe('sevenZip');
    expect(() => listArchive(rar)).toThrow(/unsupported archive: RAR/);
    expect(() => extractArchive(sevenZip, 'a.srt')).toThrow(/unsupported archive: 7-Zip/);
    expect(archiveKind(fixture('zh-gbk.srt'))).toBeUndefined();
  });
});

/** A dialogue track like a film's: lines of 0.8–5 s, pauses of 0.1–4 s, sometimes a long one. */
function track(lines: number, seed: number): Cue[] {
  let state = seed;
  const next = (below: number) => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state % below;
  };
  let t = 5000;
  return Array.from({ length: lines }, (_, i) => {
    t += 100 + next(3900) + (next(20) === 0 ? 15000 : 0);
    const startMs = t;
    t += 800 + next(4200);
    return { startMs, endMs: t, text: `line ${i}` };
  });
}

/** The same speech split into lines differently, as a subtitle in another language would be. */
function resegment(cues: Cue[]): Cue[] {
  return cues.flatMap((c, i) => {
    if (i % 5 === 0 && c.endMs - c.startMs > 2000) {
      const mid = Math.round((c.startMs + c.endMs) / 2);
      return [{ startMs: c.startMs + 90, endMs: mid - 40, text: 'a' }, { startMs: mid + 40, endMs: c.endMs - 70, text: 'b' }];
    }
    return [{ startMs: c.startMs - 60 + (i % 7) * 20, endMs: c.endMs + 50 - (i % 3) * 40, text: 'x' }];
  });
}

function withoutScene(cues: Cue[], fromMs: number, lengthMs: number): Cue[] {
  return cues
    .filter((c) => c.startMs < fromMs || c.startMs >= fromMs + lengthMs)
    .map((c) => (c.startMs >= fromMs ? { ...c, startMs: c.startMs - lengthMs, endMs: c.endMs - lengthMs } : c));
}

describe('timing', () => {
  it('shifts and stretches', () => {
    const cues: Cue[] = [{ startMs: 1000, endMs: 2000, text: 'a', words: [{ text: 'a', startMs: 1500 }] }];
    expect(shiftCues(cues, -500)).toEqual([{ startMs: 500, endMs: 1500, text: 'a', words: [{ text: 'a', startMs: 1000 }] }]);
    expect(retimeCues(cues, 2, 1000)[0]).toMatchObject({ startMs: 1000, endMs: 3000 });
    const r = framerateRatio(25, 23.976);
    expect(retimeCues(cues, r)[0]!.endMs).toBe(Math.round(2000 * r));
  });

  it('aligns to a track in another language with a different cut and framerate', () => {
    const truth = track(500, 1);
    const cutAt = truth[300]!.startMs - 500;
    // The stream lacks a 90 s scene; the file was made for 25 fps and starts 4 s late.
    const stream = resegment(withoutScene(truth, cutAt, 90_000));
    const file = shiftCues(retimeCues(truth, 23.976 / 25), 4000);
    const alignment = alignToReference(file, stream);
    expect(alignment.ratio).toBeCloseTo(25 / 23.976, 4);
    expect(alignment.confidence).toBeGreaterThan(0.6);
    expect(alignment.segments.length).toBeLessThanOrEqual(3);
    const aligned = applyAlignment(file, alignment);
    const expected = truth.map((c) => (c.startMs >= cutAt + 90_000 ? c.startMs - 90_000 : c.startMs));
    const kept = truth.map((c, i) => i).filter((i) => truth[i]!.startMs < cutAt || truth[i]!.startMs >= cutAt + 90_000);
    const good = kept.filter((i) => Math.abs(aligned[i]!.startMs - expected[i]!) <= 200).length;
    expect(good / kept.length).toBeGreaterThan(0.95);
  });

  it('aligns to speech spans', () => {
    const truth = track(300, 2);
    const spans: SpeechSpan[] = truth.filter((_, i) => i % 9 !== 0).map((c) => ({ startMs: c.startMs - 100, endMs: c.endMs + 150 }));
    const alignment = alignToSpeech(shiftCues(truth, -2500), spans, { detectFramerate: false });
    expect(alignment.segments).toHaveLength(1);
    expect(Math.abs(alignment.segments[0]!.offsetMs - 2500)).toBeLessThanOrEqual(100);
    expect(alignment.ratio).toBe(1);
  });
});

describe('speech detection', () => {
  /** A crude voice: pulses at a speaking pitch through vowel formants, in syllables. */
  function voice(seconds: number, rate: number): Float32Array {
    const formants = [[730, 1090, 2440], [270, 2290, 3010], [570, 840, 2410]];
    const out = new Float32Array(Math.round(seconds * rate));
    const state = formants[0]!.map(() => [0, 0]);
    const syllable = Math.round(rate * 0.2);
    let phase = 0;
    for (let i = 0; i < out.length; i++) {
      const vowel = formants[Math.floor(i / syllable) % 3]!;
      phase += (120 + 30 * Math.sin((2 * Math.PI * 0.7 * i) / rate)) / rate;
      const pulse = phase >= 1 ? 1 : 0;
      if (phase >= 1) phase -= 1;
      let y = 0;
      vowel.forEach((f, k) => {
        const r = Math.exp((-Math.PI * 90) / rate);
        const s = state[k]!;
        const v = pulse + 2 * r * Math.cos((2 * Math.PI * f) / rate) * s[0]! - r * r * s[1]!;
        s[1] = s[0]!;
        s[0] = v;
        y += v;
      });
      out[i] = y * Math.sqrt(Math.sin((Math.PI * (i % syllable)) / syllable)) * 0.02;
    }
    return out;
  }

  it('finds speech between silences, whole or streamed', () => {
    const rate = 48000;
    const audio = new Float32Array(rate * 7);
    audio.set(voice(3, rate), rate * 2);
    const spans = detectSpeech(audio, rate);
    expect(spans).toHaveLength(1);
    expect(spans[0]!.startMs).toBeGreaterThanOrEqual(1700);
    expect(spans[0]!.endMs).toBeLessThanOrEqual(5300);
    expect(spans[0]!.endMs - spans[0]!.startMs).toBeGreaterThan(2000);

    const detector = createSpeechDetector(rate);
    const streamed: SpeechSpan[] = [];
    for (let at = 0; at < audio.length; at += 4096) streamed.push(...detector.push(audio.subarray(at, at + 4096)));
    streamed.push(...detector.finish());
    detector.free();
    expect(streamed).toEqual(spans);
    expect(detectSpeech(new Float32Array(rate * 3), rate)).toEqual([]);
  });
});

describe('speed', () => {
  it('parses 1,500 cues and aligns 1,500 against 1,500', () => {
    const truth = track(1500, 3);
    const time = (ms: number) => new Date(ms).toISOString().slice(11, 23).replace('.', ',');
    const srt = truth.map((c, i) => `${i + 1}\n${time(c.startMs)} --> ${time(c.endMs)}\n<i>Zeile</i> ${i}\nzweite Zeile\n`).join('\n');
    const bytes = new TextEncoder().encode(srt);
    const best = (run: () => void) => {
      let fastest = Infinity;
      for (let i = 0; i < 5; i++) {
        const start = performance.now();
        run();
        fastest = Math.min(fastest, performance.now() - start);
      }
      return fastest;
    };
    let cues: Cue[] = [];
    const parseMs = best(() => (cues = readSubtitleFile(bytes, 'a.srt').cues));
    expect(cues).toHaveLength(1500);

    const reference = resegment(withoutScene(truth, truth[700]!.startMs - 500, 90_000));
    const file = shiftCues(truth, 3000);
    let alignment = alignToReference(file, reference);
    const alignMs = best(() => (alignment = alignToReference(file, reference)));
    const offsetOnlyMs = best(() => alignToReference(file, reference, { split: false, detectFramerate: false }));
    expect(alignment.confidence).toBeGreaterThan(0.6);
    console.log(
      `1,500-cue SRT read (decode + parse + JSON): ${parseMs.toFixed(1)} ms; ` +
        `align 1,500 to ${reference.length} cues: ${alignMs.toFixed(0)} ms (one offset only: ${offsetOnlyMs.toFixed(0)} ms)`,
    );
  }, 60_000);
});
