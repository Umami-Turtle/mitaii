/**
 * SRS-34 (W73): the question of a writing card: what the character means, how it is read and a line with a
 * gap, and the paper to write it on, stroke by stroke, without its outline. After the last stroke the
 * answer shows with a suggested rating (lib/review/writing.ts). Whoever writes on real paper presses
 * "Show answer" and rates themselves.
 */
import { useEffect, useState } from 'react';
import type { Card, Scene } from '../../lib/cards.ts';
import { useT } from '../../lib/i18n/react.tsx';
import type { CharacterInfo } from '../../lib/lang-details/characters.ts';
import type { WritingResult } from '../../lib/lang-details/writing.ts';
import { callModule } from '../../lib/modules/types.ts';
import { WritingPractice } from '../character/WritingPractice.tsx';
import { Sentence } from './CardAnswer.tsx';

export function WritingQuestion({ card, scene, revealed, onDone }: { card: Card; scene: Scene; revealed: boolean; onDone: (result: WritingResult) => void }) {
  const t = useT();
  const [strokes, setStrokes] = useState<CharacterInfo['strokes'] | null>();
  useEffect(() => {
    let live = true;
    callModule<CharacterInfo>({ type: 'depth:character', lang: card.lang, char: card.headword }).then(
      (info) => live && setStrokes(info.strokes ?? null),
      () => live && setStrokes(null),
    );
    return () => {
      live = false;
    };
  }, [card.lang, card.headword]);
  return (
    <>
      <p className="prompt muted">
        <span className="stage" data-stage="writing">
          {t('writingCard.kind')}
        </span>
        {t('writingCard.prompt')}
      </p>
      <p className="hint">
        {card.reading && <span lang={card.lang}>{card.reading}</span>}
        {card.reading && card.gloss && t('common.separator')}
        {card.gloss}
      </p>
      {/* A character alone on its card would be a line of nothing but the gap. */}
      {scene.sentence !== card.headword && <Sentence scene={scene} lang={card.lang} blank={revealed ? false : 'one'} />}
      {strokes && <WritingPractice char={card.headword} lang={card.lang} data={strokes} onDone={(r) => !revealed && onDone(r)} fromMemory />}
      {strokes === null && !revealed && <p className="muted">{t('writingCard.noStrokes')}</p>}
    </>
  );
}

/** How the go went, above the answer. */
export function WritingFeedback({ result, proposed }: { result: WritingResult; proposed: string }) {
  const t = useT();
  const said = result.shown ? t('cjk.write.doneShown', { count: result.shown }) : result.misses ? t('cjk.write.doneMisses', { count: result.misses }) : t('cjk.write.donePerfect');
  return (
    <div className="typed-feedback" role="status">
      <p className="typed-verdict">
        <strong>{said}</strong>
      </p>
      <p className="muted typed-proposal">{t('scheduling.typed.proposed', { answer: proposed })}</p>
    </div>
  );
}
