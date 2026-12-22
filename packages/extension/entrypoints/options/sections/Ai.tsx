/**
 * AI help settings: off by default. The learner picks a provider, pastes their own key (kept in
 * this browser, sent only to that provider) and grants mitaii access to that one address.
 */
import { Button } from '@ui-sdk/react/button';
import { Field, FieldDescription, FieldLabel } from '@ui-sdk/react/field';
import { Input } from '@ui-sdk/react/input';
import { NumberInput, NumberInputControl, NumberInputGroup } from '@ui-sdk/react/number-input';
import { PasswordInput, PasswordInputControl, PasswordInputToggle } from '@ui-sdk/react/password-input';
import { Radio, RadioGroup, RadioIndicator } from '@ui-sdk/react/radio';
import { Switch, SwitchThumb } from '@ui-sdk/react/switch';
import { useCallback, useEffect, useRef, useState } from 'react';
import { browser } from 'wxt/browser';
import { callAi } from '../../../lib/ai/client.ts';
import { DEFAULT_AI_SETTINGS, loadAiSettings, OPENROUTER_FREE_ROUTER, PROVIDER_NAMES, providerOrigin, settingsProblem, updateAiSettings } from '../../../lib/ai/settings.ts';
import type { AiSettings, AiStatus, AiTestResult, ProviderId, ProviderSettings } from '../../../lib/ai/types.ts';
import { formatNumber } from '../../../lib/i18n/format.ts';
import { t } from '../../../lib/i18n/index.ts';
import { useLocale } from '../../../lib/i18n/react.tsx';
import { AiMore } from './AiMore.tsx'; // W58

/** Today's use: requests, the estimated cost when the provider reports prices, and saved answers. */
function usageText(s: AiStatus): string {
  const saved = s.cache.choices + s.cache.explanations + s.cache.glosses + (s.cache.texts ?? 0);
  if (!s.usage.costUsd) return t('settings.ai.usage', { count: s.usage.requests, saved });
  const cost = formatNumber(s.usage.costUsd, { style: 'currency', currency: 'USD', maximumFractionDigits: s.usage.costUsd < 0.01 ? 4 : 2 });
  return t('settings.ai.usageCost', { count: s.usage.requests, cost, saved });
}

const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
};

/** Whether the browser lets mitaii reach this address. */
async function permitted(baseUrl: string): Promise<boolean> {
  const origin = providerOrigin(baseUrl);
  if (!origin) return false;
  return browser.permissions.contains({ origins: [origin] }).catch(() => false);
}

/**
 * OpenRouter (W32): after Test connection, the free models it lists, and one button that takes the
 * free models router for both kinds of work (it picks, each time, a free model that is answering).
 */
function OpenrouterFree({ test, onUse }: { test: AiTestResult | undefined; onUse: (model: string) => void }) {
  const [picked, setPicked] = useState<string>();
  // Kept after the models change (which clears the test result), so the choice can be confirmed.
  const [free, setFree] = useState<string[]>();
  useEffect(() => {
    if (!test?.freeModels) return;
    setFree(test.freeModels);
    setPicked(undefined);
  }, [test]);
  if (!free) return <p className="section-note">{t('ai.openrouter.modelHint')}</p>;
  if (!free.length) return <p className="section-note">{t('ai.openrouter.noFree')}</p>;
  const shown = free.slice(0, 8);
  return (
    <div className="setting-row">
      <p className="section-note" role="status">
        {picked ? t('ai.openrouter.usingFree', { model: picked }) : t('ai.openrouter.freeModels', { models: shown.join(', ') + (free.length > shown.length ? ', …' : '') })}
      </p>
      <Button
        onClick={() => {
          // The router, not one model: single free models are often rate-limited upstream (Tested
          // 2026-12-15: 4 of 13 answered 429 at once), and the router picks one that answers.
          setPicked(OPENROUTER_FREE_ROUTER);
          onUse(OPENROUTER_FREE_ROUTER);
        }}
      >
        {t('ai.openrouter.useFree')}
      </Button>
    </div>
  );
}

