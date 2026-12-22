/**
 * The answer side of a card, in the layout the learner chose (SRS-26, W73). Used by the review itself and,
 * at rest, by the preview in the layout dialog (Layouts.tsx).
 */
import { Button } from '@ui-sdk/react/button';
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from '@ui-sdk/react/collapsible';
import type { ReactNode } from 'react';
import type { AudioClip } from '../../lib/capture/clip.ts';
import { blankedRuns, markedRuns, type Card, type CardView, type Scene } from '../../lib/cards.ts';
import { useT } from '../../lib/i18n/react.tsx';
import { articleOrGender } from '../../lib/lang-details/grammar.ts'; // W62
import { CardDepth } from '../../lib/lang-details/CardDepth.tsx'; // W57 (LANG-24, LANG-34)
import { SceneClip, SceneMore, shownSentence } from '../../lib/mining/SceneMore.tsx'; // W51
import { readScene, type ReviewKind } from '../../lib/review/kinds.ts';
import type { CardLayout } from '../../lib/review/layouts.ts';
import { ClipAdjust } from './ClipAdjust.tsx';
import { ContextParagraph, OpenScene, openerFor } from './Kinds.tsx';
import { SceneCreditLine } from './Practice.tsx';
import { SensePicker } from './SensePicker.tsx';

