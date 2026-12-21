// @vitest-environment jsdom
/**
 * W57: what the word popup, cards, character page and word spacing add for German, Japanese and
 * Chinese in depth — governed cases (LANG-24), pitch accent (LANG-34), characters (LANG-35, LANG-36,
 * LANG-55), readings of homographs (LANG-37) and spaces between words (LANG-54).
 */
import type { Entry, Token } from '@mitaii/engine/view';
import { describe, expect, it } from 'vitest';
import { penWidth } from '../entrypoints/character/StrokeOrder.tsx';
import { hanOf, knownCharacters, knownCharsSummary, learnability, readingOfKey, strokesOf, wordOfKey, type StrokeFile } from '../lib/lang-details/characters.ts';
import { accentMorae } from '../lib/lang-details/CardDepth.tsx';
import { accentView, cardDepth, characterLinks, governs, governsChip, governsText, nextSenseStep, otherReadings, packAccents, withoutGoverns } from '../lib/lang-details/depth.ts';
import { detailLines, quickDetails } from '../lib/lang-details/popup.ts';
import { applySpacing, knownShare, normalizeSpacing, spacingGap, writesWithoutSpaces } from '../lib/lang-details/spacing.ts';
import { normalizeOverlayWords } from '../lib/overlay/settings.ts';

const entry = (over: Partial<Entry>): Entry => ({ id: 1, headword: 'x', pos: [], senses: [{ glosses: ['x'] }], keys: [], ...over });
const token = (over: Partial<Token>): Token => ({ text: 'x', start: 0, end: 1, isWord: true, ...over });

const wartenAuf = entry({ headword: 'warten', pos: ['verb'], senses: [{ glosses: ['to wait'], tags: ['intransitive'] }, { glosses: ['to wait for'], tags: ['gov:auf+acc', 'informal'] }] });
const helfen = entry({ headword: 'helfen', pos: ['verb'], senses: [{ glosses: ['to help'], tags: ['gov:dat'] }] });

describe('governed cases (LANG-24)', () => {
  it('reads the codes from a sense and leaves the other tags', () => {
    expect(governs(wartenAuf.senses[1]!.tags)).toEqual(['auf+acc']);
    expect(withoutGoverns(wartenAuf.senses[1]!.tags!)).toEqual(['informal']);
    expect(governs(undefined)).toEqual([]);
  });

  it('says them short in the quick popup and long in the panel', () => {
    expect(governsText(['auf+acc'])).toBe('auf + acc.');
    expect(governsText(['dat'], true)).toBe('+ dative');
    expect(governsText(['refl', 'gen'])).toBe('sich · + gen.');
    expect(governsText(['refl-dat'], true)).toBe('sich (dative)');
  });

  it('marks the German preposition as German', () => {
    const chip = governsChip(['auf+acc'])!;
    expect(chip.querySelector('[lang="de"]')?.textContent).toBe('auf');
    expect(chip.textContent).toContain('acc.');
    expect(governsChip([])).toBeNull();
  });

  it('follows the meaning the line uses, in the quick popup and the panel', () => {
    // The meaning in use is the one the learner picked (MINE-23), or the one the gloss matches.
    const quick = quickDetails({ ...token({ text: 'warte' }), sense: 1 } as Token, wartenAuf);
    expect(quick.map((e) => e.textContent).join('|')).toContain('auf + acc.');
    expect(quickDetails(token({ text: 'warte', gloss: 'to wait' }), wartenAuf).some((e) => e.classList.contains('governs'))).toBe(false);
    const panel = detailLines(token({ text: 'hilft' }), helfen).find((e) => e.classList.contains('governs-line'));
    expect(panel?.textContent).toBe('takes + dative');
  });

  it('goes on the card, sense by sense', () => {
    expect(cardDepth(wartenAuf)).toEqual({ governs: [[], ['auf+acc']] });
    expect(cardDepth(entry({}))).toEqual({});
  });
});

