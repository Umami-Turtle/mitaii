/**
 * The welcome page (ONB-01): the language being learned and the learner's own, the vocabulary
 * check (ONB-02) or the beginner path (ONB-03), and a result with a next step. Every step can be
 * skipped. Opened on first install by the background, and again from the toolbar popup
 * (`onboarding.html?step=check` goes straight to the check).
 */
import { Button } from '@ui-sdk/react/button';
import { Field, FieldLabel } from '@ui-sdk/react/field';
import { Progress, ProgressIndicator, ProgressTrack } from '@ui-sdk/react/progress';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@ui-sdk/react/select';
import { useCallback, useEffect, useRef, useState } from 'react';
import { loadGlossSettings, ownLanguage } from '../../lib/gloss-language.ts';
import { formatNumber, formatPercent, languageName } from '../../lib/i18n/format.ts';
import { t } from '../../lib/i18n/index.ts';
import { KBD, Rich, useT } from '../../lib/i18n/react.tsx';
import { GlossLanguageSetting } from '../../lib/gloss-language-setting.tsx';
import { callModule } from '../../lib/modules/types.ts';
import { prepareCheck, seedFromCheck, type SeedOutcome } from '../../lib/onboarding/messages.ts';
import { updateOnboarding } from '../../lib/onboarding/settings.ts';
import { BEGINNER_BELOW, STEPS, suggestedSearch } from '../../lib/onboarding/strings.ts';
import { TierNote } from '../../lib/onboarding/tier-note.tsx';
import { AdaptiveTest, type Estimate, type TestItem, type TestPool } from '../../lib/onboarding/vocab-test.ts';
import { requestPackAccess } from '../../lib/packs/download.ts';
import type { PackInfo } from '../../lib/packs/types.ts';
import { LANGUAGES, loadSettings, saveSettings, send } from '../../lib/protocol.ts';
import { Primer } from './Primer.tsx';
import { StepTitle, titleFocus } from './StepTitle.tsx';

export type Step = 'languages' | 'choose' | 'check' | 'result' | 'beginner' | 'done';

const errorText = (e: unknown) => t('onboarding.error', { message: e instanceof Error ? e.message : String(e) });

/** The step from the page address: `?step=check` or `?step=beginner`. */
export function initialStep(search: string = globalThis.location?.search ?? ''): Step {
  const step = new URLSearchParams(search).get('step');
  return step === 'check' ? 'choose' : step === 'beginner' ? 'beginner' : 'languages';
}

function StepHeader({ step }: { step: Step }) {
  useT();
  const index = step === 'languages' ? 0 : step === 'choose' || step === 'check' || step === 'beginner' ? 1 : 2;
  return (
    <ol className="steps" aria-label={t('onboarding.steps')}>
      {STEPS.map((name, i) => (
        <li key={name} aria-current={i === index ? 'step' : undefined} data-done={i < index || step === 'done' || undefined}>
          {t(name)}
        </li>
      ))}
    </ol>
  );
}

// ---------------------------------------------------------------- languages

function Languages({ lang, onLang, onNext }: { lang: string; onLang: (lang: string) => void; onNext: () => void }) {
  useT();
  return (
    <section className="panel" aria-labelledby="languages-title">
      <StepTitle id="languages-title">{t('onboarding.pageTitle')}</StepTitle>
      <p className="muted">{t('onboarding.welcome')}</p>
      <div className="setting-list">
        <Field className="setting-row target-language">
          <FieldLabel>{t('onboarding.targetLabel')}</FieldLabel>
          <Select value={lang} onValueChange={(v) => v && onLang(String(v))}>
            <SelectTrigger aria-label={t('onboarding.targetLabel')}>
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
        </Field>
        <TierNote lang={lang} className="tier-note section-note" />
        <GlossLanguageSetting />
      </div>
      <div className="actions">
        <Button data-variant="solid" onClick={onNext}>
          {t('onboarding.next')}
        </Button>
      </div>
    </section>
  );
}

