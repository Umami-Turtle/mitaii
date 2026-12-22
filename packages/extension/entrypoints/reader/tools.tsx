/**
 * The reader's tools (wave 10, W52): bookmarks, highlights and notes (READ-07), what is in the text
 * and what to learn first (READ-08, READ-09), the bar for reading aloud (READ-11) and the bar over a
 * selection. All ui-sdk parts; the text itself is drawn by `ReaderView`.
 */
import type { KnowledgeState } from '@mitaii/engine/view';
import { Button } from '@ui-sdk/react/button';
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from '@ui-sdk/react/collapsible';
import { Field, FieldDescription, FieldLabel } from '@ui-sdk/react/field';
import { Progress, ProgressIndicator, ProgressLabel, ProgressTrack, ProgressValue } from '@ui-sdk/react/progress';
import { SegmentedControl, SegmentedControlIndicator, SegmentedControlItem } from '@ui-sdk/react/segmented-control';
import { Slider, SliderControl, SliderIndicator, SliderThumb, SliderTrack, SliderValue } from '@ui-sdk/react/slider';
import { Switch, SwitchThumb } from '@ui-sdk/react/switch';
import { Textarea } from '@ui-sdk/react/textarea';
import { Toolbar, ToolbarButton } from '@ui-sdk/react/toolbar';
import { useEffect, useRef, useState } from 'react';
import { formatPercent, languageName } from '../../lib/i18n/format.ts';
import { getLocale } from '../../lib/i18n/index.ts';
import { useT } from '../../lib/i18n/react.tsx';
import { difficultyOf, estimate, recurringUnknown, worthLearningBefore, type BookAnalysis, type ListedWord } from '../../lib/reader/analysis.ts';
import { MAX_NOTE, sortMarks } from '../../lib/reader/marks.ts';
import { SPEED_LIMITS, type AloudStatus } from '../../lib/reader/read-aloud.ts';
import { MARK_COLOURS, type MarkColour, type ReaderDoc, type ReaderMark } from '../../lib/reader/types.ts';

import type { ReaderToast } from '../../lib/reader/view.ts';
import { TakeOut } from './TakeOut.tsx'; // W65

type T = ReturnType<typeof useT>;

// ------------------------------------------------------------------ small parts

export function Range({ label, value, min, max, step, format, onChange }: { label: string; value: number; min: number; max: number; step: number; format?: Intl.NumberFormatOptions; onChange: (v: number) => void }) {
  return (
    <Field className="look-slider">
      <Slider value={value} min={min} max={max} step={step} format={format} locale={getLocale()} onValueChange={(v) => onChange(v as number)}>
        <div className="row">
          <FieldLabel>{label}</FieldLabel>
          <SliderValue />
        </div>
        <SliderControl>
          <SliderTrack>
            <SliderIndicator />
            <SliderThumb />
          </SliderTrack>
        </SliderControl>
      </Slider>
    </Field>
  );
}

export function SettingSwitch({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <Field className="setting">
      <div>
        <FieldLabel>{label}</FieldLabel>
        {hint && <FieldDescription>{hint}</FieldDescription>}
      </div>
      <Switch checked={checked} onCheckedChange={onChange}>
        <SwitchThumb />
      </Switch>
    </Field>
  );
}

/** Reading time in minutes, or hours and minutes. */
export function formatReadingTime(ms: number, t: T): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 1) return t('readerTools.time.underMinute');
  if (minutes < 60) return t('readerTools.time.minutes', { count: minutes });
  return t('readerTools.time.hours', { hours: Math.floor(minutes / 60), minutes: minutes % 60 });
}

export const colourName = (colour: MarkColour, t: T) => t(`readerTools.colour.${colour}`);

// ------------------------------------------------------------------ the bar over a selection