describe('pitch accent (LANG-34)', () => {
  const hashi = entry({ headword: '箸', reading: 'はし', info: { accent: '1' } });
  const two = entry({ headword: '日本', reading: 'にほん', info: { accent: ['2', '0'] } });

  it('reads one accent or several from the pack', () => {
    expect(packAccents(hashi)).toEqual([1]);
    expect(packAccents(two)).toEqual([2, 0]);
    expect(packAccents(entry({}))).toEqual([]);
    expect(packAccents(entry({ info: { accent: 'x' } }))).toEqual([]);
  });

  it('draws the first accent and names the others', () => {
    const el = accentView('はし', hashi)!;
    expect(el.classList.contains('pack-accent')).toBe(true);
    expect(el.textContent).toContain('は');
    expect(accentView('にほん', two)!.querySelector('.pitch-other')?.textContent).toBe('[0]');
    expect(accentView('はし', entry({}))).toBeNull();
    expect(accentView(undefined, hashi)).toBeNull();
  });

  it('marks high morae and the downstep on cards', () => {
    // 箸 [1]: high-low, falling after the first mora.
    expect(accentMorae('はし', 1)).toEqual([
      { mora: 'は', high: true, drop: true },
      { mora: 'し', high: false, drop: false },
    ]);
    // 端 [0]: low-high, no fall inside the word.
    expect(accentMorae('はし', 0).map((m) => m.high)).toEqual([false, true]);
    // きょう counts two morae.
    expect(accentMorae('きょう', 1).map((m) => m.mora)).toEqual(['きょ', 'う']);
    expect(cardDepth(hashi)).toEqual({ accent: [1] });
  });
});

describe('characters (LANG-35, LANG-36, LANG-55)', () => {
  it('splits knowledge keys', () => {
    expect(wordOfKey('生|なま')).toBe('生');
    expect(readingOfKey('生|なま')).toBe('なま');
    expect(wordOfKey('学生')).toBe('学生');
    expect(readingOfKey('学生')).toBeUndefined();
    expect(hanOf('食べ物を食べる')).toEqual(['食', '物']);
  });

  it('builds the known-character set from known words only', () => {
    const known = knownCharacters([
      { key: '学生|がくせい', state: 'known' },
      { key: '先生|せんせい', state: 'known' },
      { key: '生|なま', state: 'learning' },
      { key: 'ある|ある', state: 'known' },
    ]);
    expect([...known.keys()]).toEqual(['学', '生', '先']);
    expect(known.get('生')).toEqual(['学生|がくせい', '先生|せんせい']);
    expect(knownCharsSummary('ja', known)).toEqual({ lang: 'ja', count: 3, chars: ['生', '学', '先'] });
  });

  it('scores how much of a new word is already known', () => {
    const known = new Set(['学', '生']);
    expect(learnability('学校', known)).toEqual({ chars: ['学', '校'], known: ['学'], score: 0.5 });
    expect(learnability('生', known).score).toBe(1);
    expect(learnability('ありがとう', known).score).toBe(1);
    expect(learnability('校長', known).score).toBe(0);
  });

  it('takes one character’s strokes from the pack file', () => {
    const file: StrokeFile = { format: 1, source: 'KanjiVG', license: 'CC BY-SA 3.0', viewBox: '0 0 109 109', chars: { 人: { s: ['M1,1L2,2', 'M3,3L4,4'], p: ['丿'] } } };
    expect(strokesOf(file, '人')).toEqual({ strokes: ['M1,1L2,2', 'M3,3L4,4'], parts: ['丿'], hint: undefined, viewBox: '0 0 109 109', source: 'KanjiVG', license: 'CC BY-SA 3.0' });
    expect(strokesOf(file, '大')).toBeUndefined();
    expect(strokesOf(undefined, '人')).toBeUndefined();
  });

  it('draws a pen as wide for both grids', () => {
    expect(penWidth('0 0 109 109')).toBeCloseTo(3.6, 1);
    expect(penWidth('0 0 1024 1024')).toBeCloseTo(66.6, 1);
  });

  it('adds a named button to each character line, and says how well it is known', () => {
    const line = () => {
      const el = document.createElement('div');
      el.innerHTML = '<span class="char-glyph">生</span><div class="char-info"></div>';
      return el;
    };
    const [a, b] = characterLinks([line(), line()], ['生', '学'], 'ja', { 生: 3 }) as HTMLElement[];
    const open = a!.querySelector('button.char-open')!;
    expect(open.getAttribute('aria-label')).toBe('Open the page for 生');
    expect(a!.querySelector('.char-glyph')?.getAttribute('lang')).toBe('ja');
    expect(a!.querySelector('.char-known.known')?.textContent).toBe('you know it from 3 words');
    expect(b!.querySelector('.char-known')?.textContent).toBe('new to you');
  });
});

