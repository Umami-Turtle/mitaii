/**
 * Quick ways to tell mitaii which words the learner knows, on the welcome page's choose step and in
 * Settings → What you know: a level (ONB-11) and a pasted text (ONB-08). Both take words as known
 * (assumed) with their own reason and offer Undo; neither touches words the learner marked.
 */
import { Button } from '@ui-sdk/react/button';
import { Field, FieldDescription, FieldLabel } from '@ui-sdk/react/field';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@ui-sdk/react/select';
import { Textarea } from '@ui-sdk/react/textarea';
import { useEffect, useId, useState } from 'react';
import { formatNumber } from '../i18n/format.ts';
import { t } from '../i18n/index.ts';
import { useT } from '../i18n/react.tsx';
import { levelsFor } from './levels.ts';
import { previewPasted, seedFromLevel, seedFromPaste, undoSeed, type PastePreview, type SeedOutcome } from './messages.ts';

const NO_PACK = /no dictionary/i;

function errorText(e: unknown): string {
  const message = e instanceof Error ? e.message : String(e);
  return NO_PACK.test(message) ? t('setup.noPack') : t('onboarding.error', { message });
}

type Seeding = { state: 'idle' } | { state: 'busy' } | { state: 'done'; outcome: SeedOutcome } | { state: 'undone'; count: number } | { state: 'error'; message: string };

/** The outcome line and its Undo, shared by both ways. */
function Outcome({ lang, seeding, doneText, onUndone }: { lang: string; seeding: Seeding; doneText: (count: number) => string; onUndone: (count: number) => void }) {
  useT();
  const [undoing, setUndoing] = useState(false);
  const text =
    seeding.state === 'busy'
      ? t('setup.seeding')
      : seeding.state === 'done'
        ? seeding.outcome.seeded
          ? doneText(seeding.outcome.seeded)
          : t('setup.seededNone')
        : seeding.state === 'undone'
          ? t('setup.undone', { count: seeding.count })
          : seeding.state === 'error'
            ? seeding.message
            : '';
  return (
    <div className="seed-outcome">
      <p className="section-note" role="status">
        {text}
      </p>
      {seeding.state === 'done' && seeding.outcome.seeded > 0 && (
        <Button
          disabled={undoing}
          focusableWhenDisabled
          onClick={() => {
            setUndoing(true);
            void undoSeed(lang, seeding.outcome.at)
              .then(({ undone }) => onUndone(undone))
              .finally(() => setUndoing(false));
          }}
        >
          {t('setup.undo')}
        </Button>
      )}
    </div>
  );
}

