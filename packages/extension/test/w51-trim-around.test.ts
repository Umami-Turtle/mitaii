/**
 * W51: sentence trimming (MINE-20) in German, Japanese and Chinese, and the lines around a mined line
 * (MINE-08).
 */
import { describe, expect, it } from 'vitest';
import { aroundOf, AROUND_GAP_MS, sceneExtras } from '../lib/mining/around.ts';
import { lineLength, shownPart, trimClause, type TrimToken } from '../lib/mining/trim.ts';

const mark = (sentence: string, word: string): [number, number][] => {
  const at = sentence.indexOf(word);
  if (at < 0) throw new Error(`${word} not in ${sentence}`);
  return [[at, at + word.length]];
};
const slice = (sentence: string, clause: [number, number] | undefined) => (clause ? sentence.slice(clause[0], clause[1]) : undefined);

/** Word tokens of a spaced language, by letters and digits. */
const wordTokens = (sentence: string): TrimToken[] => [...sentence.matchAll(/[\p{L}\p{N}]+/gu)].map((m) => ({ text: m[0], start: m.index!, end: m.index! + m[0].length, isWord: true }));

/** Tokens of an unspaced line from its pieces, particles marked. */
const pieceTokens = (pieces: [string, string?][]): TrimToken[] => {
  let at = 0;
  return pieces.map(([text, pos]) => {
    const token = { text, start: at, end: at + text.length, isWord: !/^[、。，！？]$/.test(text), ...(pos && { pos }) };
    at += text.length;
    return token;
  });
};

describe('sentence trimming (MINE-20)', () => {
  const de = 'Ich wollte eigentlich nur kurz einkaufen gehen, aber dann habe ich meinen alten Freund aus der Schule getroffen und wir haben stundenlang geredet.';

  it('leaves short lines, sentence cards and nearly-whole clauses alone', () => {
    expect(trimClause('Ich habe meinen alten Freund getroffen.', mark('Ich habe meinen alten Freund getroffen.', 'Freund'), 'de')).toBeUndefined();
    expect(trimClause(de, [], 'de')).toBeUndefined();
    // The word's clause is nearly all of the line: not worth a tap.
    const long = 'Gestern Abend habe ich mit meiner Schwester und ihren beiden Kindern lange in der Küche gesessen, ja.';
    expect(lineLength(long, 'de')).toBeGreaterThan(14);
    expect(trimClause(long, mark(long, 'Küche'), 'de')).toBeUndefined();
  });

  it('German: cuts at the comma, and at a conjunction when the engine’s words are given', () => {
    expect(lineLength(de, 'de')).toBe(23);
    expect(slice(de, trimClause(de, mark(de, 'Freund'), 'de'))).toBe('aber dann habe ich meinen alten Freund aus der Schule getroffen und wir haben stundenlang geredet.');
    expect(slice(de, trimClause(de, mark(de, 'Freund'), 'de', wordTokens(de)))).toBe('aber dann habe ich meinen alten Freund aus der Schule getroffen');
    expect(slice(de, trimClause(de, mark(de, 'stundenlang'), 'de', wordTokens(de)))).toBe('und wir haben stundenlang geredet.');
    // The word at the start keeps the first clause.
    expect(slice(de, trimClause(de, mark(de, 'einkaufen'), 'de'))).toBe('Ich wollte eigentlich nur kurz einkaufen gehen');
  });

  it('German: a decimal point or an abbreviation does not end a clause', () => {
    const line = 'Er hat 3.5 Kilo Äpfel gekauft, z.B. für den Kuchen, den seine Großmutter am Sonntag für die ganze Familie backen wollte.';
    const clause = slice(line, trimClause(line, mark(line, 'Großmutter'), 'de'));
    expect(clause).toBe('den seine Großmutter am Sonntag für die ganze Familie backen wollte.');
    expect(slice(line, trimClause(line, mark(line, 'Kilo'), 'de'))).toBe('Er hat 3.5 Kilo Äpfel gekauft');
  });

  it('Japanese: cuts at 、 and, without punctuation, after a clause-ending particle, never inside a word', () => {
    const ja = '昨日は雨が降っていたので、友達と一緒に映画館に行って、新しいアニメ映画を見ましたけど、ちょっと長すぎました。';
    expect(lineLength(ja, 'ja')).toBeGreaterThan(30);
    expect(slice(ja, trimClause(ja, mark(ja, '映画館'), 'ja'))).toBe('友達と一緒に映画館に行って');

    const bare = '昨日は雨が降っていたので友達と一緒に映画館に行って新しいアニメ映画を見ましたけどちょっと長すぎました';
    const p = 'particle';
    const tokens = pieceTokens([
      ['昨日'], ['は', p], ['雨'], ['が', p], ['降っ'], ['て', p], ['い'], ['た'], ['ので', p], ['友達'], ['と', p], ['一緒'], ['に', p], ['映画館'], ['に', p], ['行っ'], ['て', p],
      ['新しい'], ['アニメ'], ['映画'], ['を', p], ['見'], ['まし'], ['た'], ['けど', p], ['ちょっと'], ['長'], ['すぎ'], ['まし'], ['た'],
    ]);
    expect(tokens.at(-1)!.end).toBe(bare.length);
    const word = mark(bare, '映画館');
    const clause = trimClause(bare, word, 'ja', tokens)!;
    expect(clause).toBeDefined();
    const text = slice(bare, clause)!;
    expect(text).toContain('映画館');
    expect(lineLength(text, 'ja')).toBeGreaterThanOrEqual(8);
    expect(text.length).toBeLessThan(bare.length * 0.85);
    // Both ends fall between tokens.
    for (const at of clause) expect(tokens.some((t) => t.start < at && at < t.end)).toBe(false);
  });

  it('Chinese: cuts at ， and before a conjunction', () => {
    const zh = '我昨天本来想去超市买点东西，但是在路上遇到了一个很久没见的老朋友，所以我们一起去喝咖啡了。';
    expect(lineLength(zh, 'zh')).toBeGreaterThan(30);
    expect(slice(zh, trimClause(zh, mark(zh, '老朋友'), 'zh'))).toBe('但是在路上遇到了一个很久没见的老朋友');
    // No comma before 所以 here: the conjunction alone opens the clause.
    const noComma = '我昨天本来想去超市买点东西但是在路上遇到了一个很久没见的老朋友所以我们一起去喝咖啡了';
    expect(slice(noComma, trimClause(noComma, mark(noComma, '咖啡'), 'zh'))).toBe('所以我们一起去喝咖啡了');
  });

  it('a too-short clause takes in its neighbour', () => {
    const line = 'Na ja, ich weiß nicht, ob wir morgen früh wirklich mit dem Zug nach Berlin fahren sollten, Schatz.';
    const clause = slice(line, trimClause(line, mark(line, 'Schatz'), 'de'));
    expect(clause).toContain('Schatz');
    expect(lineLength(clause!, 'de')).toBeGreaterThanOrEqual(4);
  });

  it('shows the clause with the marks moved, or the whole line', () => {
    const scene = { sentence: de, marks: mark(de, 'Freund'), clause: trimClause(de, mark(de, 'Freund'), 'de', wordTokens(de)) };
    const shown = shownPart(scene);
    expect(shown.trimmed).toBe(true);
    expect(shown.before).toBe(true);
    expect(shown.after).toBe(true);
    expect(shown.text.slice(shown.marks[0]![0], shown.marks[0]![1])).toBe('Freund');
    expect(shownPart(scene, true)).toMatchObject({ text: de, trimmed: false });
    // A broken clause (an old card, an edited sentence) shows the whole line.
    expect(shownPart({ ...scene, clause: [10, 9999] }).text).toBe(de);
  });
});