describe('homographs by reading (LANG-37)', () => {
  const nama = entry({ id: 10, headword: '生', reading: 'なま', senses: [{ glosses: ['raw'] }, { glosses: ['live'] }] });
  const sei = entry({ id: 11, headword: '生', reading: 'せい', senses: [{ glosses: ['life'] }] });
  const sho = entry({ id: 12, headword: '生', reading: 'しょう', senses: [{ glosses: ['life (Buddhism)'] }] });
  const other = entry({ id: 13, headword: '生きる', reading: 'いきる' });

  it('lists the other readings of the same written word', () => {
    expect(otherReadings(nama, [nama, sei, other, sho, sei])).toEqual(['せい', 'しょう']);
    expect(otherReadings(nama, [nama])).toEqual([]);
    expect(otherReadings(undefined, [nama, sei])).toEqual([]);
  });

  it('steps through the meanings, then to the next reading, and round again', () => {
    const readings = new Map([[10, 'なま'], [11, 'せい'], [12, 'しょう'], [14, 'なま']]);
    const of = (id: number) => readings.get(id);
    const ids = [10, 14, 11, 12];
    expect(nextSenseStep(ids, 10, 0, 2, of)).toEqual({ entryId: 10, sense: 1 });
    // After なま's last meaning, the next entry read otherwise (14 reads なま too).
    expect(nextSenseStep(ids, 10, 1, 2, of)).toEqual({ entryId: 11, sense: 0 });
    expect(nextSenseStep(ids, 11, 0, 1, of)).toEqual({ entryId: 12, sense: 0 });
    expect(nextSenseStep(ids, 12, 0, 1, of)).toEqual({ entryId: 10, sense: 0 });
    // One reading only: round its meanings.
    expect(nextSenseStep([10], 10, 1, 2, of)).toEqual({ entryId: 10, sense: 0 });
  });
});

describe('spaces between words (LANG-54)', () => {
  it('applies to languages written without spaces', () => {
    expect(writesWithoutSpaces('ja')).toBe(true);
    expect(writesWithoutSpaces('zh-TW')).toBe(true);
    expect(writesWithoutSpaces('de')).toBe(false);
    expect(spacingGap('on', 'de', 0)).toBe(0);
  });

  it('fades with the share of the line known, unless always on or off', () => {
    expect(spacingGap('auto', 'ja', 0)).toBe(0.3);
    expect(spacingGap('auto', 'ja', 0.6)).toBe(0.3);
    expect(spacingGap('auto', 'ja', 0.75)).toBe(0.15);
    expect(spacingGap('auto', 'ja', 0.9)).toBe(0);
    expect(spacingGap('auto', 'ja', undefined)).toBe(0);
    expect(spacingGap('on', 'zh', 1)).toBe(0.3);
    expect(spacingGap('off', 'zh', 0)).toBe(0);
  });

  it('counts only the words that count', () => {
    const counts = [true, false, true, true];
    const known = [true, true, false, true];
    expect(knownShare(4, (i) => counts[i]!, (i) => known[i]!)).toBeCloseTo(2 / 3);
    expect(knownShare(2, () => false, () => true)).toBeUndefined();
  });

  it('sets and clears the gap on the line', () => {
    const el = document.createElement('div');
    applySpacing(el, 0.2);
    expect(el.classList.contains('mt-spaced')).toBe(true);
    expect(el.style.getPropertyValue('--mt-word-gap')).toBe('0.2em');
    applySpacing(el, 0);
    expect(el.classList.contains('mt-spaced')).toBe(false);
    expect(el.style.getPropertyValue('--mt-word-gap')).toBe('');
  });

  it('is saved with the line’s other word settings, "auto" by default', () => {
    expect(normalizeSpacing('nonsense')).toBe('auto');
    expect(normalizeOverlayWords({}).wordSpacing).toBe('auto');
    expect(normalizeOverlayWords({ wordSpacing: 'off' }).wordSpacing).toBe('off');
  });
});