export function SelectionBar({ top, left, onHighlight, onEasier }: { top: number; left: number; onHighlight: (colour: MarkColour, withNote: boolean) => void; onEasier?: () => void }) {
  const t = useT();
  return (
    <Toolbar className="selection-bar" aria-label={t('readerTools.highlight.bar')} style={{ top, left }} onMouseDown={(event) => event.preventDefault()}>
      {MARK_COLOURS.map((colour) => (
        <ToolbarButton key={colour} aria-label={t('readerTools.highlight.in', { colour: colourName(colour, t) })} title={t('readerTools.highlight.in', { colour: colourName(colour, t) })} onClick={() => onHighlight(colour, false)}>
          <span className={`swatch ${colour}`} aria-hidden="true" />
        </ToolbarButton>
      ))}
      <ToolbarButton onClick={() => onHighlight('yellow', true)}>{t('readerTools.highlight.withNote')}</ToolbarButton>
      {/* W72 (AI-12) */}
      {onEasier && (
        <ToolbarButton aria-label={t('aiWriting.easier.name')} title={t('aiWriting.easier.name')} onClick={onEasier}>
          {t('aiWriting.easier.button')} <span className="ai-tag">{t('ai.label')}</span>
        </ToolbarButton>
      )}
    </Toolbar>
  );
}

// ------------------------------------------------------------------ READ-07: bookmarks, highlights, notes

function NoteField({ mark, onSave, focus }: { mark: ReaderMark; onSave: (note: string) => void; focus: boolean }) {
  const t = useT();
  const [text, setText] = useState(mark.note ?? '');
  const timer = useRef(0);
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (focus) ref.current?.focus();
  }, [focus]);
  useEffect(() => () => clearTimeout(timer.current), []);
  const save = (value: string) => {
    clearTimeout(timer.current);
    if (value !== (mark.note ?? '')) onSave(value);
  };
  return (
    <Field className="mark-note">
      <FieldLabel>{t('readerTools.marks.note')}</FieldLabel>
      <Textarea
        ref={ref}
        value={text}
        rows={2}
        autoResize
        maxLength={MAX_NOTE}
        onValueChange={(value: string) => {
          setText(value);
          clearTimeout(timer.current);
          timer.current = window.setTimeout(() => save(value), 600);
        }}
        onBlur={() => save(text)}
      />
      <FieldDescription>{t('readerTools.marks.noteHint')}</FieldDescription>
    </Field>
  );
}

export function MarksPanel({
  doc,
  marks,
  chapterTitle,
  stats,
  noteFor,
  onGo,
  onRemove,
  onChange,
  onToast,
}: {
  doc: ReaderDoc;
  marks: readonly ReaderMark[];
  chapterTitle: (chapter: number) => string;
  stats: string;
  /** The mark whose note was asked for (focused). */
  noteFor?: string;
  onGo: (mark: ReaderMark) => void;
  onRemove: (mark: ReaderMark) => void;
  onChange: (mark: ReaderMark, change: { colour?: MarkColour; note?: string }) => void;
  onToast: (toast: ReaderToast) => void;
}) {
  const t = useT();
  const sorted = sortMarks(marks);
  return (
    <section className="tool-panel" id="reader-panel-marks" aria-label={t('readerTools.panel.marks')}>
      <p className="muted stats">{stats}</p>
      {!sorted.length && <p className="muted">{t('readerTools.marks.empty')}</p>}
      {sorted.length > 0 && <TakeOut doc={doc} marks={sorted} chapterTitle={chapterTitle} onToast={onToast} />}
      <ul className="marks-list">
        {sorted.map((mark) => (
          <li key={mark.id} className={`mark ${mark.kind}`}>
            <div className="mark-head">
              <span className="muted">
                {mark.kind === 'bookmark' ? t('readerTools.marks.bookmark') : t('readerTools.marks.highlight')}
                {t('common.separator')}
                {t('readerTools.marks.where', { chapter: chapterTitle(mark.chapter) })}
              </span>
              <blockquote lang={doc.lang} className={mark.kind === 'highlight' ? `quote ${mark.colour ?? 'yellow'}` : 'quote'}>
                {mark.text}
              </blockquote>
            </div>
            <div className="row-buttons">
              <Button aria-label={t('readerTools.marks.goName', { text: mark.text.slice(0, 40) })} onClick={() => onGo(mark)}>
                {t('readerTools.marks.go')}
              </Button>
              <Button data-variant="ghost" aria-label={t('readerTools.marks.removeName', { text: mark.text.slice(0, 40) })} onClick={() => onRemove(mark)}>
                {t('readerTools.marks.remove')}
              </Button>
              {mark.kind === 'highlight' && (
                <SegmentedControl value={mark.colour ?? 'yellow'} onValueChange={(v) => v && onChange(mark, { colour: v as MarkColour })} aria-label={t('readerTools.colour')}>
                  <SegmentedControlIndicator />
                  {MARK_COLOURS.map((colour) => (
                    <SegmentedControlItem key={colour} value={colour} aria-label={colourName(colour, t)} title={colourName(colour, t)}>
                      <span className={`swatch ${colour}`} aria-hidden="true" />
                    </SegmentedControlItem>
                  ))}
                </SegmentedControl>
              )}
            </div>
            <NoteField mark={mark} focus={noteFor === mark.id} onSave={(note) => onChange(mark, { note })} />
          </li>
        ))}
      </ul>
    </section>
  );
}