describe('the lines around (MINE-08)', () => {
  const cues = [
    { text: 'Hallo!', startMs: 0, endMs: 1000 },
    { text: '[Musik]', startMs: 1200, endMs: 2000 },
    { text: 'Wie geht es dir?', startMs: 2100, endMs: 3500 },
    { text: 'Wie geht es dir?', startMs: 3600, endMs: 4000 },
    { text: 'Gut, danke.\nUnd dir?', startMs: 4200, endMs: 6000 },
    { text: 'Später.', startMs: 6000 + AROUND_GAP_MS + 1, endMs: 6000 + AROUND_GAP_MS + 900 },
  ];

  it('takes the spoken line before and after, skipping sounds and repeats, and not across a long pause', () => {
    expect(aroundOf(cues, 2)).toEqual({ lines: { before: 'Hallo!', after: 'Gut, danke. Und dir?' }, range: { startMs: 0, endMs: 6000 } });
    expect(aroundOf(cues, 0).lines).toEqual({ after: 'Wie geht es dir?' });
    expect(aroundOf(cues, 5)).toEqual({ lines: {} });
    expect(aroundOf(cues, 4).lines).toEqual({ before: 'Wie geht es dir?' });
    expect(aroundOf(cues, 99)).toEqual({ lines: {} });
  });

  it('keeps the sound range short around a long line', () => {
    const long = [
      { text: 'Davor.', startMs: 0, endMs: 20_000 },
      { text: 'Die Zeile.', startMs: 20_500, endMs: 22_000 },
      { text: 'Danach.', startMs: 22_500, endMs: 50_000 },
    ];
    const { range } = aroundOf(long, 1);
    expect(range!.endMs - range!.startMs).toBeLessThanOrEqual(25_000 + 1500);
    expect(range!.startMs).toBeLessThanOrEqual(20_500);
    expect(range!.endMs).toBeGreaterThanOrEqual(22_000);
  });

  it('gives a scene its lines around and clause, with the sound range on the video clock', () => {
    const sentence = cues[2]!.text;
    const extras = sceneExtras(cues, 2, 'de', sentence, mark(sentence, 'geht'), undefined, (ms) => ms + 500);
    expect(extras.scene).toEqual({ around: { before: 'Hallo!', after: 'Gut, danke. Und dir?' } });
    expect(extras.around).toEqual({ startMs: 500, endMs: 6500 });
    expect(sceneExtras(cues, 5, 'de', 'Später.', [], undefined, (ms) => ms)).toEqual({ scene: {}, around: undefined });
  });
});
