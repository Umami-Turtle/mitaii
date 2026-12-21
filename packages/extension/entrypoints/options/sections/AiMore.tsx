/**
 * W58: the newer parts of Settings → AI help: how explanations are written (AI-09), translating lines
 * by machine (AI-07), literal translations (AI-08), the monthly spending limit with the spend meter
 * (AI-15), model prices where they are not known, and how often the AI's meaning was changed (AI-10).
 */
import { Button } from '@ui-sdk/react/button';
import { Field, FieldDescription, FieldLabel } from '@ui-sdk/react/field';
import { Meter, MeterIndicator, MeterLabel, MeterTrack, MeterValue } from '@ui-sdk/react/meter';
import { NumberInput, NumberInputControl, NumberInputGroup } from '@ui-sdk/react/number-input';
import { Radio, RadioGroup, RadioIndicator } from '@ui-sdk/react/radio';
import { Switch, SwitchThumb } from '@ui-sdk/react/switch';
import { useEffect, useState } from 'react';
import { callAi } from '../../../lib/ai/client.ts';
import { formatTokens, formatUsd } from '../../../lib/ai/format.ts';
import { priceFor } from '../../../lib/ai/pricing.ts';
import { PROVIDER_NAMES } from '../../../lib/ai/settings.ts';
import type { AiAccuracy, AiSettings, DepthSetting, LiteralMode, ProviderId, SpendSummary } from '../../../lib/ai/types.ts';
import { t } from '../../../lib/i18n/index.ts';

const DEPTHS: DepthSetting[] = ['auto', 'plain', 'standard', 'terse'];
const LITERALS: LiteralMode[] = ['off', 'flags', 'always'];

/** Whether this browser has an on-device translator pages can use (Chromium's Translator API). */
const browserTranslates = () => typeof (globalThis as { Translator?: unknown }).Translator !== 'undefined';

function languageName(code: string, locale: string): string {
  try {
    return new Intl.DisplayNames([locale], { type: 'language' }).of(code) ?? code;
  } catch {
    return code;
  }
}

function providerName(id: string): string {
  return id in PROVIDER_NAMES ? PROVIDER_NAMES[id as ProviderId] : id;
}

/** A radio choice with its label. */
function Choice({ value, label }: { value: string; label: string }) {
  return (
    <label data-slot="label">
      <Radio value={value}>
        <RadioIndicator />
      </Radio>
      {label}
    </label>
  );
}

function SpendMeter({ spend }: { spend: SpendSummary }) {
  return (
    <Field>
      <FieldLabel>{t('aiToolsPages.spend')}</FieldLabel>
      {spend.capUsd > 0 ? (
        <Meter value={Math.min(spend.totalUsd, spend.capUsd)} min={0} max={spend.capUsd} format={() => t('aiToolsPages.spendMonth', { spent: formatUsd(spend.totalUsd), cap: formatUsd(spend.capUsd) })} data-level={spend.level}>
          <MeterLabel>{t('aiToolsPages.spendMonth', { spent: formatUsd(spend.totalUsd), cap: formatUsd(spend.capUsd) })}</MeterLabel>
          <MeterValue hidden />
          <MeterTrack>
            <MeterIndicator />
          </MeterTrack>
        </Meter>
      ) : (
        <p className="section-note">{t('aiToolsPages.spendMonthNoCap', { spent: formatUsd(spend.totalUsd) })}</p>
      )}
      {spend.level !== 'ok' && (
        <p className="section-note" role="status">
          {spend.level === 'over' ? t('aiTools.capReached') : t('aiTools.capNear', { share: `${Math.round((spend.share ?? 0) * 100)} %` })}
        </p>
      )}
      {spend.thisMonth.length ? (
        <ul className="section-note ai-spend-rows">
          {spend.thisMonth.map((r) => (
            <li key={`${r.provider}/${r.model}`}>
              {t('aiToolsPages.spendRow', { model: r.model, provider: providerName(r.provider), requests: r.requests, tokens: formatTokens(r.inputTokens + r.outputTokens), cost: formatUsd(r.costUsd) })}
            </li>
          ))}
        </ul>
      ) : (
        <p className="section-note">{t('aiToolsPages.spendNone')}</p>
      )}
      {spend.unpriced > 0 && <p className="section-note">{t('aiToolsPages.unpriced', { count: spend.unpriced })}</p>}
      {spend.last.length > 0 && <p className="section-note">{t('aiToolsPages.spendLast', { spent: formatUsd(spend.lastTotalUsd) })}</p>}
    </Field>
  );
}

