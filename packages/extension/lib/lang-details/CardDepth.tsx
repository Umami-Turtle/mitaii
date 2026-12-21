/**
 * W57: on a word card's answer, the case or preposition the card's meaning takes (LANG-24: "auf + accusative")
 * and the word's pitch accent drawn over its reading (LANG-34). Both were kept on the card when it was made
 * (`CardEntry.governs`, `CardEntry.accent`, from the pack); older cards have neither and show nothing.
 */
import { morae, pitchLevels, toHiragana } from '../dictionaries/yomitan.ts';
import { useT } from '../i18n/react.tsx';
import { governsParts } from './facts.ts';
import './card-depth.css';

export interface CardDepthFacts {
  lang: string;
  reading?: string;
  sense?: number;
  entry?: { governs?: string[][]; accent?: number[] };
}

/** The reading's morae, each high or low, and where the pitch falls. */
export function accentMorae(reading: string, accent: number): { mora: string; high: boolean; drop: boolean }[] {
  const parts = morae(toHiragana(reading));
  const levels = pitchLevels(parts.length, accent);
  return parts.map((mora, i) => ({ mora, high: levels[i]!, drop: levels[i]! && !levels[i + 1] }));
}

export function CardDepth({ card }: { card: CardDepthFacts }) {
  const t = useT();
  const codes = card.entry?.governs?.[card.sense ?? 0] ?? [];
  const accent = card.entry?.accent?.[0];
  if (!codes.length && (accent === undefined || !card.reading)) return null;
  return (
    <p className="card-depth">
      {accent !== undefined && card.reading && (
        <span className="card-pitch" lang={card.lang} aria-label={t('dict.pitchLabel', { reading: card.reading, pitch: `[${accent}]` })}>
          {accentMorae(card.reading, accent).map((m, i) => (
            <span key={i} className={`mora${m.high ? ' hi' : ''}${m.drop ? ' drop' : ''}`} aria-hidden="true">
              {m.mora}
            </span>
          ))}
          <small className="muted" aria-hidden="true">
            {' '}[{accent}]
          </small>
        </span>
      )}
      {codes.length > 0 && (
        <span className="card-governs" title={t('depth.governsHint')}>
          <small className="muted">{t('depth.governsLabel')} </small>
          {codes.map((code, i) => {
            const p = governsParts(code, true);
            return (
              <span key={code}>
                {i > 0 && ' · '}
                {p.de && <span lang="de">{p.de}</span>}
                {p.text}
              </span>
            );
          })}
        </span>
      )}
    </p>
  );
}
