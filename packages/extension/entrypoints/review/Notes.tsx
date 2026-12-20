/**
 * W50: notes on the review page. After the monthly fit of the learner's memory curve (SRS-02): what
 * changed, in reviews a day, with one click back to the default curve. Cards ready to retire
 * (SRS-22): how many, and the way to the list where the learner confirms or ignores them.
 */
import { Button } from '@ui-sdk/react/button';
import { useState } from 'react';
import { useT } from '../../lib/i18n/react.tsx';
import { callReviews } from '../../lib/review/messages.ts';
import type { LanguageParameters } from '../../lib/review/parameters.ts';
import { t as translate } from '../../lib/i18n/index.ts';

/** The plain sentence about a fit's effect on the daily reviews. */
export function fitSentence(entry: LanguageParameters): string {
  const w = entry.workload;
  if (!w) return translate('scheduling.fit.noteSame');
  const change = Math.round(w.before - w.after);
  if (change >= 1) return translate('scheduling.fit.noteFewer', { count: change });
  if (change <= -1) return translate('scheduling.fit.noteMore', { count: -change });
  return translate('scheduling.fit.noteSame');
}

export function FitNote({ lang, entry, onClose }: { lang: string; entry: LanguageParameters; onClose: () => void }) {
  const t = useT();
  const [back, setBack] = useState(false);
  const close = () => {
    void callReviews({ type: 'reviews:fitSeen', lang }).catch(() => null);
    onClose();
  };
  const toDefault = async () => {
    await callReviews({ type: 'reviews:fitUse', lang, active: false });
    setBack(true);
  };
  return (
    <div className="note fit-note" role="status">
      <p>{back ? t('scheduling.fit.backDone') : fitSentence(entry)}</p>
      <div className="actions">
        {!back && <Button onClick={() => void toDefault()}>{t('scheduling.fit.back')}</Button>}
        <Button data-variant="ghost" render={<a href="cards.html#memory" />}>
          {t('scheduling.fit.details')}
        </Button>
        <Button data-variant="ghost" onClick={close}>
          {t('common.close')}
        </Button>
      </div>
    </div>
  );
}

export function RetireNote({ count }: { count: number }) {
  const t = useT();
  return (
    <p className="note retire-note">
      {t('scheduling.retire.note', { count })}{' '}
      <Button data-variant="ghost" render={<a href="cards.html#memory" />}>
        {t('scheduling.retire.see')}
      </Button>
    </p>
  );
}
