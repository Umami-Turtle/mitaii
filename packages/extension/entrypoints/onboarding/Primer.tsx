/**
 * The beginner path (ONB-03): a script primer for the language and the starter deck (SRS-28).
 */
import { Button } from '@ui-sdk/react/button';
import { Field, FieldLabel } from '@ui-sdk/react/field';
import { SegmentedControl, SegmentedControlIndicator, SegmentedControlItem } from '@ui-sdk/react/segmented-control';
import { Tabs, TabsList, TabsPanel, TabsTab } from '@ui-sdk/react/tabs';
import { useEffect, useMemo, useState } from 'react';
import { addStarter, type StarterResult } from '../../lib/onboarding/messages.ts';
import {
  GERMAN_NOTES,
  GERMAN_SOUNDS,
  hasVoice,
  KANA_NOTES,
  KANA_TABLE,
  kanaQuestion,
  PINYIN_NOTES,
  speak,
  TONE_DRILL,
  TONES,
  type KanaQuestion,
} from '../../lib/onboarding/primer.ts';
import { STARTER_DEFAULT, STARTER_SIZES } from '../../lib/onboarding/starter.ts';
import { t } from '../../lib/i18n/index.ts';
import { useT } from '../../lib/i18n/react.tsx';
import { seededRandom } from '../../lib/onboarding/vocab-test.ts';
import { send } from '../../lib/protocol.ts';
import { StepTitle } from './StepTitle.tsx';
import { BuiltInVoiceNote } from '../../lib/tts/BuiltInVoiceNote.tsx';
import { formatNumber } from '../../lib/i18n/format.ts';

/** Voices load asynchronously in some browsers. */
function useVoice(lang: string): boolean {
  const [ok, setOk] = useState(() => hasVoice(lang));
  useEffect(() => {
    const synth = globalThis.speechSynthesis;
    if (!synth) return;
    const update = () => setOk(hasVoice(lang));
    update();
    synth.addEventListener?.('voiceschanged', update);
    return () => synth.removeEventListener?.('voiceschanged', update);
  }, [lang]);
  return ok;
}

function VoiceNote({ lang }: { lang: string }) {
  useT();
  const voice = useVoice(lang);
  return voice ? <p className="muted">{t('primer.synthesised')}</p> : <BuiltInVoiceNote lang={lang} />;
}

// ----------------------------------------------------------------- Japanese