/** ONB-11: choose a level; the most common words up to about that level are taken as known. */
export function LevelPreset({ lang, onSeeded }: { lang: string; onSeeded?: (outcome: SeedOutcome) => void }) {
  useT();
  const id = useId();
  const levels = levelsFor(lang);
  const [level, setLevel] = useState<string>();
  const [seeding, setSeeding] = useState<Seeding>({ state: 'idle' });
  useEffect(() => {
    setLevel(undefined);
    setSeeding({ state: 'idle' });
  }, [lang]);
  if (!levels.length) return null;
  const apply = () => {
    if (!level) return;
    setSeeding({ state: 'busy' });
    seedFromLevel(lang, level).then(
      (outcome) => {
        setSeeding({ state: 'done', outcome });
        onSeeded?.(outcome);
      },
      (e: unknown) => setSeeding({ state: 'error', message: errorText(e) }),
    );
  };
  return (
    <section className="seed-panel level-preset" aria-labelledby={`${id}-title`}>
      <h3 id={`${id}-title`}>{t('setup.level.title')}</h3>
      <p className="section-note">{t('setup.level.intro')}</p>
      <div className="setting-list">
        <Field className="setting-row">
          <div>
            <FieldLabel>{t('setup.level.label')}</FieldLabel>
            <FieldDescription>{t('setup.level.hint')}</FieldDescription>
          </div>
          <Select value={level ?? null} placeholder={t('setup.level.choose')} onValueChange={(v) => v && setLevel(String(v))}>
            <SelectTrigger aria-label={t('setup.level.label')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {levels.map((l) => (
                <SelectItem key={l.name} value={l.name}>
                  {t('setup.level.option', { name: l.name, words: formatNumber(l.words) })}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      </div>
      <div className="actions">
        <Button data-variant="solid" disabled={!level || seeding.state === 'busy'} focusableWhenDisabled onClick={apply}>
          {t('setup.level.apply')}
        </Button>
      </div>
      <Outcome lang={lang} seeding={seeding} doneText={(count) => t('setup.level.done', { count })} onUndone={(count) => setSeeding({ state: 'undone', count })} />
    </section>
  );
}

/** ONB-08: paste a text the learner reads comfortably; after a preview its words are taken as known. */
export function PasteText({ lang, onSeeded }: { lang: string; onSeeded?: (outcome: SeedOutcome) => void }) {
  useT();
  const id = useId();
  const [text, setText] = useState('');
  const [preview, setPreview] = useState<PastePreview | 'busy'>();
  const [seeding, setSeeding] = useState<Seeding>({ state: 'idle' });
  useEffect(() => {
    setPreview(undefined);
    setSeeding({ state: 'idle' });
  }, [lang]);
  const check = () => {
    setPreview('busy');
    setSeeding({ state: 'idle' });
    previewPasted(lang, text).then(setPreview, (e: unknown) => {
      setPreview(undefined);
      setSeeding({ state: 'error', message: errorText(e) });
    });
  };
  const take = (p: PastePreview) => {
    setSeeding({ state: 'busy' });
    seedFromPaste(lang, p.keys).then(
      (outcome) => {
        setPreview(undefined);
        setText('');
        setSeeding({ state: 'done', outcome });
        onSeeded?.(outcome);
      },
      (e: unknown) => setSeeding({ state: 'error', message: errorText(e) }),
    );
  };
  return (
    <section className="seed-panel paste-text" aria-labelledby={`${id}-title`}>
      <h3 id={`${id}-title`}>{t('setup.paste.title')}</h3>
      <p className="section-note">{t('setup.paste.intro')}</p>
      <Field className="paste-field">
        <FieldLabel>{t('setup.paste.label')}</FieldLabel>
        <FieldDescription>{t('setup.paste.hint')}</FieldDescription>
        <Textarea lang={lang} rows={5} value={text} onValueChange={(v) => setText(v)} placeholder={t('setup.paste.placeholder')} />
      </Field>
      <div className="actions">
        <Button disabled={!text.trim() || preview === 'busy'} focusableWhenDisabled onClick={check}>
          {t('setup.paste.check')}
        </Button>
      </div>
      {preview === 'busy' && (
        <p className="section-note" role="status">
          {t('setup.paste.reading')}
        </p>
      )}
      {preview && preview !== 'busy' && (
        <div className="paste-preview" role="region" aria-label={t('setup.paste.previewName')}>
          <p role="status">{preview.count ? t('setup.paste.found', { count: preview.count }) : t('setup.paste.noWords')}</p>
          {preview.count > 0 && (
            <p className="paste-sample" lang={lang}>
              {preview.sample.join(t('setup.paste.sampleSeparator'))}
              {preview.count > preview.sample.length ? t('setup.paste.more') : ''}
            </p>
          )}
          {preview.cut && <p className="section-note">{t('setup.paste.cut', { count: formatNumber(20000) })}</p>}
          <div className="actions">
            {preview.count > 0 && (
              <Button data-variant="solid" disabled={seeding.state === 'busy'} focusableWhenDisabled onClick={() => take(preview)}>
                {t('setup.paste.take')}
              </Button>
            )}
            <Button data-variant="ghost" onClick={() => setPreview(undefined)}>
              {t('setup.paste.cancel')}
            </Button>
          </div>
        </div>
      )}
      <Outcome lang={lang} seeding={seeding} doneText={(count) => t('setup.paste.done', { count })} onUndone={(count) => setSeeding({ state: 'undone', count })} />
    </section>
  );
}
