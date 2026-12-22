/**
 * W54: Settings → Knowing words. Sentence inference (KNOW-08) with its recent guesses, each of which
 * can be taken back (principle 8); dots on due words (SRS-15); reviewing due words where they are
 * met (SRS-16); the exposure nudge (SRS-17, stored with the review settings); and tidying the word
 * history (KNOW-26).
 */
import { Button } from '@ui-sdk/react/button';
import { Field, FieldDescription, FieldLabel } from '@ui-sdk/react/field';
import { Switch, SwitchThumb } from '@ui-sdk/react/switch';
import { useCallback, useEffect, useState } from 'react';
import { formatDate, formatList, formatNumber } from '../../../lib/i18n/format.ts';
import { useT } from '../../../lib/i18n/react.tsx';
import type { CompactionResult } from '../../../lib/knowledge/compact.ts';
import type { Inference } from '../../../lib/knowledge/inference.ts';
import { compactKnowledge, lastKnowledgeCompaction, loadInferences, withdrawInference } from '../../../lib/knowledge/messages.ts';
import { loadKnowingSettings, saveKnowingSettings, type KnowingSettings } from '../../../lib/knowledge/settings.ts';
import { wordOf } from '../../../lib/knowledge/watch.ts';
import { loadReviewSettings, saveReviewSettings } from '../../../lib/review/settings.ts';

function Toggle({ label, hint, checked, onChange }: { label: string; hint: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <Field className="setting-row">
      <div className="setting-text">
        <FieldLabel>{label}</FieldLabel>
        <FieldDescription>{hint}</FieldDescription>
      </div>
      <Switch checked={checked} onCheckedChange={onChange}>
        <SwitchThumb />
      </Switch>
    </Field>
  );
}

const WORD = '\u0001';
const LIST = '\u0002';

/** The guess sentence with the learned-language words marked with their language. */
export function guessText(text: string, word: string, words: string[], lang: string) {
  return text.split(new RegExp(`(${WORD}|${LIST}\\d+${LIST})`)).map((part, i) => {
    if (part === WORD) return <span key={i} lang={lang}>{word}</span>;
    const m = part.startsWith(LIST) ? Number(part.slice(1, -1)) : NaN;
    return Number.isNaN(m) ? part : <span key={i} lang={lang}>{words[m]}</span>;
  });
}

function Guesses() {
  const t = useT();
  const [list, setList] = useState<Inference[]>();
  const reload = useCallback(() => void loadInferences(undefined, 20).then(setList, () => setList([])), []);
  useEffect(reload, [reload]);
  if (!list) return null;
  const open = list.some((i) => !i.withdrawn);
  return (
    <section className="knowing-guesses" aria-labelledby="knowing-guesses-title">
      <h3 id="knowing-guesses-title">{t('knowingPages.settings.guesses')}</h3>
      {list.length === 0 ? (
        <p className="section-note">{t('knowingPages.settings.noGuesses')}</p>
      ) : (
        <ul className="knowing-guess-list">
          {list.map((g) => {
            const word = wordOf(g.lookedUp);
            const words = g.words.map((w) => wordOf(w.key));
            return (
              <li key={g.id} data-withdrawn={g.withdrawn ? 'true' : undefined}>
                <span>
                  {guessText(t('knowingPages.settings.guess', { count: words.length, word: WORD, words: formatList(words.map((_, i) => `${LIST}${i}${LIST}`)) }), word, words, g.lang)}
                  <small>{formatDate(g.at)}</small>
                </span>
                {g.withdrawn ? (
                  <small>{t('knowingPages.settings.takenBack')}</small>
                ) : (
                  <Button data-variant="ghost" aria-label={t('knowingPages.settings.takeBackNamed', { word })} onClick={() => void withdrawInference(g.id).then(reload)}>
                    {t('knowingPages.settings.takeBack')}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {open && (
        <div className="actions">
          <Button data-variant="ghost" onClick={() => void withdrawInference().then(reload)}>
            {t('knowingPages.settings.takeAllBack')}
          </Button>
        </div>
      )}
    </section>
  );
}

function History() {
  const t = useT();
  const [last, setLast] = useState<CompactionResult | null>();
  const [busy, setBusy] = useState(false);
  useEffect(() => void lastKnowledgeCompaction().then(setLast, () => setLast(null)), []);
  const tidy = () => {
    setBusy(true);
    void compactKnowledge()
      .then(setLast)
      .finally(() => setBusy(false));
  };
  return (
    <Field className="setting-row">
      <div className="setting-text">
        <FieldLabel>{t('knowingPages.settings.history')}</FieldLabel>
        <FieldDescription>{t('knowingPages.settings.historyHint')}</FieldDescription>
        <p className="section-note" aria-live="polite">
          {busy
            ? t('knowingPages.settings.tidying')
            : last
              ? t('knowingPages.settings.tidied', { date: formatDate(last.at), before: formatNumber(last.eventsBefore), after: formatNumber(last.eventsAfter) })
              : last === null
                ? t('knowingPages.settings.notTidied')
                : ''}
        </p>
      </div>
      <Button data-variant="ghost" disabled={busy} onClick={tidy}>
        {t('knowingPages.settings.tidyNow')}
      </Button>
    </Field>
  );
}

export function KnowingSection() {
  const t = useT();
  const [settings, setSettings] = useState<KnowingSettings>();
  const [nudge, setNudge] = useState<boolean>();
  useEffect(() => {
    void loadKnowingSettings().then(setSettings);
    void loadReviewSettings().then((r) => setNudge(r.exposureNudge));
  }, []);
  if (!settings || nudge === undefined) return null;
  const save = (patch: Partial<KnowingSettings>) => void saveKnowingSettings(patch).then(setSettings);
  return (
    <div className="knowing">
      <p className="section-note">{t('knowingPages.settings.intro')}</p>
      <div className="setting-list">
        <Toggle label={t('knowingPages.settings.inference')} hint={t('knowingPages.settings.inferenceHint')} checked={settings.sentenceInference} onChange={(sentenceInference) => save({ sentenceInference })} />
        <Toggle label={t('knowingPages.settings.dueDots')} hint={t('knowingPages.settings.dueDotsHint')} checked={settings.dueDots} onChange={(dueDots) => save({ dueDots })} />
        <Toggle label={t('knowingPages.settings.wildReview')} hint={t('knowingPages.settings.wildReviewHint')} checked={settings.wildReview} onChange={(wildReview) => save({ wildReview })} />
        <Toggle
          label={t('knowingPages.settings.nudge')}
          hint={t('knowingPages.settings.nudgeHint')}
          checked={nudge}
          onChange={(exposureNudge) => void saveReviewSettings({ exposureNudge }).then((r) => setNudge(r.exposureNudge))}
        />
        <Toggle label={t('lensPages.setting')} hint={t('lensPages.settingHint')} checked={settings.grammarLens} onChange={(grammarLens) => save({ grammarLens })} />{/* W73 (KNOW-17) */}
        <History />
      </div>
      <Guesses />
    </div>
  );
}