export function clock(ms: number): string {
  const s = Math.floor(ms / 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return s >= 3600 ? `${Math.floor(s / 3600)}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}` : `${Math.floor(s / 60)}:${pad(s % 60)}`;
}

export function Sentence({ scene, lang, blank }: { scene: Scene; lang: string; blank?: boolean | 'one' }) {
  const t = useT();
  const shown = shownSentence(scene); // W51 (MINE-20): the clause around the word; the whole line is behind a tap
  return (
    <p className="sentence" lang={lang}>
      {blank
        ? blankedRuns(shown.text, shown.marks).map((run, i) => (run.blank ? <span key={i} className="blank" aria-label={t('review.gap')}>{blank === 'one' ? '＿' : run.text}</span> : <span key={i}>{run.text}</span>))
        : markedRuns(shown.text, shown.marks).map((run, i) => (run.marked ? <mark key={i}>{run.text}</mark> : <span key={i}>{run.text}</span>))}
    </p>
  );
}

export function Headword({ card, withReading }: { card: Card; withReading: boolean }) {
  return (
    <p className="headline" lang={card.lang}>
      {card.entry?.gender && <span className={`article ${card.entry.gender}`}>{articleOrGender(card.lang, card.entry.gender, card.headword)}</span>}
      <strong>{card.headword}</strong>
      {withReading && card.reading && card.reading !== card.headword && <span className="reading">{card.reading}</span>}
      {card.pos && <span className="pos muted">{card.pos}</span>}
    </p>
  );
}

export function Answer({ view, scene, stage, onPickSense, clip, onPlay, onAdjustClip, canPlay, voice, typed, layout = 'meaning' }: { layout?: CardLayout; view: CardView; scene: Scene; stage: ReviewKind; onPickSense: (sense: number) => void; clip?: AudioClip; onPlay: () => void; onAdjustClip?: (startMs: number, endMs: number) => Promise<AudioClip | undefined>; canPlay?: boolean; voice?: string; typed?: ReactNode }) {
  const t = useT();
  const { card, frames } = view;
  const frame = frames[scene.id];
  const hasPicker = (card.entry?.senses.length ?? 0) > 1;
  const opener = openerFor(scene);
  // W51 (MINE-09): the short clip, else the still.
  const picture = scene.hasClip ? <SceneClip scene={scene} fallback={frame} /> : frame ? <img src={frame} alt="" /> : null;
  /** Where the picture stands: apart from the text in `picture` and `beside`, beside the scene's title otherwise. */
  const apart = picture && (layout === 'picture' || layout === 'beside');
  const line = (stage === 'recall' || stage === 'produce' || stage === 'listen' || stage === 'audioCloze' || stage === 'production') && <Sentence scene={scene} lang={card.lang} />;
  const meaning = (
    <>
      {(card.kind === 'pattern' || card.kind === 'writing') && (
        <div className="meaning">
          {card.kind === 'writing' && <Headword card={card} withReading />}
          <p className="gloss">{card.gloss ?? (card.kind === 'pattern' ? t('scheduling.pattern.noMeaning') : t('review.noGloss'))}</p>
        </div>
      )}
      {card.kind === 'word' && (
        <div className="meaning">
          <Headword card={card} withReading />
          <CardDepth card={card} />
          {stage === 'reading' && card.reading && <p className="reading-answer" lang={card.lang}>{card.reading}</p>}
          <p className="gloss">{card.gloss ?? t('review.noGloss')}</p>
          {hasPicker && <SensePicker card={card} label={t('review.senseHere')} onPick={onPickSense} />}
        </div>
      )}
      {scene.translation ? <p className="translation">{scene.translation}</p> : card.kind === 'sentence' && <p className="translation muted">{t('review.noTranslation')}</p>}
    </>
  );
  const around = (
    <>
      <ContextParagraph scene={scene} lang={card.lang} />
      <SceneMore scene={scene} lang={card.lang} /> {/* W51 (MINE-08, MINE-20) */}
    </>
  );
  const notes = (
    <>
      {card.notes && <p className="notes">{card.notes}</p>}
      {card.mnemonic && (
        <p className="notes mnemonic">
          <strong>{t('cards.mnemonic')}</strong>
          {t('common.separator')}
          {card.mnemonic}
        </p>
      )}
    </>
  );
  const source = (
    <div className="scene">
      {!apart && picture}
      <div className="scene-text">
        <span className="scene-title">{scene.source.title}</span>
        <span className="muted">
          {!readScene(scene) && clock(scene.source.startMs)}
          {card.scenes.length > 1 && `${readScene(scene) ? '' : t('common.separator')}${t('review.sceneOf', { n: card.scenes.indexOf(scene) + 1, total: card.scenes.length })}`}
        </span>
        <div className="scene-actions">
          {(clip || canPlay) && (
            <Button onClick={onPlay}>
              <span>{t('review.playLine')}</span>
              <kbd aria-hidden="true">A</kbd>
            </Button>
          )}
          {/* Cards imported from Anki have no address to go back to. */}
          {opener && <OpenScene opener={opener} />}
        </div>
        {scene.credit && <SceneCreditLine credit={scene.credit} />} {/* W64 (SRS-32) */}
        {voice && <span className="muted voice-credit">{t('scheduling.voice', { voice })}</span>}
        {clip && onAdjustClip && (
          <Collapsible className="clip-adjust-more">
            <CollapsibleTrigger data-variant="ghost">{t('clipAdjust.group')}</CollapsibleTrigger>
            <CollapsiblePanel>
              <ClipAdjust clip={clip} onAdjust={onAdjustClip} />
            </CollapsiblePanel>
          </Collapsible>
        )}
      </div>
    </div>
  );
  return (
    <section className="answer" data-layout={layout} data-picture={apart ? '' : undefined} aria-label={t('review.answerRegion')} aria-live="polite">
      {typed}
      {apart && <div className="answer-picture">{picture}</div>}
      <div className="answer-text">
        {line}
        {meaning}
        {layout === 'short' ? (
          <>
            {notes}
            <Collapsible className="answer-more">
              <CollapsibleTrigger data-variant="ghost">{t('layout.more')}</CollapsibleTrigger>
              <CollapsiblePanel>
                {around}
                {source}
              </CollapsiblePanel>
            </Collapsible>
          </>
        ) : (
          <>
            {around}
            {notes}
            {source}
          </>
        )}
      </div>
    </section>
  );
}
