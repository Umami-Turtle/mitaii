import { describe, expect, it } from 'vitest';
import type { SourceInfo } from '../protocol.ts';
import { fallbackChoice, rankSubtitles } from './tracks.ts';

const settings = { targetLang: 'de', nativeLang: 'en', showTranslation: true };
const src = (id: string, lang?: string, extra: Partial<SourceInfo> = {}): SourceInfo => ({ id, label: id, lang, origin: 'file', lines: 10, ...extra });

describe('the order subtitle files are offered in', () => {
  it('puts the same name first, then plain before SDH before signs-only', () => {
    const files = ['Show.S01E02.de.forced.srt', 'Show S01E02 de.srt', 'Show.S01E02.de.sdh.srt', 'Show.S01E02.de.srt'].map((name) => ({ file: { name }, lang: 'de' }));
    expect(rankSubtitles('Show.S01E02.mkv', files).map((m) => m.file.name)).toEqual(['Show.S01E02.de.srt', 'Show.S01E02.de.sdh.srt', 'Show.S01E02.de.forced.srt', 'Show S01E02 de.srt']);
  });
});

describe('filling roles the automatic pick left empty', () => {
  it('changes nothing the session already chose', () => {
    expect(fallbackChoice([src('a', 'de'), src('b', 'en')], { subtitles: 'a', translation: 'b' }, settings)).toEqual({});
  });

  it('shows a file in an unknown language rather than nothing', () => {
    expect(fallbackChoice([src('a'), src('b', 'en')], { translation: 'b' }, settings)).toEqual({ subtitles: 'a' });
  });

  it('shows a file in a third language rather than nothing, but never the learner’s own as the subtitles', () => {
    expect(fallbackChoice([src('a', 'fr'), src('b', 'en')], {}, settings)).toEqual({ subtitles: 'a', translation: 'b' });
    expect(fallbackChoice([src('b', 'en')], {}, settings)).toEqual({ translation: 'b' });
  });

  it('skips files that failed or are empty', () => {
    expect(fallbackChoice([src('a', 'de', { error: 'bad' }), src('b', 'de', { lines: 0 }), src('c')], {}, settings)).toEqual({ subtitles: 'c' });
  });

  it('adds no translation when it is off or the same language', () => {
    expect(fallbackChoice([src('a', 'de'), src('b', 'en')], { subtitles: 'a' }, { ...settings, showTranslation: false })).toEqual({});
    expect(fallbackChoice([src('a', 'en'), src('b', 'en')], { subtitles: 'a' }, { ...settings, targetLang: 'en' })).toEqual({});
  });
});
