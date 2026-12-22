import { Button } from '@ui-sdk/react/button';
import { useEffect, useState } from 'react';
import type { CardView } from '../../lib/cards.ts';
import { formatInterval, formatUntil } from '../../lib/i18n/format.ts';
import { useT } from '../../lib/i18n/react.tsx';
import { cardState } from '../../lib/review/browse.ts';
import { sceneToShow } from '../../lib/review/leech.ts';
import { callReviews, type CardChanges } from '../../lib/review/messages.ts';
import { send } from '../../lib/protocol.ts';
import { EditDialog } from '../review/EditDialog.tsx';
import { flagText } from '../review/text.ts';

/** The card the list points at: its word, scenes with their pictures, schedule and tags. */
export function CardDetail({ id, onChanged, onUntag }: { id?: string; onChanged: () => Promise<void>; onUntag: (id: string, tag: string) => void }) {
  const t = useT();
  const [view, setView] = useState<CardView>();
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    if (!id) return;
    let live = true;
    send({ type: 'cardView', id }).then(
      (v) => live && setView(v),
      (e) => live && setError(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      live = false;
    };
  }, [id]);

  if (!id) return <aside className="card-detail muted" aria-label={t('cards.detail')}>{t('cards.detail.none')}</aside>;
  if (!view) return <aside className="card-detail muted" aria-label={t('cards.detail')}>{error || t('common.loading')}</aside>;

  const { card, frames } = view;
  const now = Date.now();
  const state = cardState(card, now);
  const scene = sceneToShow(card);
  const save = async (changes: CardChanges) => {
    const { card: next } = await callReviews({ type: 'reviews:edit', id: card.id, changes });
    setView({ ...view, card: next });
    await onChanged();
  };

  return (
    <aside className="card-detail" aria-label={t('cards.detail')}>
      <h2 lang={card.lang}>
        {card.kind === 'word' || card.kind === 'writing' ? card.headword : card.scenes[0]?.sentence}
        {card.reading && card.reading !== card.headword && <span className="reading"> {card.reading}</span>}
      </h2>
      {card.gloss && <p className="gloss">{card.gloss}</p>}
      <p className="muted">
        <span className="state-badge" data-state={state}>
          {t(`cards.state.${state}`)}
        </span>
        {card.memory && card.status === 'review' && `${t('common.separator')}${t('cards.detail.due', { when: formatUntil(Math.max(card.due, now), now) })}`}
      </p>
      {card.memory && (
        <p className="muted">
          {t('cards.detail.stats', { reps: card.memory.reps, lapses: card.memory.lapses })}
          {t('common.separator')}
          {t('cards.detail.remembered', { interval: formatInterval(card.memory.stability) })}
        </p>
      )}
      {card.flags?.length ? (
        <ul className="flags">
          {card.flags.map((flag) => (
            <li key={flag} data-flag={flag}>
              <strong>{flagText(flag, card).title}.</strong> <span className="muted">{flagText(flag, card).detail}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {card.mnemonic && (
        <p className="notes mnemonic">
          <strong>{t('cards.mnemonic')}</strong>
          {t('common.separator')}
          {card.mnemonic}
        </p>
      )}
      {card.notes && <p className="notes">{card.notes}</p>}
      <h3>{t('cards.detail.scenes', { count: card.scenes.length })}</h3>
      <ul className="detail-scenes">
        {card.scenes.map((s) => (
          <li key={s.id} data-next={s.id === scene.id || undefined}>
            {frames[s.id] && <img src={frames[s.id]} alt="" loading="lazy" />}
            <span lang={card.lang}>{s.sentence}</span>
            {s.translation && <span className="muted">{s.translation}</span>}
            <span className="muted">{s.source.title}</span>
          </li>
        ))}
      </ul>
      <h3>{t('cards.detail.tags')}</h3>
      {card.tags?.length ? (
        <ul className="detail-tags">
          {card.tags.map((tag) => (
            <li key={tag}>
              <Button data-variant="ghost" aria-label={t('cards.detail.removeTag', { tag })} onClick={() => onUntag(card.id, tag)}>
                #{tag} ×
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">{t('cards.detail.noTags')}</p>
      )}
      <div className="actions">
        <Button onClick={() => setEditing(true)}>{t('common.edit')}</Button>
      </div>
      <EditDialog card={card} scene={scene} open={editing} onOpenChange={setEditing} onSave={save} />
    </aside>
  );
}
