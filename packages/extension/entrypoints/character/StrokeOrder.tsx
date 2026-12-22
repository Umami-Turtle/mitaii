/**
 * Stroke order, drawn one stroke after another (LANG-35, LANG-55). Each stroke is an SVG path with
 * `pathLength="1"`, so drawing it is moving its dash from 1 to 0 whatever its real length. The whole
 * character stays faintly underneath as a guide. With reduced motion the strokes appear one at a time
 * without being drawn.
 */
import { Button } from '@ui-sdk/react/button';
import { useEffect, useState } from 'react';
import { useT } from '../../lib/i18n/react.tsx';
import type { StrokeData } from '../../lib/lang-details/characters.ts';
import './strokes.css'; // W73: shared with the review page

/** How long one stroke takes to draw, and the pause after it. */
const STROKE_MS = 550;
const GAP_MS = 150;

const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** The pen width in the drawing's own units: KanjiVG's 109 grid draws thin centre lines; Make Me a Hanzi's 1024 grid, wide ones. */
export function penWidth(viewBox: string): number {
  const width = Number(viewBox.split(/\s+/)[2]) || 109;
  return width > 200 ? width * 0.065 : width * 0.033;
}

export function StrokeOrder({ char, lang, data }: { char: string; lang: string; data: StrokeData }) {
  const t = useT();
  const total = data.strokes.length;
  // Strokes fully drawn; the next one is being drawn while `playing`.
  const [shown, setShown] = useState(0);
  const [playing, setPlaying] = useState(true);

  useEffect(() => {
    setShown(0);
    setPlaying(true);
  }, [char, data]);

  useEffect(() => {
    if (!playing) return;
    if (shown >= total) {
      setPlaying(false);
      return;
    }
    const timer = setTimeout(() => setShown((n) => n + 1), (reducedMotion() ? 0 : STROKE_MS) + GAP_MS + (reducedMotion() ? 250 : 0));
    return () => clearTimeout(timer);
  }, [playing, shown, total]);

  const pen = penWidth(data.viewBox);
  const drawing = playing && shown < total ? shown : -1;
  return (
    <figure className="stroke-order">
      <svg viewBox={data.viewBox} role="img" aria-label={t('character.strokeOrder') + ': ' + char} className="stroke-svg" data-strokes={total} data-shown={shown}>
        <g className="guide" strokeWidth={pen}>
          {data.strokes.map((d, i) => (
            <path key={i} d={d} />
          ))}
        </g>
        <g className="ink" strokeWidth={pen}>
          {data.strokes.map((d, i) =>
            i < shown ? (
              <path key={i} d={d} pathLength={1} className="done" />
            ) : i === drawing ? (
              <path key={`${i}-${shown}`} d={d} pathLength={1} className="drawing" style={{ animationDuration: `${STROKE_MS}ms` }} />
            ) : null,
          )}
        </g>
      </svg>
      <figcaption>
        <span className="stroke-count" aria-live="polite">
          {shown} / {t('character.strokes', { count: total })}
        </span>
        <span className="stroke-controls">
          <Button data-variant="outline" onClick={() => (shown >= total ? (setShown(0), setPlaying(true)) : setPlaying(!playing))}>
            {playing ? t('character.pause') : t('character.play')}
          </Button>
          <Button
            data-variant="ghost"
            disabled={shown >= total}
            onClick={() => {
              setPlaying(false);
              setShown((n) => Math.min(total, n + 1));
            }}
          >
            {t('character.next')}
          </Button>
          <Button
            data-variant="ghost"
            onClick={() => {
              setShown(0);
              setPlaying(true);
            }}
          >
            {t('character.restart')}
          </Button>
        </span>
      </figcaption>
      <p className="credit muted">
        {t('character.source', { source: `${data.source} (${data.license})` })}
      </p>
      {/* The learned-language character, for screen readers reading the figure. */}
      <span className="visually-hidden" lang={lang}>
        {char}
      </span>
    </figure>
  );
}