function Prices({ settings, locale, save }: { settings: AiSettings; locale: string; save: (change: (s: AiSettings) => AiSettings) => void }) {
  const id = settings.provider;
  const p = settings.providers[id];
  const models = [...new Set([p.wordModel.trim(), p.explainModel.trim()].filter(Boolean))];
  // OpenRouter lists its own prices, Ollama is free: nothing to enter.
  if (id === 'openrouter' || id === 'ollama') return null;
  const setPrice = (model: string, part: 'input' | 'output', value: number | null) =>
    save((s) => {
      const prices = { ...s.prices };
      const was = prices[model] ?? { input: 0, output: 0 };
      prices[model] = { ...was, [part]: Math.max(0, value ?? 0) };
      return { ...s, prices };
    });
  return (
    <>
      {models.map((model) => {
        const listed = priceFor(id, model);
        const own = settings.prices[model];
        if (listed && !own) {
          return (
            <p key={model} className="section-note">
              {t('aiToolsPages.priceKnown', { model, input: formatUsd(listed.input), output: formatUsd(listed.output) })}
            </p>
          );
        }
        return (
          <Field key={model}>
            <FieldLabel>{t('aiToolsPages.price', { model })}</FieldLabel>
            <div className="setting-row">
              <NumberInput locale={locale} aria-label={`${t('aiToolsPages.price', { model })}: ${t('aiToolsPages.priceIn')}`} value={own?.input ?? null} min={0} step={0.1} onValueCommit={(v) => setPrice(model, 'input', v)}>
                <NumberInputGroup>
                  <NumberInputControl placeholder={t('aiToolsPages.priceIn')} />
                </NumberInputGroup>
              </NumberInput>
              <NumberInput locale={locale} aria-label={`${t('aiToolsPages.price', { model })}: ${t('aiToolsPages.priceOut')}`} value={own?.output ?? null} min={0} step={0.1} onValueCommit={(v) => setPrice(model, 'output', v)}>
                <NumberInputGroup>
                  <NumberInputControl placeholder={t('aiToolsPages.priceOut')} />
                </NumberInputGroup>
              </NumberInput>
            </div>
            <FieldDescription className="section-note">{t('aiToolsPages.priceHint')}</FieldDescription>
          </Field>
        );
      })}
    </>
  );
}

