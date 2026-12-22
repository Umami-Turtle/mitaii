/**
 * OUT-01 (W64): "Write a sentence with a word" at the end of a session. One quiet line until it is
 * opened. With AI help on, the sentence is corrected when the learner asks; without it, only whether
 * the word is there is said, and nothing is counted.
 */
import { Button } from '@ui-sdk/react/button';
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from '@ui-sdk/react/collapsible';
import { Field, FieldLabel } from '@ui-sdk/react/field';
import { Input } from '@ui-sdk/react/input';
import { SegmentedControl, SegmentedControlIndicator, SegmentedControlItem } from '@ui-sdk/react/segmented-control';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { unavailableText } from '../../lib/ai/chat-view.ts';
import { callAi } from '../../lib/ai/client.ts';
import { MAX_SENTENCE, type SentenceCheck } from '../../lib/ai/sentence.ts';
import { useT } from '../../lib/i18n/react.tsx';
import { send } from '../../lib/protocol.ts';
import { hasWord, type PractisedWord } from '../../lib/review/sentence.ts';

type Outcome = { check: SentenceCheck; counted: boolean } | { found: boolean } | { problem: string };

export function WriteSentence({ words }: { words: PractisedWord[] }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState(words[0]?.key ?? '');
  const [text, setText] = useState('');
  const [ai, setAi] = useState<boolean>();
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>();
  /** A word counts once, however many sentences are written with it now. */
  const counted = useRef(new Set<string>());
  /** The question on screen; an answer to an earlier one is dropped. */
  const asked = useRef(0);
  useEffect(() => {
    if (open && ai === undefined) void callAi({ type: 'ai:status' }).then((s) => setAi(s.enabled && !s.problem), () => setAi(false));
  }, [open, ai]);

  const word = words.find((w) => w.key === key) ?? words[0];
  if (!word) return null;
  const clear = () => {
    asked.current++;
    setBusy(false);
    setOutcome(undefined);
  };
  const check = async (event: FormEvent) => {
    event.preventDefault();
    const sentence = text.trim();
    if (!sentence || busy || ai === undefined) return;
    const id = ++asked.current;
    setBusy(true);
    setOutcome(undefined);
    let next: Outcome;
    try {
      if (ai) {
        const answer = await callAi({ type: 'ai:checkSentence', lang: word.lang, word: word.headword, meaning: word.gloss, sentence });
        if (answer.state === 'ok') {
          const counts = answer.wordRight && !counted.current.has(word.key);
          if (counts) {
            counted.current.add(word.key);
            await send({ type: 'exposures', lang: word.lang, keys: [word.key] });
          }
          next = { check: answer, counted: counts };
        } else next = { problem: unavailableText(answer) };
      } else {
        const { lines } = await send({ type: 'analyze', lang: word.lang, lines: [sentence] });
        next = { found: hasWord(lines[0] ?? [], word.key) };
      }
    } catch (e) {
      next = { problem: e instanceof Error ? e.message : String(e) };
    }
    if (id !== asked.current) return;
    setOutcome(next);
    setBusy(false);
  };

  return (
    <Collapsible className="write-sentence" open={open} onOpenChange={setOpen}>
      <CollapsibleTrigger>{t('practice.write.title')}</CollapsibleTrigger>
      <CollapsiblePanel>
        {words.length > 1 && (
          <SegmentedControl
            value={word.key}
            onValueChange={(v) => {
              if (!v) return;
              setKey(v);
              clear();
            }}
            aria-label={t('practice.write.word')}
          >
            <SegmentedControlIndicator />
            {words.map((w) => (
              <SegmentedControlItem key={w.key} value={w.key} lang={w.lang}>
                {w.headword}
              </SegmentedControlItem>
            ))}
          </SegmentedControl>
        )}
        <form className="typed-form" onSubmit={(e) => void check(e)}>
          <Field name="sentence">
            <FieldLabel>
              {t('practice.write.label')} <span lang={word.lang}>{word.headword}</span>
              {word.gloss && <span className="muted"> {word.gloss}</span>}
            </FieldLabel>
            <Input
              className="typed-input"
              lang={word.lang}
              value={text}
              maxLength={MAX_SENTENCE}
              autoComplete="off"
              onValueChange={(v) => {
                setText(String(v));
                clear();
              }}
            />
          </Field>
          <Button type="submit" data-variant="solid" disabled={busy || ai === undefined || !text.trim()} focusableWhenDisabled>
            {busy ? t('practice.write.checking') : ai ? t('practice.write.checkAi') : t('practice.write.check')}
          </Button>
        </form>
        {ai === false && <p className="muted">{t('practice.write.noAi')}</p>}
        <div role="status">
          {outcome && 'problem' in outcome && <p>{outcome.problem}</p>}
          {outcome && 'found' in outcome && <p>{t(outcome.found ? 'practice.write.found' : 'practice.write.notFound')}</p>}
          {outcome && 'check' in outcome && (
            <div className="write-check">
              <p>
                <span className="ai-tag">{t('ai.label')}</span> {t(outcome.check.correct ? (outcome.check.wordRight ? 'practice.write.right' : 'practice.write.otherUse') : outcome.check.wordRight ? 'practice.write.wordRight' : 'practice.write.wrong')}
              </p>
              {!outcome.check.correct && (
                <p className="write-corrected" lang={word.lang}>
                  {outcome.check.corrected}
                </p>
              )}
              {outcome.check.note && <p>{outcome.check.note}</p>}
              {outcome.counted && <p className="muted">{t('practice.write.counted')}</p>}
            </div>
          )}
        </div>
      </CollapsiblePanel>
    </Collapsible>
  );
}
