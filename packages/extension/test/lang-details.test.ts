// @vitest-environment jsdom
/**
 * W37's language details: German principal parts (LANG-25), Chinese measure words (LANG-56), tones as
 * said and tone colours (LANG-53), and kinds of Japanese names (LANG-38).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Entry, Token } from '@mitaii/engine/view';
import { describe, expect, it } from 'vitest';
import { contrastRatio, over, parseColour } from '../lib/overlay-appearance.ts';
import { conjugationLabel, DETAIL_FACTS, detailLines, measureWords, nameKinds, perfectForm, principalParts, quickDetails, verbForms } from '../lib/lang-details/popup.ts';
import { LINE_TONE_COLOURS, lineReading, toneClass, tokenTones, toneSpans } from '../lib/lang-details/tones.ts';
import { normalizeOverlayWords, OVERLAY_WORDS_DEFAULTS } from '../lib/overlay/settings.ts';

const entry = (over: Partial<Entry>): Entry => ({ id: 1, headword: 'x', pos: [], senses: [{ glosses: ['x'] }], keys: [], ...over });
const token = (over: Partial<Token>): Token => ({ text: 'x', start: 0, end: 1, isWord: true, ...over });

const gehen = entry({ headword: 'gehen', pos: ['verb'], info: { present3: 'geht', past: 'ging', participle: 'gegangen', auxiliary: 'sein', conjugation: 'strong' } });
const fahren = entry({ headword: 'fahren', pos: ['verb'], info: { present3: 'fährt', past: 'fuhr', participle: 'gefahren', auxiliary: ['haben', 'sein'], conjugation: 'strong' } });
const shu = entry({ headword: '书', reading: 'shu1', pos: ['noun'], info: { measure: ['本[ben3]', '册[ce4]'] } });

describe('German principal parts (LANG-25)', () => {
  it('reads present, past, participle and auxiliary from the entry', () => {
    const forms = verbForms(gehen)!;
    expect(forms).toEqual({ present3: 'geht', past: 'ging', participle: 'gegangen', auxiliary: ['sein'], conjugation: ['strong'] });
    expect(perfectForm(forms)).toBe('ist gegangen');
    expect(principalParts(forms)).toBe('geht · ging · ist gegangen');
    expect(conjugationLabel(forms)).toBe('strong verb');
  });

  it('gives both auxiliaries when the verb takes either', () => {
    expect(perfectForm(verbForms(fahren)!)).toBe('hat/ist gefahren');
  });

  it('labels verbs with both sets of forms, and mixed verbs', () => {
    const both = verbForms(entry({ pos: ['verb'], info: { past: 'x', conjugation: ['strong', 'weak'] } }))!;
    expect(conjugationLabel(both)).toBe('strong or weak verb');
    expect(conjugationLabel(verbForms(entry({ pos: ['verb'], info: { past: 'brachte', conjugation: 'mixed' } }))!)).toBe('mixed verb');
  });

  it('shows nothing for nouns and for old packs without the facts', () => {
    expect(verbForms(entry({ pos: ['noun'], info: { past: 'x' } }))).toBeUndefined();
    expect(verbForms(entry({ pos: ['verb'] }))).toBeUndefined();
    expect(verbForms(entry({ pos: ['verb'], info: { gender: 'm' } }))).toBeUndefined();
    expect(quickDetails(token({}), entry({ pos: ['verb'] }))).toEqual([]);
    expect(detailLines(token({}), undefined)).toEqual([]);
  });

  it('puts past and perfect in the quick popup and all forms in the panel', () => {
    const quick = quickDetails(token({ text: 'geht' }), gehen);
    expect(quick.map((e) => e.className)).toEqual(['forms verb-forms']);
    expect(quick[0]!.textContent).toBe('ging · ist gegangen');
    const [line] = detailLines(token({ text: 'geht' }), gehen);
    expect(line!.className).toBe('grammar verb');
    expect(line!.textContent).toBe('forms geht · ging · ist gegangenstrong verb');
  });

  it('keeps its facts out of the panel’s list of other facts', () => {
    for (const key of ['present3', 'past', 'participle', 'auxiliary', 'conjugation', 'measure']) expect(DETAIL_FACTS).toContain(key);
  });
});

describe('Chinese measure words (LANG-56)', () => {
  it('reads them with tone-marked pinyin', () => {
    expect(measureWords(shu)).toEqual([
      ['本', 'běn'],
      ['册', 'cè'],
    ]);
    expect(measureWords(entry({}))).toEqual([]);
    expect(measureWords(entry({ info: { measure: 'nonsense' } }))).toEqual([]);
  });

  it('shows the first in the quick popup and all in the panel', () => {
    const quick = quickDetails(token({ text: '书' }), shu);
    expect(quick.map((e) => [e.className, e.textContent])).toEqual([['forms measure', '本 běn']]);
    const [line] = detailLines(token({ text: '书' }), shu);
    expect(line!.className).toBe('grammar measure');
    expect(line!.querySelectorAll('.measure-word')).toHaveLength(2);
    expect(line!.textContent).toContain('measure words');
  });
});

describe('Japanese names (LANG-38)', () => {
  it('names the kinds a JMnedict entry gives', () => {
    const tanaka = entry({ pos: ['name'], senses: [{ glosses: ['Tanaka'], tags: ['surname', 'place'] }] });
    expect(nameKinds(tanaka)).toEqual(['family name', 'place name']);
    const [line] = detailLines(token({ text: '田中' }), tanaka);
    expect(line!.className).toBe('grammar name-kind');
    expect(nameKinds(entry({ pos: ['noun'], senses: [{ glosses: ['x'], tags: ['place'] }] }))).toEqual([]);
  });
});

describe('Chinese tones (LANG-53)', () => {
  const nihao = token({ text: '你好', reading: 'nǐ hǎo', tones: [2, 3], spoken: 'ní hǎo' });

  it('uses the tones as said, or the dictionary’s when asked', () => {
    expect(tokenTones(nihao, true)).toEqual([2, 3]);
    expect(tokenTones(nihao, false)).toEqual([3, 3]);
    expect(lineReading(nihao, true)).toBe('ní hǎo');
    expect(lineReading(nihao, false)).toBe('nǐ hǎo');
    // Old engines give no tones: the reading's are used.
    expect(tokenTones(token({ text: '一个', reading: 'yī ge' }), true)).toEqual([1, 5]);
    expect(lineReading(token({ text: '是', reading: 'shì' }), true)).toBe('shì');
  });

  it('gives no tones to words that are not all Chinese characters or do not line up', () => {
    expect(tokenTones(token({ text: 'P波', reading: 'P bō' }), true)).toBeUndefined();
    expect(tokenTones(token({ text: '你好', reading: 'nǐ' }), false)).toBeUndefined();
    expect(tokenTones(token({ text: '你好' }), true)).toBeUndefined();
    expect(toneSpans(token({ text: 'Haus' }), true)).toBeUndefined();
  });

  it('colours each character, leaving the neutral tone plain', () => {
    const spans = toneSpans(token({ text: '一个', reading: 'yī ge', tones: [2, 5] }), true)!;
    expect(spans.map((s) => [s.textContent, s.className])).toEqual([
      ['一', 'tn tn2'],
      ['个', 'tn'],
    ]);
    expect(toneClass(5)).toBeUndefined();
    expect(toneClass(undefined)).toBeUndefined();
    expect(toneClass(4)).toBe('tn4');
  });

  it('keeps tone colours off and tone changes on by default, also for settings saved before', () => {
    expect(OVERLAY_WORDS_DEFAULTS).toMatchObject({ toneColours: false, toneChanges: true });
    expect(normalizeOverlayWords({ chineseReading: 'zhuyin' })).toEqual({ chineseReading: 'zhuyin', toneColours: false, toneChanges: true, wordSpacing: 'auto', wordMarks: true });
    expect(normalizeOverlayWords({ toneColours: true, toneChanges: false })).toMatchObject({ toneColours: true, toneChanges: false });
    expect(normalizeOverlayWords(undefined)).toEqual(OVERLAY_WORDS_DEFAULTS);
  });

  it('colours only when the host flag is on, and hands hover colours back to the underline', () => {
    const css = readFileSync(join(import.meta.dirname, '..', 'lib/overlay.css'), 'utf8');
    for (const tone of [1, 2, 3, 4]) expect(css).toContain(`:host([data-tones='true']) .word .tn${tone}`);
  });

  it('reaches AA contrast on the line box over a white picture', () => {
    const box = over('rgba(8, 8, 8, 0.72)', '#ffffff');
    for (const [tone, colour] of Object.entries(LINE_TONE_COLOURS)) expect(contrastRatio(colour, box), `tone ${tone}`).toBeGreaterThanOrEqual(4.5);
  });

  it('keeps the four colours and the white text apart for the common kinds of colour blindness', () => {
    // As for the gender colours (test/word-popup-theme.test.ts): Machado et al. (2009), CIE Lab ΔE76.
    const SIMULATIONS: Record<string, number[][] | null> = {
      normal: null,
      protanopia: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
      deuteranopia: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
      tritanopia: [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.3039]],
    };
    const linear = (v: number) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
    const lab = (colour: string, m: number[][] | null): number[] => {
      const l = parseColour(colour).slice(0, 3).map(linear);
      const [r, g, b] = m ? m.map((row) => Math.min(1, Math.max(0, row[0]! * l[0]! + row[1]! * l[1]! + row[2]! * l[2]!))) : l;
      const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
      const x = f((r! * 0.4124 + g! * 0.3576 + b! * 0.1805) / 0.95047);
      const y = f(r! * 0.2126 + g! * 0.7152 + b! * 0.0722);
      const z = f((r! * 0.0193 + g! * 0.1192 + b! * 0.9505) / 1.08883);
      return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
    };
    // The line's text colour, which neutral-tone characters keep.
    const colours = [...Object.values(LINE_TONE_COLOURS), '#ffffff'];
    for (const [vision, m] of Object.entries(SIMULATIONS)) {
      const labs = colours.map((c) => lab(c, m));
      for (let i = 0; i < labs.length; i++) {
        for (let j = i + 1; j < labs.length; j++) {
          const distance = Math.hypot(...labs[i]!.map((v, k) => v - labs[j]![k]!));
          expect(distance, `${vision}: ${colours[i]} and ${colours[j]}`).toBeGreaterThanOrEqual(20);
        }
      }
    }
  });
});
