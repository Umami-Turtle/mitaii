import { describe, expect, it } from 'vitest';
import { isSubtitleFile, isVideoFile, languageFromName, nameMatch, sortFiles, stem, subtitlesFor, unmatchedSubtitles } from './names.ts';

const f = (name: string, type = '') => ({ name, type });

describe('file kinds', () => {
  it('tells videos, subtitles and other files apart', () => {
    expect(isVideoFile(f('Show.S01E02.mkv'))).toBe(true);
    expect(isVideoFile(f('clip', 'video/mp4'))).toBe(true);
    expect(isVideoFile(f('movie.WEBM'))).toBe(true);
    expect(isVideoFile(f('Show.S01E02.de.srt'))).toBe(false);
    expect(isSubtitleFile(f('Show.S01E02.de.srt'))).toBe(true);
    expect(isSubtitleFile(f('Show.ass'))).toBe(true);
    expect(isSubtitleFile(f('subs.zip'))).toBe(true);
    expect(isSubtitleFile(f('cover.jpg', 'image/jpeg'))).toBe(false);
  });

  it('sorts a drop, episodes in order', () => {
    const sorted = sortFiles([f('Show - 10.mkv'), f('Show - 2.mkv'), f('Show - 2.de.srt'), f('notes.pdf')]);
    expect(sorted.videos.map((v) => v.name)).toEqual(['Show - 2.mkv', 'Show - 10.mkv']);
    expect(sorted.subtitles.map((v) => v.name)).toEqual(['Show - 2.de.srt']);
    expect(sorted.other.map((v) => v.name)).toEqual(['notes.pdf']);
  });

  it('takes the extension and any folder off a name', () => {
    expect(stem('Show.S01E02.mkv')).toBe('Show.S01E02');
    expect(stem('dir/Show.S01E02.de.srt')).toBe('Show.S01E02.de');
    expect(stem('README')).toBe('README');
  });
});

describe('language from a subtitle file name', () => {
  it('reads the part after the video name', () => {
    expect(languageFromName('Show.S01E02.de.srt', 'Show.S01E02.mkv')).toBe('de');
    expect(languageFromName('Show.S01E02.German.forced.ass', 'Show.S01E02.mkv')).toBe('de');
    expect(languageFromName('Show.S01E02.ger.srt', 'Show.S01E02.mkv')).toBe('de');
    expect(languageFromName('Show.S01E02.ja.srt', 'Show.S01E02.mkv')).toBe('ja');
    expect(languageFromName('Show.S01E02.zh-Hans.srt', 'Show.S01E02.mkv')).toBe('zh');
    expect(languageFromName('Show.S01E02.pt-BR.srt', 'Show.S01E02.mkv')).toBe('pt');
    expect(languageFromName('Show.S01E02.en.sdh.srt', 'Show.S01E02.mkv')).toBe('en');
    // "he" right after the video's name is Hebrew.
    expect(languageFromName('Show.S01E02.he.srt', 'Show.S01E02.mkv')).toBe('he');
  });

  it('gives nothing when the name says nothing', () => {
    expect(languageFromName('Show.S01E02.srt', 'Show.S01E02.mkv')).toBeUndefined();
    expect(languageFromName('Show.S01E02.forced.srt', 'Show.S01E02.mkv')).toBeUndefined();
    expect(languageFromName('Show.S01E02.WEB-DL.srt', 'Show.S01E02.mkv')).toBeUndefined();
  });

  it('without the video name, looks only at the end, and not at title words', () => {
    expect(languageFromName('Show - 1x02 [ger].srt')).toBe('de');
    expect(languageFromName('Show_S01E02_Japanese.ass')).toBe('ja');
    expect(languageFromName('Le.Fabuleux.Destin.de.Amelie.Poulain.srt')).toBeUndefined();
    expect(languageFromName('Back.to.the.Future.srt')).toBeUndefined();
    expect(languageFromName('Who.Is.He.srt')).toBeUndefined();
  });
});

describe('matching subtitles to videos', () => {
  it('scores the same name, the same show and episode, the same episode', () => {
    expect(nameMatch('Show.S01E02.1080p.mkv', 'Show.S01E02.1080p.de.srt')).toBe(3);
    expect(nameMatch('Show.S01E02.1080p.WEB.mkv', 'Show S01E02 German.srt')).toBe(2);
    expect(nameMatch('[Group] Show - S01E02 [1080p].mkv', 'Other title 1x02.srt')).toBe(1);
    expect(nameMatch('Show.S01E02.mkv', 'Show.S01E03.de.srt')).toBe(0);
    expect(nameMatch('Show.S01E02.mkv', 'Show.S02E02.de.srt')).toBe(0);
    expect(nameMatch('Movie.mkv', 'Different.srt')).toBe(0);
  });

  it('gives every subtitle file to a single video', () => {
    const video = f('holiday.mp4');
    const matched = subtitlesFor(video, [video], [f('any name.srt'), f('holiday.ja.srt')]);
    expect(matched.map((m) => [m.file.name, m.lang])).toEqual([
      ['any name.srt', undefined],
      ['holiday.ja.srt', 'ja'],
    ]);
  });

  it('with several videos, gives each its own episode and leaves the rest for the learner', () => {
    const e1 = f('Show.S01E01.mkv');
    const e2 = f('Show.S01E02.mkv');
    const subs = [f('Show.S01E01.de.srt'), f('Show.S01E02.de.srt'), f('Show.S01E02.en.srt'), f('Show S01E01 English.srt'), f('random.srt')];
    expect(subtitlesFor(e1, [e1, e2], subs).map((m) => [m.file.name, m.lang])).toEqual([
      ['Show.S01E01.de.srt', 'de'],
      ['Show S01E01 English.srt', 'en'],
    ]);
    expect(subtitlesFor(e2, [e1, e2], subs).map((m) => m.file.name)).toEqual(['Show.S01E02.de.srt', 'Show.S01E02.en.srt']);
    expect(unmatchedSubtitles([e1, e2], subs).map((s) => s.name)).toEqual(['random.srt']);
    expect(unmatchedSubtitles([e1], subs)).toEqual([]);
  });

  it('gives a subtitle file that fits two videos equally to neither', () => {
    const a = f('Show.S01E02.720p.mkv');
    const b = f('Show.S01E02.1080p.mkv');
    const sub = f('Show S01E02.srt');
    expect(subtitlesFor(a, [a, b], [sub])).toEqual([]);
    expect(unmatchedSubtitles([a, b], [sub])).toEqual([sub]);
  });
});
