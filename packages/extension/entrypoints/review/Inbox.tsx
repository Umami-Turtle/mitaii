import { Button } from '@ui-sdk/react/button';
import { useCallback, useEffect, useState } from 'react';
import { bareScene, markedRuns, type Card } from '../../lib/cards.ts';
import { callReviews, type CardChanges } from '../../lib/review/messages.ts';
import { send } from '../../lib/protocol.ts';
import { EditDialog } from './EditDialog.tsx';
import { SensePicker } from './SensePicker.tsx';
import { useT } from '../../lib/i18n/react.tsx';
import { flagText } from './text.ts';
import { LeechActions } from './LeechActions.tsx';

/**
 * Cards that may need a look (MINE-10). Every card here is already being learned; the inbox only
 * offers to fix what looks wrong, or to say it is fine.
 */
export function Inbox({ lang, onCount }: { lang: string; onCount: (count: number) => void }) {
  const t = useT();
  const [cards, setCards] = useState<Card[]>();
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<Card>();

  const load = useCallback(async () => {
    try {
      const list = await callReviews({ type: 'reviews:inbox', lang });
      setCards(list);
      onCount(list.length);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [lang, onCount]);

  useEffect(() => {
    void load();
  }, [load]);

  /** Put the changed card in its place, or take it out once nothing is flagged. */
  const replace = (card: Card) => {
    setCards((list) => {
      const next = (list ?? []).flatMap((c) => (c.id !== card.id ? [c] : card.flags?.length && card.status !== 'suspended' ? [card] : []));
      onCount(next.length);
      return next;
    });
  };

  const run = async (action: () => Promise<{ card: Card }>) => {
    try {
      replace((await action()).card);
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  if (!cards) return <p className="muted">{error || t('common.loading')}</p>;

  return (
    <section className="inbox" aria-label={t('review.tab.inbox')}>
      <p className="section-intro muted">{t('review.inbox.intro')}</p>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {cards.length === 0 ? (
        <div className="state">
          <h2>{t('review.inbox.emptyTitle')}</h2>
          <p className="muted">{t('review.inbox.emptyBody')}</p>
        </div>
      ) : (
        <ul className="inbox-list">
          {cards.map((card) => {
            const scene = card.scenes[0] ?? bareScene(card);
            const name = card.kind === 'word' || card.kind === 'writing' ? card.headword : scene.sentence;
            return (
              <li key={card.id} className="inbox-item">
                <article aria-label={name}>
                  <header className="inbox-head">
                    <strong lang={card.lang}>{name}</strong>
                    {card.kind === 'word' && card.gloss && <span className="muted">{card.gloss}</span>}
                  </header>
                  {card.kind === 'word' && (
                    <p className="inbox-sentence" lang={card.lang}>
                      {markedRuns(scene.sentence, scene.marks).map((run, i) => (run.marked ? <mark key={i}>{run.text}</mark> : <span key={i}>{run.text}</span>))}
                    </p>
                  )}
                  {scene.translation && <p className="muted inbox-translation">{scene.translation}</p>}
                  <ul className="flags">
                    {card.flags!.map((flag) => (
                      <li key={flag} data-flag={flag}>
                        <strong>{flagText(flag, card).title}.</strong> <span className="muted">{flagText(flag, card).detail}</span>
                      </li>
                    ))}
                  </ul>
                  {card.flags!.includes('leech') && <LeechActions card={card} onChanged={replace} />}
                  {card.flags!.includes('sense') && <SensePicker card={card} label={t('review.inbox.senseOf', { word: card.headword })} onPick={(sense) => void run(() => callReviews({ type: 'reviews:setSense', id: card.id, sense }))} />}
                  <div className="actions">
                    <Button aria-label={t('review.inbox.editName', { name })} onClick={() => setEditing(card)}>
                      {t('common.edit')}
                    </Button>
                    {card.flags!.includes('duplicate') && (
                      <Button aria-label={t('review.inbox.suspendName', { name })} onClick={() => void run(() => send({ type: 'suspendCard', id: card.id, suspended: true }))}>
                        {t('review.inbox.suspend')}
                      </Button>
                    )}
                    <Button aria-label={t('review.inbox.fineName', { name })} onClick={() => void run(() => callReviews({ type: 'reviews:dismiss', id: card.id, flags: card.flags! }))}>
                      {t('review.inbox.fine')}
                    </Button>
                  </div>
                </article>
              </li>
            );
          })}
        </ul>
      )}
      {editing && (
        <EditDialog
          card={editing}
          scene={editing.scenes[0] ?? bareScene(editing)}
          open
          onOpenChange={(open) => !open && setEditing(undefined)}
          onSave={async (changes: CardChanges) => replace((await callReviews({ type: 'reviews:edit', id: editing.id, changes })).card)}
        />
      )}
    </section>
  );
}
