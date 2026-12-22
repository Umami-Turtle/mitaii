/**
 * Review settings (SRS-30): target retention, daily time, new cards a day, simple mode, and the
 * cards set aside (suspended or buried) with a way to bring them back (SRS-14).
 */
import { Button } from '@ui-sdk/react/button';
import { Field, FieldDescription, FieldLabel } from '@ui-sdk/react/field';
import { NumberInput, NumberInputControl, NumberInputDecrement, NumberInputGroup, NumberInputIncrement } from '@ui-sdk/react/number-input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@ui-sdk/react/select';
import { Switch, SwitchThumb } from '@ui-sdk/react/switch';
import { useCallback, useEffect, useState } from 'react';
import './Review.css';
import type { Card } from '../../../lib/cards.ts';
import { languageName } from '../../../lib/i18n/format.ts';
import { t } from '../../../lib/i18n/index.ts';
import { useLocale, useT } from '../../../lib/i18n/react.tsx';
import { LANGUAGES, loadSettings } from '../../../lib/protocol.ts';
import { callReviews } from '../../../lib/review/messages.ts';
import { LIMITS, loadReviewSettings, saveReviewSettings, type ReviewSettings } from '../../../lib/review/settings.ts';
import { ReviewKinds } from './ReviewKinds.tsx'; // W50 (SRS-05, 06, 07, 18, 29)

function NumberSetting({ label, description, value, limits, format, onCommit }: { label: string; description: string; value: number; limits: { min: number; max: number; step: number }; format?: Intl.NumberFormatOptions; onCommit: (value: number) => void }) {
  const locale = useLocale();
  return (
    <Field className="setting-row review-number">
      <div className="setting-text">
        <FieldLabel>{label}</FieldLabel>
        <FieldDescription>{description}</FieldDescription>
      </div>
      <NumberInput locale={locale} defaultValue={value} min={limits.min} max={limits.max} step={limits.step} format={format} onValueCommit={(v) => v != null && onCommit(v)}>
        <NumberInputGroup>
          <NumberInputDecrement aria-label={t('settings.review.less', { label })} />
          <NumberInputControl />
          <NumberInputIncrement aria-label={t('settings.review.more', { label })} />
        </NumberInputGroup>
      </NumberInput>
    </Field>
  );
}

/** Suspended and buried cards of one language, each with a way back. */
function HeldCards() {
  const t = useT();
  const [lang, setLang] = useState<string>();
  const [cards, setCards] = useState<Card[]>();
  const [error, setError] = useState('');

  useEffect(() => {
    void loadSettings().then((s) => setLang(s.targetLang));
  }, []);

  const load = useCallback(async (language: string) => {
    try {
      setCards(await callReviews({ type: 'reviews:held', lang: language }));
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    if (lang) void load(lang);
  }, [lang, load]);

  const restore = async (card: Card) => {
    try {
      await callReviews({ type: 'reviews:restore', id: card.id });
      setCards((list) => list?.filter((c) => c.id !== card.id));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <section className="held" aria-label={t('settings.review.held')}>
      <h3>{t('settings.review.held')}</h3>
      <div className="setting-row">
        <p className="section-note">{t('settings.review.heldNote')}</p>
        {lang && (
          <Select value={lang} onValueChange={(value) => value && setLang(value)}>
            <SelectTrigger aria-label={t('settings.review.heldLanguage')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {LANGUAGES.map((l) => (
                <SelectItem key={l.code} value={l.code}>
                  {languageName(l.code)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>
      {error && (
        <p className="section-note" role="alert">
          {error}
        </p>
      )}
      {cards && cards.length === 0 && <p className="section-note">{t('settings.review.heldNone')}</p>}
      {cards && cards.length > 0 && (
        <ul className="held-list">
          {cards.map((card) => {
            const name = card.kind === 'word' || card.kind === 'writing' ? card.headword : card.scenes[0]?.sentence ?? card.headword;
            return (
              <li key={card.id} className="setting-row">
                <span className="held-card">
                  <strong lang={card.lang}>{name}</strong>
                  {card.kind === 'word' && card.gloss && <span className="section-note"> {card.gloss}</span>}
                  <span className="section-note">{t('common.separator')}{card.status === 'suspended' ? t('settings.review.suspended') : t('settings.review.buried')}</span>
                </span>
                <Button aria-label={t('settings.review.bringBackName', { name })} onClick={() => void restore(card)}>
                  {t('settings.review.bringBack')}
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export function ReviewSection() {
  const t = useT();
  const [settings, setSettings] = useState<ReviewSettings>();

  useEffect(() => {
    void loadReviewSettings().then(setSettings);
  }, []);

  const save = async (patch: Partial<ReviewSettings>) => setSettings(await saveReviewSettings(patch));

  if (!settings) return <p className="section-note">{t('common.loading')}</p>;

  return (
    <div className="review-settings">
      <p className="section-note">{t('settings.review.intro')}</p>
      <div className="setting-list">
        <NumberSetting
          label={t('settings.review.dailyTime')}
          description={t('settings.review.dailyTimeHint')}
          value={settings.minutesPerDay}
          limits={LIMITS.minutesPerDay}
          format={{ style: 'unit', unit: 'minute', unitDisplay: 'short' }}
          onCommit={(minutesPerDay) => void save({ minutesPerDay })}
        />
        <NumberSetting
          label={t('settings.review.newPerDay')}
          description={t('settings.review.newPerDayHint')}
          value={settings.maxNewPerDay}
          limits={LIMITS.maxNewPerDay}
          onCommit={(maxNewPerDay) => void save({ maxNewPerDay })}
        />
        <NumberSetting
          label={t('settings.review.retention')}
          description={t('settings.review.retentionHint')}
          value={settings.retention}
          limits={LIMITS.retention}
          format={{ style: 'percent' }}
          onCommit={(retention) => void save({ retention })}
        />
        <Field className="setting-row">
          <div className="setting-text">
            <FieldLabel>{t('settings.review.simple')}</FieldLabel>
            <FieldDescription>{t('settings.review.simpleHint', { forgot: t('review.answer.forgot'), remembered: t('review.answer.remembered') })}</FieldDescription>
          </div>
          <Switch checked={settings.simpleMode} onCheckedChange={(simpleMode) => void save({ simpleMode })}>
            <SwitchThumb />
          </Switch>
        </Field>
        <ReviewKinds settings={settings} save={(patch) => void save(patch)} />
      </div>
      <HeldCards />
    </div>
  );
}