function Accuracy({ locale }: { locale: string }) {
  const [data, setData] = useState<AiAccuracy>();
  useEffect(() => {
    void callAi({ type: 'ai:accuracy' }).then(setData, () => setData({ rows: [], csv: '' }));
  }, []);
  const saveFile = () => {
    if (!data) return;
    const url = URL.createObjectURL(new Blob([data.csv], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'mitaii-ai-meanings.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };
  return (
    <Field>
      <FieldLabel>{t('aiToolsPages.accuracy')}</FieldLabel>
      {data && data.rows.length > 0 ? (
        <ul className="section-note ai-accuracy-rows">
          {data.rows.map((r) => (
            <li key={`${r.lang}/${r.provider}/${r.model}`}>{t('aiToolsPages.accuracyRow', { lang: languageName(r.lang, locale), model: r.model, changed: r.changed, count: r.cards })}</li>
          ))}
        </ul>
      ) : (
        <p className="section-note">{t('aiToolsPages.accuracyNone')}</p>
      )}
      <FieldDescription className="section-note">{t('aiToolsPages.accuracyHint')}</FieldDescription>
      {data && data.rows.length > 0 && (
        <div className="setting-row">
          <Button onClick={saveFile}>{t('aiToolsPages.accuracySave')}</Button>
        </div>
      )}
    </Field>
  );
}

export function AiMore({ settings, locale, save }: { settings: AiSettings; locale: string; save: (change: (s: AiSettings) => AiSettings) => void }) {
  const [spend, setSpend] = useState<SpendSummary>();
  useEffect(() => {
    void callAi({ type: 'ai:spend' }).then(setSpend, () => setSpend(undefined));
  }, [settings.monthlyCapUsd]);
  const translates = browserTranslates();

  return (
    <>
      <Field>
        <FieldLabel>{t('aiToolsPages.depth')}</FieldLabel>
        <RadioGroup value={settings.depth} onValueChange={(v) => save((s) => ({ ...s, depth: v as DepthSetting }))}>
          {DEPTHS.map((d) => (
            <Choice key={d} value={d} label={t(`aiToolsPages.depth.${d}`)} />
          ))}
        </RadioGroup>
        <FieldDescription className="section-note">{t('aiToolsPages.depth.autoHint')}</FieldDescription>
      </Field>
      <Field>
        <div className="setting-row">
          <FieldLabel>{t('aiToolsPages.inTarget')}</FieldLabel>
          <Switch checked={settings.explainInTarget} onCheckedChange={(on) => save((s) => ({ ...s, explainInTarget: Boolean(on) }))}>
            <SwitchThumb />
          </Switch>
        </div>
        <FieldDescription className="section-note">{t('aiToolsPages.inTargetHint')}</FieldDescription>
      </Field>

      <Field>
        <div className="setting-row">
          <FieldLabel>{t('aiToolsPages.machine')}</FieldLabel>
          <Switch checked={settings.lineTranslation} onCheckedChange={(on) => save((s) => ({ ...s, lineTranslation: Boolean(on) }))}>
            <SwitchThumb />
          </Switch>
        </div>
        <FieldDescription className="section-note">
          {t('aiToolsPages.machineHint')} {translates ? t('aiToolsPages.browserYes') : t('aiToolsPages.browserNo')}
        </FieldDescription>
      </Field>
      {settings.lineTranslation && (
        <Field>
          <div className="setting-row">
            <FieldLabel>{t('aiToolsPages.machineAi')}</FieldLabel>
            <Switch checked={settings.lineTranslationAi} onCheckedChange={(on) => save((s) => ({ ...s, lineTranslationAi: Boolean(on) }))}>
              <SwitchThumb />
            </Switch>
          </div>
        </Field>
      )}

      <Field>
        <FieldLabel>{t('aiToolsPages.literal')}</FieldLabel>
        <RadioGroup value={settings.literal} onValueChange={(v) => save((s) => ({ ...s, literal: v as LiteralMode }))}>
          {LITERALS.map((m) => (
            <Choice key={m} value={m} label={t(`aiToolsPages.literal.${m}`)} />
          ))}
        </RadioGroup>
        <FieldDescription className="section-note">{t('aiToolsPages.literalHint')}</FieldDescription>
      </Field>

      <Field>
        <FieldLabel>{t('aiToolsPages.cap')}</FieldLabel>
        <NumberInput locale={locale} value={settings.monthlyCapUsd} min={0} step={1} onValueCommit={(v) => save((s) => ({ ...s, monthlyCapUsd: Math.max(0, Math.round((v ?? 0) * 100) / 100) }))}>
          <NumberInputGroup>
            <NumberInputControl />
          </NumberInputGroup>
        </NumberInput>
        <FieldDescription className="section-note">{t('aiToolsPages.capHint')}</FieldDescription>
      </Field>
      {spend && <SpendMeter spend={spend} />}
      <Prices settings={settings} locale={locale} save={save} />
      <Accuracy locale={locale} />
    </>
  );
}
