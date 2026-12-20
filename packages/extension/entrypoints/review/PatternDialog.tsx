/**
 * SRS-27: make a grammar-pattern card from the shown line. The learner writes (or selects before
 * opening) the part of the line that is the pattern; the engine finds it again by its words, so
 * later lines with the same pattern join the card.
 */
import { Button } from '@ui-sdk/react/button';
import { Dialog, DialogBackdrop, DialogClose, DialogContent, DialogDescription, DialogTitle } from '@ui-sdk/react/dialog';
import { Field, FieldDescription, FieldLabel } from '@ui-sdk/react/field';
import { Input } from '@ui-sdk/react/input';
import { useState, type FormEvent } from 'react';
import type { Card, Scene } from '../../lib/cards.ts';
import { useT } from '../../lib/i18n/react.tsx';
import { callReviews } from '../../lib/review/messages.ts';

const EXAMPLES: Record<string, string> = { ja: '〜てしまう', de: 'es gibt', zh: '把' };

/** Where `text` is in the sentence: the selection's place when it is that text, else the first match. */
export function spanOf(sentence: string, text: string, near?: number): [number, number] | undefined {
  const wanted = text.trim();
  if (!wanted) return undefined;
  if (near != null && sentence.slice(near, near + wanted.length) === wanted) return [near, near + wanted.length];
  const at = sentence.indexOf(wanted);
  return at < 0 ? undefined : [at, at + wanted.length];
}

export function PatternDialog({ card, scene, open, onOpenChange, initial, onMade }: { card: Card; scene: Scene; open: boolean; onOpenChange: (open: boolean) => void; initial?: { text: string; start: number }; onMade: (message: string) => void }) {
  const t = useT();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const span = spanOf(scene.sentence, String(form.get('pattern') ?? ''), initial?.start);
    if (!span) {
      setError(t('scheduling.pattern.notInLine'));
      return;
    }
    setBusy(true);
    try {
      const { card: made, created } = await callReviews({ type: 'reviews:makePattern', request: { cardId: card.id, sceneId: scene.id, start: span[0], end: span[1], gloss: String(form.get('meaning') ?? '') } });
      setError('');
      onOpenChange(false);
      onMade(t(created ? 'scheduling.pattern.made' : 'scheduling.pattern.added', { count: made.scenes.length, name: made.headword }));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => onOpenChange(next)}>
      <DialogBackdrop />
      <DialogContent className="edit-dialog">
        <DialogTitle>{t('scheduling.pattern.title')}</DialogTitle>
        <DialogDescription>{t('scheduling.pattern.description')}</DialogDescription>
        <form className="edit-form" onSubmit={submit} key={open ? `${card.id}:${scene.id}` : 'closed'}>
          <p className="sentence pattern-line" lang={card.lang}>
            {scene.sentence}
          </p>
          <Field name="pattern">
            <FieldLabel>{t('scheduling.pattern.text')}</FieldLabel>
            <Input defaultValue={initial?.text ?? ''} lang={card.lang} autoComplete="off" />
            <FieldDescription>{t('scheduling.pattern.textHint', { example: EXAMPLES[card.lang] ?? EXAMPLES.de! })}</FieldDescription>
          </Field>
          <Field name="meaning">
            <FieldLabel>{t('scheduling.pattern.meaning')}</FieldLabel>
            <Input autoComplete="off" />
          </Field>
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          <div className="dialog-actions">
            <DialogClose>{t('common.cancel')}</DialogClose>
            <Button type="submit" data-variant="solid" disabled={busy}>
              {t('scheduling.pattern.make')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
