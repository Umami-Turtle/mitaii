import { Button } from '@ui-sdk/react/button';
import { Field, FieldDescription, FieldLabel } from '@ui-sdk/react/field';
import { Textarea } from '@ui-sdk/react/textarea';
import { useState } from 'react';
import type { Card } from '../../lib/cards.ts';
import { formatDate } from '../../lib/i18n/format.ts';
import { useT } from '../../lib/i18n/react.tsx';
import type { LeechAction } from '../../lib/review/leech.ts';
import { callReviews } from '../../lib/review/messages.ts';

/**
 * What to do about a card the learner keeps forgetting (SRS-13): another scene, a memory aid,
 * parking it for a month, or carrying on. Shown on the review page right after the answer that
 * made it a leech, and in the inbox.
 */
export function LeechActions({ card, onChanged, heading = false }: { card: Card; onChanged: (card: Card) => void; heading?: boolean }) {
  const t = useT();
  const [writing, setWriting] = useState(false);
  const [text, setText] = useState(card.mnemonic ?? '');
  const [done, setDone] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const name = card.kind === 'word' || card.kind === 'writing' ? card.headword : (card.scenes[0]?.sentence ?? card.headword);
  const manyScenes = card.scenes.length > 1;

  const act = async (action: LeechAction, mnemonic?: string) => {
    setBusy(true);
    try {
      const { card: next } = await callReviews({ type: 'reviews:leech', id: card.id, action, ...(mnemonic !== undefined && { mnemonic }) });
      setError('');
      setWriting(false);
      setDone(
        action === 'park'
          ? t('cards.leech.done.park', { date: formatDate(next.parkedUntil ?? Date.now(), { dateStyle: 'medium' }) })
          : action === 'scene'
            ? t(next.wantsScene ? 'cards.leech.done.sceneNext' : 'cards.leech.done.scene')
            : t(`cards.leech.done.${action}`),
      );
      onChanged(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="leech" aria-label={t('cards.leech.region')}>
      {heading && (
        <>
          <h2>{t('cards.leech.title')}</h2>
          <p className="muted">
            <strong lang={card.lang}>{name}</strong>
            {t('common.separator')}
            {t('cards.leech.body', { count: card.memory?.lapses ?? card.leech?.lapses ?? 0 })}
          </p>
        </>
      )}
      {done ? (
        <p role="status">{done}</p>
      ) : (
        <>
          <div className="actions">
            <Button disabled={busy} onClick={() => void act('scene')}>
              {t(manyScenes ? 'cards.leech.scene' : 'cards.leech.sceneNext')}
            </Button>
            <Button disabled={busy} aria-expanded={writing} onClick={() => setWriting((w) => !w)}>
              {t('cards.leech.mnemonic')}
            </Button>
            <Button disabled={busy} onClick={() => void act('park')}>
              {t('cards.leech.park')}
            </Button>
            <Button disabled={busy} data-variant="ghost" onClick={() => void act('keep')}>
              {t('cards.leech.keep')}
            </Button>
          </div>
          {writing && (
            <form
              className="leech-form"
              onSubmit={(event) => {
                event.preventDefault();
                void act('mnemonic', text);
              }}
            >
              <Field>
                <FieldLabel>{t('cards.leech.mnemonicLabel', { word: name })}</FieldLabel>
                <Textarea value={text} onValueChange={(value: string) => setText(value)} rows={2} autoResize autoFocus />
                <FieldDescription>{t('cards.leech.mnemonicHint')}</FieldDescription>
              </Field>
              <Button type="submit" data-variant="solid" disabled={busy || !text.trim()}>
                {t('cards.leech.save')}
              </Button>
            </form>
          )}
        </>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