// ------------------------------------------------------------------ READ-08, READ-09: words in the text

function WordRow({ word, lang, mined, onMine }: { word: ListedWord; lang: string; mined: boolean; onMine: () => void }) {
  const t = useT();
  const { info } = word;
  return (
    <li className="word-row">
      <span className="word-text">
        <span className="word-head" lang={lang}>
          {info.headword}
        </span>
        {info.reading && info.reading !== info.headword && (
          <span className="word-reading muted" lang={lang}>
            {' '}
            {info.reading}
          </span>
        )}
        {info.gloss && <span className="word-gloss"> {info.gloss}</span>}
        <span className="muted"> · {t('readerTools.words.count', { count: word.count })}</span>
      </span>
      <Button disabled={mined} focusableWhenDisabled aria-label={mined ? t('readerTools.words.mined') : t('readerTools.words.mineName', { word: info.headword })} onClick={onMine}>
        {mined ? t('readerTools.words.mined') : t('readerTools.words.mine')}
      </Button>
    </li>
  );
}

export function WordsPanel({
  doc,
  analysis,
  share,
  problem,
  states,
  chapter,
  chapterTitle,
  mined,
  onMine,
}: {
  doc: ReaderDoc;
  analysis?: BookAnalysis;
  /** How much of the text has been looked through. */
  share: number;
  problem?: string;
  states: Record<string, KnowledgeState>;
  chapter: number;
  chapterTitle: (chapter: number) => string;
  mined: ReadonlySet<string>;
  onMine: (word: ListedWord) => void;
}) {
  const t = useT();
  const stateOf = (key: string) => states[key];
  const analysed = analysis ? analysis.chapters.map((c, i) => (c ? i : -1)).filter((i) => i >= 0) : [];
  const whole = analysis && analysed.length ? estimate(analysis, stateOf, analysed) : undefined;
  const here = analysis?.chapters[chapter] ? estimate(analysis, stateOf, [chapter]) : undefined;
  const before = analysis?.chapters[chapter] ? worthLearningBefore(analysis, chapter, stateOf) : [];
  const recurring = analysis && analysed.length ? recurringUnknown(analysis, stateOf) : [];
  return (
    <section className="tool-panel" id="reader-panel-words" aria-label={t('readerTools.panel.words')}>
      {problem && (
        <p role="alert" className="error">
          {t('readerTools.words.failed', { error: problem })}
        </p>
      )}
      {!analysis?.done && !problem && (
        <Progress className="analysis-progress" value={Math.round(share * 100)} max={100} getValueLabel={() => formatPercent(share)}>
          <ProgressLabel>{t('readerTools.words.analysing', { percent: formatPercent(share) })}</ProgressLabel>
          <ProgressTrack>
            <ProgressIndicator />
          </ProgressTrack>
          <ProgressValue className="visually-hidden" />
        </Progress>
      )}
      {!analysed.length && !problem && <p className="muted">{t('readerTools.words.waiting')}</p>}
      {whole && whole.total > 0 && (
        <div className="words-summary">
          <p>
            <strong>{t('readerTools.words.known', { percent: formatPercent(whole.ratio) })}</strong> {t(`readerTools.words.level.${difficultyOf(whole.ratio)}`)}
          </p>
          <p className="muted">{t('readerTools.words.running', { running: whole.running, distinct: whole.distinct })}</p>
        </div>
      )}
      {here && here.total > 0 && doc.chapters.length > 1 && <p>{t('readerTools.words.chapter', { percent: formatPercent(here.ratio) })}</p>}
      {analysis?.chapters[chapter] && (
        <>
          <h2>{t('readerTools.words.before')}</h2>
          {before.length ? (
            <ul className="word-list">
              {before.map((word) => (
                <WordRow key={word.key} word={word} lang={doc.lang} mined={mined.has(word.key)} onMine={() => onMine(word)} />
              ))}
            </ul>
          ) : (
            <p className="muted">{t('readerTools.words.beforeEmpty')}</p>
          )}
        </>
      )}
      {analysed.length > 0 && (
        <>
          <h2>{t('readerTools.words.recurring')}</h2>
          {recurring.length ? (
            <ul className="word-list">
              {recurring.map((word) => (
                <WordRow key={word.key} word={word} lang={doc.lang} mined={mined.has(word.key)} onMine={() => onMine(word)} />
              ))}
            </ul>
          ) : (
            <p className="muted">{t('readerTools.words.recurringEmpty')}</p>
          )}
        </>
      )}
      {analysis && analysed.length > 1 && (
        <Collapsible className="chapter-estimates">
          <CollapsibleTrigger>{t('readerTools.words.chapters')}</CollapsibleTrigger>
          <CollapsiblePanel>
            <ul className="chapter-list">
              {analysed.map((i) => {
                const e = estimate(analysis, stateOf, [i]);
                return e.total > 0 ? (
                  <li key={i} className={i === chapter ? 'current' : undefined}>
                    {t('readerTools.words.chapterRow', { chapter: chapterTitle(i), percent: formatPercent(e.ratio) })}
                  </li>
                ) : null;
              })}
            </ul>
          </CollapsiblePanel>
        </Collapsible>
      )}
    </section>
  );
}