function Choose({ onCheck, onBeginner, onSkip }: { onCheck: () => void; onBeginner: () => void; onSkip: () => void }) {
  useT();
  return (
    <section className="panel" aria-labelledby="choose-title">
      <StepTitle id="choose-title">{t('onboarding.checkTitle')}</StepTitle>
      <p>{t('onboarding.checkIntro')}</p>
      <div className="actions">
        <Button data-variant="solid" onClick={onCheck}>
          {t('onboarding.checkStart')}
        </Button>
        <Button onClick={onBeginner}>{t('onboarding.beginnerChoice')}</Button>
        <Button data-variant="ghost" onClick={onSkip}>
          {t('onboarding.skipStep')}
        </Button>
      </div>
      <p className="muted">{t('onboarding.beginnerChoiceHint')}</p>
    </section>
  );
}

// -------------------------------------------------------------------- check

/** Offers the language's dictionary when it is missing, and follows the download. */
function PackNeeded({ lang, onReady }: { lang: string; onReady: () => void }) {
  useT();
  const [info, setInfo] = useState<PackInfo>();
  const [failed, setFailed] = useState(false);
  const state = info?.install.state;
  useEffect(() => {
    if (state !== 'downloading' && state !== 'verifying') return;
    const timer = setInterval(() => {
      void callModule<PackInfo>({ type: 'packs:info', lang }).then((next) => {
        setInfo(next);
        if (next.source !== 'none') onReady();
        if (next.install.state === 'failed') setFailed(true);
      }, () => {});
    }, 700);
    return () => clearInterval(timer);
  }, [state, lang, onReady]);
  const busy = state === 'downloading' || state === 'verifying';
  const percent = info?.install.total ? Math.round((100 * info.install.received) / info.install.total) : undefined;
  return (
    <div className="pack-needed">
      <p role="status">
        {busy
          ? percent === undefined
            ? t('onboarding.downloading')
            : t('onboarding.downloadingPercent', { percent: formatPercent(percent / 100) })
          : failed
            ? t('onboarding.downloadFailed')
            : t('onboarding.noPack')}
      </p>
      {/* Stays (disabled) while the download runs, so keyboard focus is not lost. */}
      <Button
        data-variant="solid"
        disabled={busy}
        focusableWhenDisabled
        onClick={() =>
          // The permission request must come first in the click.
          void requestPackAccess().then(async (granted) => {
            if (!granted) return;
            setFailed(false);
            setInfo(await callModule<PackInfo>({ type: 'packs:install', lang }));
          })
        }
      >
        {t('onboarding.downloadPack')}
      </Button>
    </div>
  );
}

