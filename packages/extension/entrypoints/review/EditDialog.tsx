import { Button } from '@ui-sdk/react/button';
import { Dialog, DialogBackdrop, DialogClose, DialogContent, DialogDescription, DialogTitle } from '@ui-sdk/react/dialog';
import { Field, FieldDescription, FieldLabel } from '@ui-sdk/react/field';
import { Input } from '@ui-sdk/react/input';
import { Textarea } from '@ui-sdk/react/textarea';
import { useState, type FormEvent } from 'react';
import type { Card, Scene } from '../../lib/cards.ts';
import { useT } from '../../lib/i18n/react.tsx';
import type { CardChanges } from '../../lib/review/messages.ts';

/** Change a card's meaning, sentence, translation and notes without leaving the page (SRS-14). */
export function EditDialog({ card, scene, open, onOpenChange, onSave }: { card: Card; scene: Scene; open: boolean; onOpenChange: (open: boolean) => void; onSave: (changes: CardChanges) => Promise<void> }) {
  const t = useT();
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? '');
    const changes: CardChanges = {};
    if (card.kind === 'word' && text('gloss').trim() !== (card.gloss ?? '')) changes.gloss = text('gloss');
    if (text('notes').trim() !== (card.notes ?? '')) changes.notes = text('notes');
    if (text('sentence').trim() && text('sentence').trim() !== scene.sentence) changes.sentence = text('sentence');
    if (text('translation').trim() !== (scene.translation ?? '')) changes.translation = text('translation');
    if (changes.sentence !== undefined || changes.translation !== undefined) changes.sceneId = scene.id;
    setSaving(true);
    try {
      if (Object.keys(changes).length) await onSave(changes);
      setError('');
      onOpenChange(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => onOpenChange(next)}>
      <DialogBackdrop />
      <DialogContent className="edit-dialog">
        <DialogTitle>{t('review.editCard')}</DialogTitle>
        <DialogDescription>{t('review.edit.description')}</DialogDescription>
        {/* A new key per opening starts the fields from the card as it is now. */}
        <form className="edit-form" onSubmit={submit} key={open ? `${card.id}:${scene.id}` : 'closed'}>
          {card.kind === 'word' && (
            <Field name="gloss">
              <FieldLabel>{t('review.edit.meaning')}</FieldLabel>
              <Input defaultValue={card.gloss ?? ''} autoComplete="off" />
            </Field>
          )}
          <Field name="sentence">
            <FieldLabel>{t('review.edit.sentence')}</FieldLabel>
            <Textarea defaultValue={scene.sentence} rows={2} lang={card.lang} autoResize />
            {card.kind === 'word' && <FieldDescription>{t('review.edit.sentenceHint')}</FieldDescription>}
          </Field>
          <Field name="translation">
            <FieldLabel>{t('review.edit.translation')}</FieldLabel>
            <Textarea defaultValue={scene.translation ?? ''} rows={2} autoResize />
          </Field>
          <Field name="notes">
            <FieldLabel>{t('review.edit.notes')}</FieldLabel>
            <Textarea defaultValue={card.notes ?? ''} rows={2} autoResize />
          </Field>
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          <div className="dialog-actions">
            <DialogClose>{t('common.cancel')}</DialogClose>
            <Button type="submit" data-variant="solid" disabled={saving}>
              {t('common.save')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