// ------------------------------------------------------------------ READ-11: reading aloud

export function AloudBar({
  lang,
  status,
  voice,
  speed,
  onPause,
  onResume,
  onSkip,
  onStop,
  onSpeed,
}: {
  lang: string;
  status: AloudStatus;
  voice?: { name: string; builtIn: boolean; estimated: boolean };
  speed: number;
  onPause: () => void;
  onResume: () => void;
  onSkip: (direction: 1 | -1) => void;
  onStop: () => void;
  onSpeed: (speed: number) => void;
}) {
  const t = useT();
  void lang;
  return (
    <div className="aloud-bar">
      <Toolbar aria-label={t('readerTools.aloud.start')}>
        {status === 'paused' ? <ToolbarButton onClick={onResume}>{t('readerTools.aloud.resume')}</ToolbarButton> : <ToolbarButton onClick={onPause}>{t('readerTools.aloud.pause')}</ToolbarButton>}
        <ToolbarButton aria-label={t('readerTools.aloud.previous')} title={t('readerTools.aloud.previous')} onClick={() => onSkip(-1)}>
          ⏮
        </ToolbarButton>
        <ToolbarButton aria-label={t('readerTools.aloud.next')} title={t('readerTools.aloud.next')} onClick={() => onSkip(1)}>
          ⏭
        </ToolbarButton>
        <ToolbarButton aria-label={t('readerTools.aloud.stop')} title={t('readerTools.aloud.stop')} onClick={onStop}>
          ⏹
        </ToolbarButton>
      </Toolbar>
      <Range label={t('readerTools.aloud.speed')} value={speed} min={SPEED_LIMITS.min} max={SPEED_LIMITS.max} step={SPEED_LIMITS.step} format={{ style: 'decimal', maximumFractionDigits: 1, minimumFractionDigits: 1 }} onChange={onSpeed} />
      <span className="muted" role="status">
        {status === 'loading' ? t('readerTools.aloud.loading') : voice ? `${t('readerTools.aloud.voice', { name: voice.name })}${voice.estimated ? ` (${t('readerTools.aloud.estimated')})` : ''}` : ''}
      </span>
    </div>
  );
}

/** The message for a read-aloud error. */
export function aloudProblem(message: string, lang: string, t: T): string {
  return /no voice/i.test(message) ? t('readerTools.aloud.noVoice', { language: languageName(lang) }) : t('readerTools.aloud.failed', { error: message });
}