function KanaTable({ script }: { script: 'hiragana' | 'katakana' }) {
  return (
    <table className="kana-table" lang="ja">
      <caption className="visually-hidden" lang="en">
        {script === 'hiragana' ? 'Hiragana' : 'Katakana'}
      </caption>
      <tbody>
        {KANA_TABLE.map((row, r) => (
          <tr key={r}>
            {row.map((cell, c) => (
              <td key={c}>
                {cell && (
                  <>
                    <span className="kana">{cell[script]}</span>
                    <span className="romaji" lang="ja-Latn">
                      {cell.romaji}
                    </span>
                  </>
                )}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function KanaQuiz({ script }: { script: 'hiragana' | 'katakana' }) {
  useT();
  const random = useMemo(() => seededRandom(Date.now()), []);
  const [question, setQuestion] = useState<KanaQuestion>(() => kanaQuestion(script, random));
  const [feedback, setFeedback] = useState<string>();
  const [score, setScore] = useState({ right: 0, asked: 0 });
  useEffect(() => setQuestion(kanaQuestion(script, random)), [script, random]);
  const choose = (choice: string) => {
    const right = choice === question.answer;
    setScore((s) => ({ right: s.right + (right ? 1 : 0), asked: s.asked + 1 }));
    setFeedback(right ? t('primer.right') : t('primer.wrong', { answer: question.answer }));
    setQuestion(kanaQuestion(script, random));
  };
  return (
    <div className="quiz" role="group" aria-labelledby="kana-quiz-title">
      <h4 id="kana-quiz-title">{t('primer.ja.check')}</h4>
      <p className="muted">{t('primer.ja.which')}</p>
      <p className="quiz-char" lang="ja">
        {question.char}
      </p>
      <div className="actions">
        {question.choices.map((choice) => (
          <Button key={choice} lang="ja-Latn" onClick={() => choose(choice)}>
            {choice}
          </Button>
        ))}
      </div>
      <p role="status" className="muted">
        {feedback ? `${feedback} ${t('primer.score', { right: score.right, asked: score.asked })}` : ''}
      </p>
    </div>
  );
}

function JapanesePrimer() {
  useT();
  const [script, setScript] = useState<'hiragana' | 'katakana'>('hiragana');
  return (
    <div className="primer">
      <h3>{t('primer.ja.title')}</h3>
      {KANA_NOTES.map((n) => (
        <p key={n}>{t(n)}</p>
      ))}
      <Tabs value={script} onValueChange={(v) => v && setScript(v as 'hiragana' | 'katakana')}>
        <TabsList aria-label={t('primer.ja.script')}>
          <TabsTab value="hiragana">Hiragana</TabsTab>
          <TabsTab value="katakana">Katakana</TabsTab>
        </TabsList>
        <TabsPanel value="hiragana">
          <KanaTable script="hiragana" />
        </TabsPanel>
        <TabsPanel value="katakana">
          <KanaTable script="katakana" />
        </TabsPanel>
      </Tabs>
      <KanaQuiz script={script} />
    </div>
  );
}

// ------------------------------------------------------------------ Chinese

function ToneDrill() {
  useT();
  const random = useMemo(() => seededRandom(Date.now()), []);
  const pickWord = () => TONE_DRILL[Math.floor(random() * TONE_DRILL.length)]!;
  const [word, setWord] = useState(pickWord);
  const [feedback, setFeedback] = useState<string>();
  const [score, setScore] = useState({ right: 0, asked: 0 });
  const answer = (tone: number) => {
    const right = tone === word.tone;
    setScore((s) => ({ right: s.right + (right ? 1 : 0), asked: s.asked + 1 }));
    setFeedback(right ? `${t('primer.right')} ${word.hanzi} ${word.pinyin}` : t('primer.zh.wrongTone', { word: `${word.hanzi} ${word.pinyin}`, n: word.tone }));
    setWord(pickWord());
  };
  return (
    <div className="quiz" role="group" aria-labelledby="tone-drill-title">
      <h4 id="tone-drill-title">{t('primer.zh.drill')}</h4>
      <div className="actions">
        <Button data-variant="solid" onClick={() => speak('zh', word.hanzi, undefined, word.pinyin)}>
          {t('primer.zh.play')}
        </Button>
        {[1, 2, 3, 4].map((n) => (
          <Button key={n} onClick={() => answer(n)}>
            {t('primer.zh.tone', { n })}
          </Button>
        ))}
      </div>
      <p role="status" className="muted">
        {feedback ? `${feedback} ${t('primer.score', { right: score.right, asked: score.asked })}` : ''}
      </p>
    </div>
  );
}

function ChinesePrimer() {
  useT();
  return (
    <div className="primer">
      <h3>{t('primer.zh.title')}</h3>
      {PINYIN_NOTES.map((n) => (
        <p key={n}>{t(n)}</p>
      ))}
      <VoiceNote lang="zh" />
      <ul className="sound-list">
        {TONES.map((tone) => (
          <li key={tone.tone}>
            <span className="sound-main" lang="zh">
              {tone.pinyin} {tone.hanzi}
            </span>
            <span>
              <strong>{t(tone.name)}</strong>
              {t('common.separator')}
              {t(tone.meaning)}. {t(tone.how)}
            </span>
            <Button data-variant="ghost" onClick={() => speak('zh', tone.hanzi, undefined, tone.pinyin)}>
              {t('primer.zh.hear', { pinyin: tone.pinyin })}
            </Button>
          </li>
        ))}
      </ul>
      <ToneDrill />
    </div>
  );
}

// ------------------------------------------------------------------- German

function GermanPrimer() {
  useT();
  return (
    <div className="primer">
      <h3>{t('primer.de.title')}</h3>
      {GERMAN_NOTES.map((n) => (
        <p key={n}>{t(n)}</p>
      ))}
      <VoiceNote lang="de" />
      <ul className="sound-list">
        {GERMAN_SOUNDS.map((s) => (
          <li key={s.sound}>
            {typeof s.letters === 'string' ? (
              <span className="sound-main" lang="de">
                {s.letters}
              </span>
            ) : (
              <span className="sound-main">{t(s.letters.key)}</span>
            )}
            <span>
              {t(s.sound)}{' '}
              <span lang="de">
                <strong>{s.example}</strong>
              </span>{' '}
              ({t(s.meaning)})
            </span>
            <Button data-variant="ghost" onClick={() => speak('de', s.example.replace(' · ', ', '))}>
              {t('primer.de.hear', { word: s.example })}
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ------------------------------------------------------------- starter deck

function StarterDeck({ lang }: { lang: string }) {
  useT();
  const [size, setSize] = useState<number>(STARTER_DEFAULT);
  const [state, setState] = useState<StarterResult | 'busy' | Error>();
  const add = async () => {
    setState('busy');
    try {
      setState(await addStarter(lang, size));
    } catch (e) {
      setState(e instanceof Error ? e : new Error(String(e)));
    }
  };
  return (
    <div className="starter">
      <h3>{t('onboarding.deckTitle')}</h3>
      <p>{t('onboarding.deckIntro')}</p>
      <Field className="setting-row">
        <FieldLabel>{t('onboarding.deckSize')}</FieldLabel>
        <SegmentedControl value={String(size)} onValueChange={(v) => v && setSize(Number(v))} aria-label={t('onboarding.deckSize')}>
          <SegmentedControlIndicator />
          {STARTER_SIZES.map((n) => (
            <SegmentedControlItem key={n} value={String(n)}>
              {formatNumber(n)}
            </SegmentedControlItem>
          ))}
        </SegmentedControl>
      </Field>
      <div className="actions">
        <Button data-variant="solid" onClick={add} disabled={state === 'busy'} focusableWhenDisabled>
          {state === 'busy' ? t('onboarding.deckAdding') : t('onboarding.deckAdd')}
        </Button>
        {state && state !== 'busy' && !(state instanceof Error) && (
          <Button onClick={() => void send({ type: 'openReviews' }).catch(() => {})}>{t('onboarding.deckOpen')}</Button>
        )}
      </div>
      <p role="status" className="muted">
        {state instanceof Error ? t('onboarding.error', { message: state.message }) : state && state !== 'busy' ? deckAdded(state) : ''}
      </p>
    </div>
  );
}

/** "300 cards added to your reviews. 2 words were left out…" */
export function deckAdded(result: StarterResult): string {
  const added = t('onboarding.deckAdded', { count: result.added });
  return result.skipped ? `${added} ${t('onboarding.deckSkipped', { count: result.skipped })}` : added;
}

export function Primer({ lang, onDone }: { lang: string; onDone: () => void }) {
  useT();
  return (
    <section className="panel" aria-labelledby="primer-title">
      <StepTitle id="primer-title">{t('onboarding.primerTitle')}</StepTitle>
      {lang === 'ja' && <JapanesePrimer />}
      {lang === 'zh' && <ChinesePrimer />}
      {lang === 'de' && <GermanPrimer />}
      <StarterDeck lang={lang} />
      <div className="actions">
        <Button data-variant="ghost" onClick={onDone}>
          {t('onboarding.finish')}
        </Button>
      </div>
    </section>
  );
}
