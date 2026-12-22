/**
 * Writing practice (SRS-19): the learner draws the character stroke by stroke with a mouse, pen or
 * finger. A right stroke turns into the printed one; a wrong one fades with a word on what was wrong, and
 * after two misses the stroke is shown. Without drawing, "Show this stroke" steps through, and says in
 * words where each stroke starts and which way it goes. `onDone` hands back how it went, for a review card.
 */
import { Button } from '@ui-sdk/react/button';
import { Field, FieldLabel } from '@ui-sdk/react/field';
import { Switch, SwitchThumb } from '@ui-sdk/react/switch';
import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { useT } from '../../lib/i18n/react.tsx';
import type { StrokeData } from '../../lib/lang-details/characters.ts';
import { shapeOf, type Point } from '../../lib/lang-details/stroke-shape.ts';
import { checkStroke, describeStroke, type Miss, type WritingResult } from '../../lib/lang-details/writing.ts';
import { penWidth } from './StrokeOrder.tsx';

const HINT_AFTER = 2;

interface Go extends WritingResult {
  /** Strokes on the paper. */
  done: number;
  /** Misses at the stroke that is due. */
  here: number;
  /** What to say about the last thing that happened. */
  said?: Miss | 'good' | 'shown';
}
const FRESH: Go = { strokes: 0, misses: 0, shown: 0, done: 0, here: 0 };

export function WritingPractice({ char, lang, data, onDone, fromMemory = false }: { char: string; lang: string; data: StrokeData; onDone?: (result: WritingResult) => void; /** W73 (SRS-34): a question: the character is neither drawn nor named until it is written. */ fromMemory?: boolean }) {
  const t = useT();
  const total = data.strokes.length;
  const shapes = useMemo(() => shapeOf(data.strokes, data.viewBox), [data]);
  const [x0 = 0, y0 = 0, width = 109, height = 109] = data.viewBox.split(/\s+/).map(Number);
  const pen = penWidth(data.viewBox);
  const [go, setGo] = useState<Go>(FRESH);
  const [outline, setOutline] = useState(!fromMemory);
  const [line, setLine] = useState<Point[]>([]);
  const [wrong, setWrong] = useState<Point[]>([]);
  const drawing = useRef<{ id: number; points: Point[] }>(undefined);

  const restart = () => {
    drawing.current = undefined;
    setGo(FRESH);
    setLine([]);
    setWrong([]);
  };
  useEffect(restart, [char, data]);

  const finished = go.done >= total;
  const hint = !finished && go.here >= HINT_AFTER;

  const step = (next: Go) => {
    setGo(next);
    if (next.done >= total) onDone?.({ strokes: total, misses: next.misses, shown: next.shown });
  };

  const at = (e: PointerEvent<SVGSVGElement>): Point => {
    const box = e.currentTarget.getBoundingClientRect();
    return [(e.clientX - box.left) / box.width, (e.clientY - box.top) / box.height];
  };
  const down = (e: PointerEvent<SVGSVGElement>) => {
    if (finished || !e.isPrimary || e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drawing.current = { id: e.pointerId, points: [at(e)] };
    setWrong([]);
    setLine(drawing.current.points);
  };
  const move = (e: PointerEvent<SVGSVGElement>) => {
    const d = drawing.current;
    if (!d || d.id !== e.pointerId) return;
    d.points = [...d.points, at(e)];
    setLine(d.points);
  };
  const up = (e: PointerEvent<SVGSVGElement>) => {
    const d = drawing.current;
    if (!d || d.id !== e.pointerId) return;
    drawing.current = undefined;
    setLine([]);
    const miss = checkStroke(d.points, shapes, go.done);
    if (!miss) return step({ ...go, done: go.done + 1, here: 0, said: 'good' });
    setWrong(d.points);
    // A tap is a slip of the hand, not a stroke got wrong.
    const count = miss === 'short' ? 0 : 1;
    step({ ...go, misses: go.misses + count, here: go.here + count, said: miss });
  };
  const cancel = () => {
    drawing.current = undefined;
    setLine([]);
  };

  const words = !finished ? describeStroke(shapes[go.done]!) : undefined;
  const description = words && t(words.bends ? 'cjk.write.describeBend' : 'cjk.write.describe', { from: t(`cjk.from.${words.from}`), to: t(`cjk.to.${words.to}`) });
  const said = finished
    ? go.shown
      ? t('cjk.write.doneShown', { count: go.shown })
      : go.misses
        ? t('cjk.write.doneMisses', { count: go.misses })
        : t('cjk.write.donePerfect')
    : [go.said && go.said !== 'shown' ? t(`cjk.write.${go.said}`) : !go.said ? t('cjk.write.start') : '', hint || go.said === 'shown' ? description : ''].filter(Boolean).join(' ');

  const drawn = (points: Point[]) => points.map((p) => `${x0 + p[0] * width},${y0 + p[1] * height}`).join(' ');
  const start = !finished ? shapes[go.done]![0]! : undefined;
  return (
    <figure className="stroke-order writing" data-state={finished ? 'done' : 'writing'} data-done={go.done} data-misses={go.misses}>
      <svg
        viewBox={data.viewBox}
        role="img"
        aria-label={fromMemory ? t('writingCard.area') : t('cjk.write.area', { char })}
        className="stroke-svg writing-area"
        data-strokes={total}
        data-shown={go.done}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={cancel}
      >
        {outline && (
          <g className="guide" strokeWidth={pen}>
            {data.strokes.map((d, i) => (
              <path key={i} d={d} />
            ))}
          </g>
        )}
        <g className="ink" strokeWidth={pen}>
          {data.strokes.slice(0, go.done).map((d, i) => (
            <path key={i} d={d} pathLength={1} className="done" />
          ))}
        </g>
        {hint && (
          <g className="ink write-hint" strokeWidth={pen}>
            <path key={`${go.done}-${go.here}`} d={data.strokes[go.done]} pathLength={1} className="drawing" style={{ animationDuration: '900ms' }} />
            <circle cx={x0 + start![0] * width} cy={y0 + start![1] * height} r={width * 0.03} />
          </g>
        )}
        <g className="drawn" strokeWidth={width * 0.03}>
          {line.length > 0 && <polyline points={drawn(line)} />}
          {wrong.length > 0 && <polyline key={go.misses} className="wrong" points={drawn(wrong)} />}
        </g>
      </svg>
      <figcaption>
        <span className="stroke-count">{finished ? t('character.strokes', { count: total }) : t('cjk.write.count', { n: go.done + 1, total })}</span>
        <span className="stroke-controls">
          <Button data-variant="outline" disabled={finished} focusableWhenDisabled onClick={() => step({ ...go, shown: go.shown + 1, done: go.done + 1, here: 0, said: 'shown' })}>
            {t('cjk.write.showStroke')}
          </Button>
          <Button data-variant="ghost" onClick={restart}>
            {t('cjk.write.again')}
          </Button>
        </span>
        {!fromMemory && (
          <Field className="outline-switch">
            <Switch checked={outline} onCheckedChange={setOutline}>
              <SwitchThumb />
            </Switch>
            <FieldLabel>{t('cjk.write.outline')}</FieldLabel>
          </Field>
        )}
      </figcaption>
      <p className="write-said" role="status" data-said={finished ? 'done' : (go.said ?? 'start')}>
        {said}
      </p>
      <p className="credit muted">{t('character.source', { source: `${data.source} (${data.license})` })}</p>
      {!fromMemory && (
        <span className="visually-hidden" lang={lang}>
          {char}
        </span>
      )}
    </figure>
  );
}
