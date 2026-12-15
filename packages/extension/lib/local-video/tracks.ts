/**
 * Which subtitle track of a local video shows as the subtitles and which as the translation line
 * (MINE-07). The session picks by language as on sites (`VideoSession.autoPick`); this decides the
 * order files are offered in, and what to show when no track is in the language being learned.
 */
import { sameLanguage } from '../language-guess.ts';
import type { Settings, SourceInfo, SubtitleRole } from '../protocol.ts';
import { nameMatch, stem, type MatchedSubtitle } from './names.ts';

/** Signs-only and hearing-impaired versions come after the plain one of the same language. */
const FORCED = /(^|[.\s_\-[(])(forced|signs)([.\s_\-\])]|$)/i;
const SDH = /(^|[.\s_\-[(])(sdh|cc|hi)([.\s_\-\])]|$)/i;

/** Matched subtitle files, best first: the same name as the video, then plain before SDH before signs-only. */
export function rankSubtitles<F extends { name: string }>(videoName: string, matched: MatchedSubtitle<F>[]): MatchedSubtitle<F>[] {
  const score = (m: MatchedSubtitle<F>) => {
    const name = stem(m.file.name);
    return (3 - nameMatch(videoName, m.file.name)) * 10 + (FORCED.test(name) ? 2 : SDH.test(name) ? 1 : 0);
  };
  return [...matched].sort((a, b) => score(a) - score(b) || a.file.name.localeCompare(b.file.name));
}

export type TrackChoice = Partial<Record<SubtitleRole, string>>;

/**
 * What to show when the session's own pick left a role empty, after every track was read:
 * - subtitles: none is in the language being learned, but a track whose language is unknown or
 *   another language than the learner's own is there: show it rather than nothing;
 * - translation: as the session does, only a track in the learner's own language.
 * Returns only the roles to change.
 */
export function fallbackChoice(sources: SourceInfo[], selected: TrackChoice, settings: Pick<Settings, 'targetLang' | 'nativeLang' | 'showTranslation'>): TrackChoice {
  // Reading the picture (W31) is started by the session's "no subtitles" path, as its settings say.
  const usable = sources.filter((s) => !s.error && s.lines !== 0 && s.origin !== 'picture');
  const out: TrackChoice = {};
  if (!selected.subtitles) {
    const inTarget = usable.find((s) => sameLanguage(s.lang, settings.targetLang));
    const unknown = usable.find((s) => !s.lang && s.id !== selected.translation);
    const other = usable.find((s) => s.lang && !sameLanguage(s.lang, settings.nativeLang) && s.id !== selected.translation);
    const pick = inTarget ?? unknown ?? other;
    if (pick) out.subtitles = pick.id;
  }
  const subtitles = out.subtitles ?? selected.subtitles;
  if (!selected.translation && settings.showTranslation && !sameLanguage(settings.targetLang, settings.nativeLang)) {
    const pick = usable.find((s) => sameLanguage(s.lang, settings.nativeLang) && s.id !== subtitles);
    if (pick) out.translation = pick.id;
  }
  return out;
}
