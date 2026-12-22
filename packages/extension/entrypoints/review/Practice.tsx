/**
 * W64: what the review page adds for practice: typing the whole line heard (SRS-33), choosing a
 * meaning before the answer (DICT-13), and the credit of a starter card's example sentence (SRS-32).
 */
import { Button } from '@ui-sdk/react/button';
import { Field, FieldLabel } from '@ui-sdk/react/field';
import { Input } from '@ui-sdk/react/input';
import { useEffect, useRef, type FormEvent, type ReactNode } from 'react';
import type { SceneCredit } from '../../lib/cards.ts';
import { useT } from '../../lib/i18n/react.tsx';
import { licenceUrl } from '../../lib/review/examples.ts';
import type { Guess } from '../../lib/review/guess.ts';

/** The field a whole line is typed into; Enter checks it. */
export function DictationInput({ lang, value, onChange, onSubmit, ready }: { lang: string; value: string; onChange: (value: string) => void; onSubmit: () => void; ready: boolean }) {
  const t = useT();
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    form.current?.querySelector('input')?.focus({ preventScroll: true });
  }, []);
  return (
    <form
      className="typed-form dictation-form"
      ref={form}
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <Field name="line">
        <FieldLabel>{t('practice.dictation.label')}</FieldLabel>
        <Input className="typed-input" lang={lang} value={value} onValueChange={(v) => onChange(String(v))} autoComplete="off" autoCapitalize="off" spellCheck={false} />
      </Field>
      <Button type="submit" data-variant="solid" className="reveal" disabled={!ready} focusableWhenDisabled>
        <span>{t('scheduling.typed.check')}</span>
        <kbd aria-hidden="true">{t('scheduling.enterKey')}</kbd>
      </Button>
    </form>
  );
}

/** Three or four meanings, keys 1 to 4; Space shows the answer without a guess. */
export function GuessChoices({ guess, onChoose, onSkip }: { guess: Guess; onChoose: (index: number) => void; onSkip: () => void }) {
  const t = useT();
  return (
    <div className="guess">
      <div className="guess-options" role="group" aria-label={t('practice.guess.label')}>
        {guess.options.map((option, i) => (
          <Button key={i} aria-keyshortcuts={String(i + 1)} onClick={() => onChoose(i)}>
            <kbd aria-hidden="true">{i + 1}</kbd>
            <span>{option}</span>
          </Button>
        ))}
      </div>
      <div className="actions">
        <Button data-variant="ghost" className="reveal" onClick={onSkip}>
          <span>{t('practice.guess.skip')}</span>
          <kbd aria-hidden="true">{t('review.spaceKey')}</kbd>
        </Button>
      </div>
    </div>
  );
}

export function GuessResult({ guess, picked }: { guess: Guess; picked: number }) {
  const t = useT();
  const right = picked === guess.answer;
  return (
    <p className="guess-result" data-right={right} role="status">
      <strong>{right ? t('practice.guess.right') : t('practice.guess.wrong')}</strong>
      {!right && ` ${t('practice.guess.picked', { meaning: guess.options[picked]! })}`}
    </p>
  );
}

function Outside({ href, children }: { href?: string; children: ReactNode }) {
  return href ? (
    <a href={href} target="_blank" rel="noreferrer">
      {children}
    </a>
  ) : (
    <>{children}</>
  );
}

/** Who wrote the example sentence, translated it and read it, with the licences they gave. */
export function SceneCreditLine({ credit }: { credit: SceneCredit }) {
  const t = useT();
  return (
    <span className="muted scene-credit">
      <Outside href={credit.url}>{t('practice.credit.sentence', { author: credit.author, source: credit.source })}</Outside>
      {' ('}
      <Outside href={licenceUrl(credit.license)}>{credit.license}</Outside>)
      {credit.translator && `${t('common.separator')}${t('practice.credit.translator', { author: credit.translator })}`}
      {credit.speaker && (
        <>
          {t('common.separator')}
          {t('practice.credit.speaker', { author: credit.speaker })}
          {credit.speakerLicense && (
            <>
              {' ('}
              <Outside href={licenceUrl(credit.speakerLicense)}>{credit.speakerLicense}</Outside>)
            </>
          )}
        </>
      )}
    </span>
  );
}