function Check({ lang, onDone, onSkip, seed }: { lang: string; onDone: (estimate: Estimate) => void; onSkip: () => void; seed?: number }) {
  useT();
  const [pool, setPool] = useState<TestPool | 'noPack' | Error>();
  const test = useRef<AdaptiveTest>(undefined);
  const [item, setItem] = useState<TestItem>();
  const [count, setCount] = useState(0);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    setPool(undefined);
    prepareCheck(lang, seed).then(
      (result) => {
        if (!live) return;
        if (result.state === 'noPack') return setPool('noPack');
        test.current = new AdaptiveTest(result.pool, { seed: seed ?? Date.now() });
        setPool(result.pool);
        setItem(test.current.next());
        setCount(0);
      },
      (e: unknown) => live && setPool(e instanceof Error ? e : new Error(String(e))),
    );
    return () => {
      live = false;
    };
  }, [lang, seed, attempt]);

  const answer = useCallback(
    (yes: boolean) => {
      const run = test.current;
      if (!run || !item) return;
      run.answer(yes);
      setCount(run.answered.length);
      const next = run.next();
      if (next) setItem(next);
      else onDone(run.estimate());
    },
    [item, onDone],
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
      const key = event.key.toLowerCase();
      // Y for yes, and J for "ja" on German keyboards (the German text names J).
      if (key === 'arrowright' || key === 'y' || key === 'j') answer(true);
      else if (key === 'arrowleft' || key === 'n') answer(false);
      else return;
      event.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [answer]);

  if (pool === 'noPack') return <PackNeeded lang={lang} onReady={() => setAttempt((a) => a + 1)} />;
  if (pool instanceof Error) return <p role="alert">{errorText(pool)}</p>;
  if (!pool || !item || !test.current)
    return (
      <p className="muted" role="status">
        {t('onboarding.preparing')}
      </p>
    );
  const total = test.current.length;
  return (
    <section className="panel check" aria-labelledby="check-title">
      <StepTitle id="check-title" className="visually-hidden">
        {t('onboarding.checkTitle')}
      </StepTitle>
      <Progress className="progress" value={count} max={total} aria-label={t('onboarding.checkTitle')} getValueLabel={() => t('onboarding.progress', { n: count + 1, total })}>
        <ProgressTrack>
          <ProgressIndicator />
        </ProgressTrack>
      </Progress>
      <p className="muted" aria-hidden="true">
        {t('onboarding.progress', { n: count + 1, total })}
      </p>
      <p className="test-word" lang={lang} aria-live="polite">
        {item.text}
      </p>
      <div className="actions answer">
        <Button data-variant="solid" onClick={() => answer(true)}>
          {t('onboarding.know')}
        </Button>
        <Button onClick={() => answer(false)}>{t('onboarding.dontKnow')}</Button>
      </div>
      <p className="muted keys">
        <Rich text={t('onboarding.keysHint')} tags={KBD} />
      </p>
      <div className="actions">
        {count >= 20 && (
          <Button data-variant="ghost" onClick={() => onDone(test.current!.estimate())}>
            {t('onboarding.stopEarly')}
          </Button>
        )}
        <Button data-variant="ghost" onClick={onSkip}>
          {t('onboarding.skipStep')}
        </Button>
      </div>
    </section>
  );
}

// ------------------------------------------------------------------- result

function Result({ lang, estimate, onBeginner, onDone }: { lang: string; estimate: Estimate; onBeginner: () => void; onDone: () => void }) {
  useT();
  const [seeding, setSeeding] = useState<SeedOutcome | 'busy' | Error>('busy');
  useEffect(() => {
    let live = true;
    setSeeding('busy');
    // An unreliable result (many made-up words accepted) changes nothing the learner already has.
    (estimate.reliable ? seedFromCheck(lang, estimate.seedRank, estimate.bands) : Promise.resolve<SeedOutcome>({ seeded: 0, kept: 0, unseeded: 0, at: 0 }))
      .then(async (outcome) => {
        await updateOnboarding((s) => ({
          ...s,
          results: { ...s.results, [lang]: { at: Date.now(), known: estimate.known, rounded: estimate.rounded, coverage: estimate.coverage, seedRank: estimate.seedRank, reliable: estimate.reliable } },
        }));
        if (live) setSeeding(outcome);
      })
      .catch((e: unknown) => live && setSeeding(e instanceof Error ? e : new Error(String(e))));
    return () => {
      live = false;
    };
  }, [lang, estimate]);
  const search = suggestedSearch(lang, estimate.known);
  const beginner = estimate.known < BEGINNER_BELOW;
  return (
    <section className="panel" aria-labelledby="result-title">
      <StepTitle id="result-title">{t('onboarding.resultTitle')}</StepTitle>
      <p className="result-figure">{t('onboarding.resultKnown', { known: formatNumber(estimate.rounded) })}</p>
      <p>{t('onboarding.resultCoverage', { percent: formatPercent(Math.round(estimate.coverage * 100) / 100) })}</p>
      {!estimate.reliable && <p role="note">{t('onboarding.resultUnreliable')}</p>}
      <p className="muted">{t('onboarding.resultRough')}</p>
      <p className="muted" role="status">
        {seeding === 'busy' ? t('onboarding.seeding') : seeding instanceof Error ? errorText(seeding) : seeding.seeded ? t('onboarding.seeded', { count: seeding.seeded }) : ''}
      </p>
      <h3>{t('onboarding.suggestionTitle')}</h3>
      {beginner && <p>{t('onboarding.suggestionBeginner')}</p>}
      <div className="actions">
        {beginner && (
          <Button data-variant="solid" onClick={onBeginner}>
            {t('onboarding.beginnerChoice')}
          </Button>
        )}
        {search && (
          <Button data-variant={beginner ? undefined : 'solid'} render={<a href={search} target="_blank" rel="noreferrer" />}>
            {t('onboarding.suggestionSearch')}
          </Button>
        )}
        <Button data-variant="ghost" onClick={onDone}>
          {t('onboarding.finish')}
        </Button>
      </div>
      {search && <p className="muted">{t('onboarding.suggestionSearchHint')}</p>}
    </section>
  );
}

