import { describe, expect, it } from 'vitest';
import type { Card } from '../lib/cards.ts';
import { computeFlags, dialogueDashes, overlappingSpeech, type SpeechCue } from '../lib/review/flags.ts';

function card(sentence: string, over: Partial<Card['scenes'][number]> = {}): Card {
  return {
    id: 's:de:x',
    lang: 'de',
    kind: 'sentence',
    headword: sentence,
    scenes: [{ id: 's1', sentence, marks: [], source: { site: 'web', id: 'v', title: 't', url: 'u', startMs: 1000, endMs: 3000 }, hasFrame: false, at: 0, ...over }],
    created: 0,
    status: 'new',
    due: 0,
  };
}

const cue = (startMs: number, endMs: number, text: string, more: Partial<SpeechCue> = {}): SpeechCue => ({ startMs, endMs, text, ...more });

describe('dialogue dashes (MINE-10)', () => {
  it('finds two speakers marked with dashes, however the dash is written', () => {
    for (const text of [
      '- Hi. - Hello.',
      '-Hi.\n-Hello.',
      'Kommst du?\n- Ja.',
      '– Kommst du? – Ja, gleich.',
      '— ¿Vienes? — Sí.',
      '‐ Wirklich? ‐ Ja!',
      '－行くの？ －うん。',
      '- Где ты? - Здесь.',
      '"Komm!" - "Nein."',
    ]) {
      expect(dialogueDashes(text), text).toBe(true);
    }
  });

  it('leaves one speaker and dashes used as punctuation alone', () => {
    for (const text of [
      'Hallo, wie geht es dir?',
      '- Nur ein Sprecher hier.',
      'Er kam – wie immer – zu spät.',
      'Das ist ein Nord-Süd-Gefälle.',
      'Es sind -5 Grad draußen.',
      'Ich wollte -- egal.',
      '',
    ]) {
      expect(dialogueDashes(text), text).toBe(false);
    }
  });
});

describe('overlapping speech (MINE-10)', () => {
  it('finds another spoken line at the same time', () => {
    const cues = [cue(0, 2000, 'Wo warst du?'), cue(1000, 3000, 'Draußen.'), cue(4000, 5000, 'Ach so.')];
    expect(overlappingSpeech(cues, 0)).toBe(true);
    expect(overlappingSpeech(cues, 1)).toBe(true);
    expect(overlappingSpeech(cues, 2)).toBe(false);
  });

  it('ignores lines that only touch, signs, songs, sounds and roll-up captions', () => {
    expect(overlappingSpeech([cue(0, 2000, 'Eins.'), cue(1900, 3000, 'Zwei.')], 0)).toBe(false);
    expect(overlappingSpeech([cue(0, 2000, 'Hallo!'), cue(0, 2000, 'BÄCKEREI', { style: 'Sign' })], 0)).toBe(false);
    expect(overlappingSpeech([cue(0, 2000, 'Hallo!'), cue(0, 2000, 'La la la', { style: 'OP Romaji' })], 0)).toBe(false);
    expect(overlappingSpeech([cue(0, 2000, 'Hallo!'), cue(0, 2000, '[Tür knallt]')], 0)).toBe(false);
    expect(overlappingSpeech([cue(0, 2000, '♪♪'), cue(0, 2000, 'Hallo!')], 0)).toBe(false);
    // Roll-up captions repeat the last line in the next cue.
    expect(overlappingSpeech([cue(0, 3000, 'first line'), cue(1500, 4000, 'first line\nsecond line')], 0)).toBe(false);
  });

  it('uses ASS speaker names: another speaker counts, the same speaker does not', () => {
    const anna = cue(0, 2000, 'Guten Morgen!', { speaker: 'Anna', style: 'Default' });
    expect(overlappingSpeech([anna, cue(500, 2500, 'Morgen!', { speaker: 'Ben', style: 'Default' })], 0)).toBe(true);
    expect(overlappingSpeech([anna, cue(500, 2500, 'Wie geht es?', { speaker: 'Anna', style: 'Default' })], 0)).toBe(false);
  });

  it('looks back past a long line and copes with odd indexes', () => {
    const cues = [cue(0, 20_000, 'Eine lange Rede.'), ...Array.from({ length: 5 }, (_, i) => cue(21_000 + i * 1000, 21_500 + i * 1000, `x${i}`)), cue(10_000, 11_000, 'Dazwischen.')];
    expect(overlappingSpeech(cues, cues.length - 1)).toBe(true);
    expect(overlappingSpeech(cues, -1)).toBe(false);
    expect(overlappingSpeech(cues, 99)).toBe(false);
  });
});

describe('the speakers flag', () => {
  it('is raised by a scene marked overlapping or by dashes in the sentence, and can be dismissed', () => {
    expect(computeFlags(card('Ich sitze auf der Bank.'))).toEqual([]);
    expect(computeFlags(card('Ich sitze auf der Bank.', { overlapping: true }))).toEqual(['speakers']);
    expect(computeFlags(card('- Sitzt du? - Ja, auf der Bank.'))).toEqual(['speakers']);
    expect(computeFlags({ ...card('- Sitzt du? - Ja.'), dismissed: ['speakers'] })).toEqual([]);
  });

  it('comes after duplicate and before timing in the inbox', () => {
    const c = card('- Sitzt du? - Ja.', { hasAudio: false });
    expect(computeFlags(c)).toEqual(['speakers', 'audio']);
  });
});