export function AiSection() {
  const locale = useLocale();
  const [settings, setSettings] = useState<AiSettings>(DEFAULT_AI_SETTINGS);
  const [loaded, setLoaded] = useState(false);
  const [access, setAccess] = useState<boolean | undefined>();
  const [status, setStatus] = useState<AiStatus | undefined>();
  const [test, setTest] = useState<AiTestResult | undefined>();
  const saving = useRef<Promise<unknown>>(Promise.resolve());

  const provider = settings.providers[settings.provider];
  const refreshStatus = useCallback(() => {
    void callAi({ type: 'ai:status' }).then(setStatus, () => setStatus(undefined));
  }, []);

  useEffect(() => {
    void loadAiSettings().then((s) => {
      setSettings(s);
      setLoaded(true);
    });
    refreshStatus();
  }, [refreshStatus]);

  useEffect(() => {
    void permitted(provider.baseUrl).then(setAccess);
  }, [provider.baseUrl]);

  // Firefox asks consent before subtitle text is sent anywhere (LEGAL-08); worked out ahead
  // of the click, since the prompt must come straight from it.
  const [dataRequest, setDataRequest] = useState<{ data_collection?: string[] }>({});
  useEffect(() => {
    void Promise.resolve()
      .then(() => browser.permissions.getAll() as Promise<{ data_collection?: string[] }>)
      .catch(() => ({}) as { data_collection?: string[] })
      .then((all) => setDataRequest(Array.isArray(all.data_collection) && !all.data_collection.includes('websiteContent') ? { data_collection: ['websiteContent'] } : {}),
    );
  }, []);

  const save = (change: (s: AiSettings) => AiSettings) => {
    setSettings((s) => change(s));
    setTest(undefined);
    saving.current = updateAiSettings(change);
  };
  const setProvider = (change: Partial<ProviderSettings>) =>
    save((s) => ({ ...s, providers: { ...s.providers, [s.provider]: { ...s.providers[s.provider], ...change } } }));

  /**
   * Ask for access to the provider's address. Called straight from the click: Firefox only shows
   * the permission prompt for a request made while handling the learner's input.
   */
  const askAccess = (baseUrl: string) => {
    const origin = providerOrigin(baseUrl);
    if (!origin) return Promise.resolve(false);
    return browser.permissions.request({ origins: [origin], ...dataRequest } as Parameters<typeof browser.permissions.request>[0]).then(
      (granted) => {
        setAccess(granted);
        return granted;
      },
      () => false,
    );
  };

  const onEnable = (on: boolean) => {
    if (on) void askAccess(provider.baseUrl);
    save((s) => ({ ...s, enabled: on }));
  };

  const runTest = async () => {
    await saving.current;
    setTest(await callAi({ type: 'ai:test' }));
    refreshStatus();
  };

  const clear = async () => {
    await callAi({ type: 'ai:clearCache' });
    refreshStatus();
  };

  const problem = settingsProblem(settings);
  const id = settings.provider;

  return (
    <div className="setting-list" aria-busy={!loaded}>
      <p className="section-note">{t('settings.ai.intro')}</p>
      <Field>
        <div className="setting-row">
          <FieldLabel>{t('settings.ai.enable')}</FieldLabel>
          <Switch checked={settings.enabled} onCheckedChange={(on) => onEnable(Boolean(on))}>
            <SwitchThumb />
          </Switch>
        </div>
        <FieldDescription className="section-note">{t('settings.ai.privacy')}</FieldDescription>
      </Field>

      <Field>
        <FieldLabel>{t('settings.ai.provider')}</FieldLabel>
        <RadioGroup value={id} onValueChange={(v) => save((s) => ({ ...s, provider: v as ProviderId }))}>
          {(Object.keys(PROVIDER_NAMES) as ProviderId[]).map((p) => (
            <Field key={p}>
              <label data-slot="label">
                <Radio value={p}>
                  <RadioIndicator />
                </Radio>
                {PROVIDER_NAMES[p]}
              </label>
              <FieldDescription className="section-note">{p === 'openrouter' ? t('ai.openrouter.hint') : t(`settings.ai.hint.${p}`)}</FieldDescription>
            </Field>
          ))}
        </RadioGroup>
      </Field>

      {id !== 'anthropic' && id !== 'openrouter' && (
        <Field>
          <FieldLabel>{t('settings.ai.address')}</FieldLabel>
          <Input type="url" value={provider.baseUrl} onValueChange={(v) => setProvider({ baseUrl: v })} spellCheck={false} />
          <FieldDescription className="section-note">{t(`settings.ai.addressHint.${id}`)}</FieldDescription>
        </Field>
      )}

      {id !== 'ollama' && (
        <Field>
          <FieldLabel>{t('settings.ai.key')}</FieldLabel>
          <PasswordInput value={provider.apiKey} onValueChange={(v) => setProvider({ apiKey: v })} autoComplete="off">
            <PasswordInputControl spellCheck={false} />
            <PasswordInputToggle aria-label={t('settings.ai.showKey')}>{(state) => (state.visible ? t('common.hide') : t('common.show'))}</PasswordInputToggle>
          </PasswordInput>
          {id === 'openai' && <FieldDescription className="section-note">{t('settings.ai.keyHint')}</FieldDescription>}
        </Field>
      )}

      <Field>
        <FieldLabel>{t('settings.ai.wordModel')}</FieldLabel>
        <Input value={provider.wordModel} onValueChange={(v) => setProvider({ wordModel: v })} spellCheck={false} />
        <FieldDescription className="section-note">{t('settings.ai.wordModelHint')}</FieldDescription>
      </Field>
      <Field>
        <FieldLabel>{t('settings.ai.explainModel')}</FieldLabel>
        <Input value={provider.explainModel} onValueChange={(v) => setProvider({ explainModel: v })} spellCheck={false} />
        <FieldDescription className="section-note">{t('settings.ai.explainModelHint')}</FieldDescription>
      </Field>
      {id === 'openrouter' && <OpenrouterFree test={test} onUse={(model) => setProvider({ wordModel: model, explainModel: model })} />}

      <Field>
        <div className="setting-row">
          <FieldLabel>{t('settings.ai.precompute')}</FieldLabel>
          <Switch checked={settings.precompute} onCheckedChange={(on) => save((s) => ({ ...s, precompute: Boolean(on) }))}>
            <SwitchThumb />
          </Switch>
        </div>
        <FieldDescription className="section-note">{t('settings.ai.precomputeHint')}</FieldDescription>
      </Field>

      <Field>
        <FieldLabel>{t('settings.ai.dailyLimit')}</FieldLabel>
        <NumberInput locale={locale} value={settings.dailyLimit} min={0} step={50} onValueCommit={(v) => save((s) => ({ ...s, dailyLimit: Math.max(0, Math.round(v ?? 0)) }))}>
          <NumberInputGroup>
            <NumberInputControl />
          </NumberInputGroup>
        </NumberInput>
        <FieldDescription className="section-note">{t('settings.ai.dailyLimitHint')}</FieldDescription>
      </Field>

      {/* W58: depth, line translations, literal translations, the monthly limit and spending, prices, accuracy. */}
      <AiMore settings={settings} locale={locale} save={save} />

      {/* W72 (OUT-02) */}
      {settings.enabled && (
        <p className="section-note">
          {t('aiWriting.journal.about')} <a href="/write.html">{t('aiWriting.journal.open')}</a>
        </p>
      )}

      {settings.enabled && access === false && (
        <div className="setting-row">
          <p className="section-note">{t('settings.ai.noAccess', { host: hostOf(provider.baseUrl) })}</p>
          <Button onClick={() => void askAccess(provider.baseUrl)}>{t('settings.ai.allow', { host: hostOf(provider.baseUrl) })}</Button>
        </div>
      )}

      <div className="setting-row">
        <p className="section-note" role="status">
          {problem ?? test?.message ?? ''}
        </p>
        <Button onClick={runTest} disabled={Boolean(problem) || access === false} pendingAnnouncement={t('settings.ai.testing')}>
          {t('settings.ai.test')}
        </Button>
      </div>
      {test?.models && test.models.length > 0 && !test.ok && <p className="section-note">{test.models.join(', ')}</p>}

      {status && (
        <div className="setting-row">
          <p className="section-note">{usageText(status)}</p>
          <Button onClick={clear}>{t('settings.ai.clear')}</Button>
        </div>
      )}
    </div>
  );
}