function Done() {
  useT();
  return (
    <section className="panel" aria-labelledby="done-title">
      <StepTitle id="done-title">{t('onboarding.doneTitle')}</StepTitle>
      <p>{t('onboarding.doneText')}</p>
      <div className="actions">
        <Button data-variant="solid" onClick={() => void send({ type: 'openReviews' }).catch(() => {})}>
          {t('onboarding.deckOpen')}
        </Button>
      </div>
    </section>
  );
}

// --------------------------------------------------------------------- page

export function Onboarding({ seed }: { seed?: number } = {}) {
  useT();
  const [step, showStep] = useState<Step>(() => initialStep());
  const setStep = useCallback((next: Step) => {
    titleFocus.pending = true;
    showStep(next);
  }, []);
  const [lang, setLang] = useState<string>();
  const [estimate, setEstimate] = useState<Estimate>();

  useEffect(() => {
    document.title = t('onboarding.documentTitle');
  });

  useEffect(() => {
    const fromUrl = new URLSearchParams(globalThis.location?.search ?? '').get('lang');
    void loadSettings().then((s) => setLang(fromUrl && LANGUAGES.some((l) => l.code === fromUrl) ? fromUrl : s.targetLang));
  }, []);

  const finish = useCallback(
    (skipped = false) => {
      void updateOnboarding((s) => ({ ...s, finishedAt: Date.now(), skipped: skipped || undefined }));
      setStep('done');
    },
    [setStep],
  );

  const chooseLang = (code: string) => {
    setLang(code);
    void saveSettings({ targetLang: code });
  };

  const languagesDone = () => {
    // The translation line follows the learner's own language too (one choice, two uses).
    void loadGlossSettings().then((g) => saveSettings({ nativeLang: ownLanguage(g) })).catch(() => {});
    setStep('choose');
  };

  if (!lang) return <main className="onboarding" aria-busy="true" />;
  return (
    <main className="onboarding">
      <header>
        <h1>mitaii</h1>
        {step !== 'done' && (
          <Button data-variant="ghost" className="skip-all" onClick={() => finish(true)}>
            {t('onboarding.skipAll')}
          </Button>
        )}
      </header>
      <StepHeader step={step} />
      {step === 'languages' && <Languages lang={lang} onLang={chooseLang} onNext={languagesDone} />}
      {step === 'choose' && <Choose onCheck={() => setStep('check')} onBeginner={() => setStep('beginner')} onSkip={() => finish(true)} />}
      {step === 'check' && (
        <Check
          lang={lang}
          seed={seed}
          onDone={(e) => {
            setEstimate(e);
            setStep('result');
          }}
          onSkip={() => finish()}
        />
      )}
      {step === 'result' && estimate && <Result lang={lang} estimate={estimate} onBeginner={() => setStep('beginner')} onDone={() => finish()} />}
      {step === 'beginner' && <Primer lang={lang} onDone={() => finish()} />}
      {step === 'done' && <Done />}
    </main>
  );
}
