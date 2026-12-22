/**
 * W50: the review page's newer questions and what goes with them: asking by ear (SRS-05, 06), from
 * the translation (SRS-07), a grammar pattern (SRS-27), typed answers (SRS-18), a reader card's
 * paragraph and the way back to where a scene came from (READ-22).
 */
import { Button } from '@ui-sdk/react/button';
import { Field, FieldDescription, FieldLabel } from '@ui-sdk/react/field';
import { Input } from '@ui-sdk/react/input';
import { useEffect, useRef, type FormEvent } from 'react';
import { browser } from 'wxt/browser';
import { blankedRuns, markedRuns, type Card, type Scene } from '../../lib/cards.ts';
import { useT } from '../../lib/i18n/react.tsx';
import type { ReviewKind } from '../../lib/review/kinds.ts';
import { sceneOpener, type SceneOpener } from '../../lib/review/opener.ts';
import type { TypedResult } from '../../lib/review/typed.ts';

/** Kinds this file shows the question of; the others are in Review.tsx. */
export const OWN_KINDS = new Set<ReviewKind>(['listen', 'audioCloze', 'production', 'pattern', 'dictation']);

function Runs({ scene, lang, blank }: { scene: Scene; lang: string; blank?: boolean }) {
  const t = useT();
  return (
    <p className="sentence" lang={lang}>
      {blank
        ? blankedRuns(scene.sentence, scene.marks).map((run, i) => (run.blank ? <span key={i} className="blank" aria-label={t('review.gap')}>{run.text}</span> : <span key={i}>{run.text}</span>))
        : markedRuns(scene.sentence, scene.marks).map((run, i) => (run.marked ? <mark key={i}>{run.text}</mark> : <span key={i}>{run.text}</span>))}
    </p>
  );
}

/** The question of a listening, gap-by-ear, production or pattern card. */
export function KindQuestion({ card, scene, kind, frame, onPlay, canPlay }: { card: Card; scene: Scene; kind: ReviewKind; frame?: string; onPlay: () => void; canPlay: boolean }) {
  const t = useT();
  const prompt =
    kind === 'listen' ? (card.kind === 'word' ? t('scheduling.prompt.listenWord') : t('scheduling.prompt.listenSentence')) : kind === 'audioCloze' ? t('scheduling.prompt.audioCloze') : kind === 'production' ? t('scheduling.prompt.production') : kind === 'dictation' ? t('practice.dictation.prompt') : t('scheduling.prompt.pattern');
  return (
    <>
      <p className="prompt muted">
        <span className="stage" data-stage={kind}>
          {kind === 'dictation' ? t('practice.dictation.stage') : t(`scheduling.stage.${kind as 'listen'}`)}
        </span>
        {prompt}
      </p>
      {kind === 'pattern' && (
        <>
          <p className="prompt-word pattern-name" lang={card.lang}>
            {card.headword}
          </p>
          <Runs scene={scene} lang={card.lang} />
        </>
      )}
      {kind === 'audioCloze' && <Runs scene={scene} lang={card.lang} blank />}
      {kind === 'production' && <p className="hint">{scene.translation}</p>}
      {(kind === 'listen' || kind === 'production') && frame && <img className="question-frame" src={frame} alt="" />}
      {(kind === 'listen' || kind === 'audioCloze' || kind === 'dictation') && canPlay && (
        <div className="actions">
          <Button onClick={onPlay}>
            <span>{t('scheduling.playAgain')}</span>
            <kbd aria-hidden="true">A</kbd>
          </Button>
        </div>
      )}
    </>
  );
}

/** The field the answer is typed into; Enter checks it and shows the answer. */
export function TypedInput({ lang, reading, value, onChange, onSubmit }: { lang: string; reading: boolean; value: string; onChange: (value: string) => void; onSubmit: () => void }) {
  const t = useT();
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    form.current?.querySelector('input')?.focus({ preventScroll: true });
  }, []);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    onSubmit();
  };
  const hint = lang === 'ja' ? t('scheduling.typed.hint.ja') : lang.startsWith('zh') ? t('scheduling.typed.hint.zh') : undefined;
  return (
    <form className="typed-form" onSubmit={submit} ref={form}>
      <Field name="typed">
        <FieldLabel>{reading ? t('scheduling.typed.label.reading') : t('scheduling.typed.label.word')}</FieldLabel>
        <Input className="typed-input" lang={lang} value={value} onValueChange={(v) => onChange(String(v))} autoComplete="off" autoCapitalize="off" spellCheck={false} />
        {hint && <FieldDescription>{hint}</FieldDescription>}
      </Field>
      <Button type="submit" data-variant="solid" className="reveal">
        <span>{t('scheduling.typed.check')}</span>
        <kbd aria-hidden="true">{t('scheduling.enterKey')}</kbd>
      </Button>
    </form>
  );
}

/** What was typed against the answer, and the answer it suggests. */
export function TypedFeedback({ result, typed, lang, proposed }: { result: TypedResult; typed: string; lang: string; proposed: string }) {
  const t = useT();
  const verdict = typed.trim() ? t(`scheduling.typed.${result.verdict}`) : t('scheduling.typed.empty');
  return (
    <div className="typed-feedback" data-verdict={result.verdict} role="status">
      <p className="typed-verdict">
        <strong>{verdict}</strong>
        {result.note && ` ${t(`scheduling.typed.note.${result.note}`)}`}
      </p>
      {typed.trim() && (
        <p className="typed-diff" lang={lang}>
          <span className="visually-hidden">{t('scheduling.typed.youTyped')} </span>
          {result.diff.map((part, i) =>
            part.op === 'same' ? (
              <span key={i}>{part.text}</span>
            ) : part.op === 'missing' ? (
              <ins key={i} aria-label={t('scheduling.typed.missing', { text: part.text })}>
                {part.text}
              </ins>
            ) : (
              <del key={i} aria-label={t('scheduling.typed.extra', { text: part.text })}>
                {part.text}
              </del>
            ),
          )}
        </p>
      )}
      <p className="muted typed-proposal">{t('scheduling.typed.proposed', { answer: proposed })}</p>
    </div>
  );
}

/** READ-22: the paragraph a reader card's sentence was read in, with the sentence marked. */
export function ContextParagraph({ scene, lang }: { scene: Scene; lang: string }) {
  const t = useT();
  if (!scene.context || scene.context.trim() === scene.sentence.trim()) return null;
  const at = scene.context.indexOf(scene.sentence);
  return (
    <figure className="context">
      <figcaption className="muted">{t('scheduling.context')}</figcaption>
      <p lang={lang}>
        {at < 0 ? (
          scene.context
        ) : (
          <>
            {scene.context.slice(0, at)}
            <mark>{scene.sentence}</mark>
            {scene.context.slice(at + scene.sentence.length)}
          </>
        )}
      </p>
    </figure>
  );
}

/** Where the scene came from, on this install's addresses. */
export function openerFor(scene: Scene): SceneOpener | undefined {
  return sceneOpener(scene, (path) => (browser.runtime.getURL as (path: string) => string)(path));
}

/** The button back to the scene's source: the video's moment, the book's paragraph, the manga's page. */
export function OpenScene({ opener }: { opener: SceneOpener }) {
  const t = useT();
  const label = opener.kind === 'video' ? t('review.replayMoment') : t(`scheduling.open.${opener.kind}`);
  return (
    <Button render={<a href={opener.url} target="_blank" rel="noreferrer" />}>
      <span>{label}</span>
      <kbd aria-hidden="true">R</kbd>
    </Button>
  );
}
