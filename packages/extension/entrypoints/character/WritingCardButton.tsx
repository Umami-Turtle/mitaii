/**
 * SRS-34 (W73): beside the writing practice, a card for writing this character from memory in the reviews.
 * Adding is undone with the button that takes its place, as long as the page is open.
 */
import { Button } from '@ui-sdk/react/button';
import { useEffect, useState } from 'react';
import { useT } from '../../lib/i18n/react.tsx';
import { callReviews } from '../../lib/review/messages.ts';

export function WritingCardButton({ lang, char }: { lang: string; char: string }) {
  const t = useT();
  const [state, setState] = useState<{ id?: string; created?: boolean }>();
  const [problem, setProblem] = useState('');
  const run = (action: Promise<{ id?: string; created?: boolean }>) => action.then((s) => (setState(s), setProblem('')), (e: unknown) => setProblem(e instanceof Error ? e.message : String(e)));
  useEffect(() => {
    setState(undefined);
    let live = true;
    callReviews({ type: 'reviews:writing', lang, char }).then((s) => live && setState(s), () => {});
    return () => {
      live = false;
    };
  }, [lang, char]);
  if (!state) return null;
  return (
    <div className="writing-card">
      <p role="status" className={state.id ? undefined : 'visually-hidden'}>
        {state.id ? t('writingCard.added') : ''}
      </p>
      {!state.id && (
        <Button data-variant="outline" onClick={() => void run(callReviews({ type: 'reviews:writing', lang, char, make: true }))}>
          {t('writingCard.add')}
        </Button>
      )}
      {state.id && state.created && (
        <Button data-variant="ghost" onClick={() => void run(callReviews({ type: 'reviews:bulk', ids: [state.id!], action: 'delete' }).then(() => ({})))}>
          {t('writingCard.undo')}
        </Button>
      )}
      {problem && <p role="alert">{t('writingCard.failed', { error: problem })}</p>}
    </div>
  );
}
