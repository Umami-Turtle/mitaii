/**
 * W72: AI help on the after-watching page: a recap at the learner's level (AI-13), a chat about the episode
 * with a tutor (AI-11), and a retelling in the learner's own words, corrected (OUT-03). Three closed
 * lines until one is opened, and nothing at all while AI help is off. Nothing is sent before a button is
 * pressed that says what goes where and about what it costs.
 */
import { Button } from '@ui-sdk/react/button';
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from '@ui-sdk/react/collapsible';
import { Field, FieldLabel } from '@ui-sdk/react/field';
import { Input } from '@ui-sdk/react/input';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useT } from '../i18n/react.tsx';
import { spendWarning, unavailableText } from './chat-view.ts';
import { callAi } from './client.ts';
import { AiTag, costText, Levelled, messageOf, useCost } from './parts.tsx';
import { useAiOn } from './PrepareText.tsx';
import type { ChatTurn } from './types.ts';
import { MAX_MESSAGE, type LevelledText, type Writing } from './writing.ts';
import { WritingBox } from './WritingBox.tsx';

/** Its content is there from the first opening on, and stays (a half-written message is kept). */
function Part({ title, name, children }: { title: string; name: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [opened, setOpened] = useState(false);
  return (
    <Collapsible
      open={open}
      onOpenChange={(o: boolean) => {
        setOpen(o);
        if (o) setOpened(true);
      }}
      data-part={name}
    >
      <CollapsibleTrigger className="scene-more-trigger">{title}</CollapsibleTrigger>
      <CollapsiblePanel>{opened && <div className="ai-part">{children}</div>}</CollapsiblePanel>
    </Collapsible>
  );
}

function Recap({ episode, lang }: { episode: string; lang: string }) {
  const t = useT();
  const [recap, setRecap] = useState<LevelledText>();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const asked = useRef(false);
  const { estimate, problem } = useCost({ type: 'ai:recap', episode }, !recap);
  useEffect(() => {
    void callAi({ type: 'ai:recap', episode, cachedOnly: true }).then((a) => a.state === 'ok' && setRecap(a.recap), () => {});
  }, [episode]);
  useEffect(() => {
    // the button pressed is gone: the focus goes to the text it brought
    if (recap && asked.current) box.current?.focus();
  }, [recap]);

  const write = async () => {
    if (busy) return void callAi({ type: 'ai:stop', task: `recap:${episode}` });
    asked.current = true;
    setBusy(true);
    setStatus(t('aiWriting.recap.writing'));
    try {
      const a = await callAi({ type: 'ai:recap', episode });
      setStatus(a.state === 'ok' || a.state === 'none' ? '' : unavailableText(a));
      if (a.state === 'ok') setRecap(a.recap);
    } catch (e) {
      setStatus(messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  if (recap)
    return (
      <div ref={box} tabIndex={-1} className="ai-levelled">
        <p>
          <AiTag />
        </p>
        <Levelled lang={lang} value={recap} />
      </div>
    );
  return (
    <>
      <div className="row-buttons">
        <Button disabled={!busy && (!estimate || Boolean(problem))} focusableWhenDisabled onClick={() => void write()}>
          {t(busy ? 'aiWriting.stop' : 'aiWriting.recap.button')}
        </Button>
        {estimate && !problem && <span className="muted">{t('aiWriting.recap.sends', { count: estimate.lines, model: estimate.model, cost: costText(estimate) })}</span>}
      </div>
      <p role="status">{status || problem}</p>
    </>
  );
}

function Tutor({ episode, lang }: { episode: string; lang: string }) {
  const t = useT();
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [removed, setRemoved] = useState<ChatTurn[]>();
  const [text, setText] = useState('');
  const [waiting, setWaiting] = useState<string>();
  const [status, setStatus] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const { estimate, problem } = useCost({ type: 'ai:tutor', episode, message: '' });
  useEffect(() => {
    void callAi({ type: 'ai:tutorThread', episode }).then((a) => setTurns(a.turns), () => {});
  }, [episode]);

  const ask = async (event: FormEvent) => {
    event.preventDefault();
    if (waiting !== undefined) return void callAi({ type: 'ai:stop', task: `tutor:${episode}` });
    const message = text.trim();
    if (!message) return;
    setWaiting(message);
    setText('');
    setStatus('');
    setRemoved(undefined);
    try {
      const a = await callAi({ type: 'ai:tutor', episode, message });
      if (a.state === 'ok') {
        setTurns(a.turns);
        setStatus(spendWarning(a.spend));
      } else {
        setStatus(unavailableText(a));
        setText(message);
      }
    } catch (e) {
      setStatus(messageOf(e));
      setText(message);
    } finally {
      setWaiting(undefined);
    }
  };
  const replace = async (next: ChatTurn[], before?: ChatTurn[]) => {
    await callAi({ type: 'ai:tutorThread', episode, turns: next }).catch((e) => setStatus(messageOf(e)));
    setTurns(next);
    setRemoved(before);
    setStatus(before ? t('aiWriting.tutor.cleared') : '');
    input.current?.focus();
  };

  return (
    <>
      {(turns.length > 0 || waiting !== undefined) && (
        <ol className="ai-talk" aria-live="polite">
          {turns.map((turn) => [
            <li key={`q${turn.at}`} data-from="learner">
              <span className="who">{t('aiWriting.tutor.you')}</span>
              <p>{turn.q}</p>
              {turn.fix && (
                <p className="fix">
                  <AiTag /> {t('aiWriting.tutor.fix')} <span lang={lang}>{turn.fix}</span>
                </p>
              )}
            </li>,
            <li key={`a${turn.at}`} data-from="tutor">
              <span className="who">{t('aiWriting.tutor.tutor')}</span>
              <p lang={lang}>{turn.a}</p>
            </li>,
          ])}
          {waiting !== undefined && (
            <li data-from="learner">
              <span className="who">{t('aiWriting.tutor.you')}</span>
              <p>{waiting}</p>
            </li>
          )}
        </ol>
      )}
      <form className="ai-ask" onSubmit={(e) => void ask(e)}>
        <Field name="message">
          <FieldLabel>{t('aiWriting.tutor.label')}</FieldLabel>
          <Input ref={input} value={text} maxLength={MAX_MESSAGE} autoComplete="off" onValueChange={(v) => setText(String(v))} />
        </Field>
        <Button type="submit" data-variant="solid" disabled={waiting === undefined && (!text.trim() || Boolean(problem))} focusableWhenDisabled>
          {t(waiting === undefined ? 'aiWriting.tutor.send' : 'aiWriting.stop')}
        </Button>
      </form>
      <div className="row-buttons">
        <p role="status">{waiting === undefined ? status || problem : t('aiWriting.tutor.waiting')}</p>
        {removed && <Button onClick={() => void replace(removed)}>{t('aiWriting.undo')}</Button>}
        {turns.length > 0 && waiting === undefined && (
          <Button data-variant="ghost" onClick={() => void replace([], turns)}>
            {t('aiWriting.tutor.clear')}
          </Button>
        )}
      </div>
      {estimate && <p className="muted">{t('aiWriting.tutor.sends', { model: estimate.model, cost: costText(estimate) })}</p>}
    </>
  );
}

function Retell({ episode, lang }: { episode: string; lang: string }) {
  const t = useT();
  const [writing, setWriting] = useState<Writing | null>();
  useEffect(() => {
    void callAi({ type: 'ai:writing', lang, episode }).then(setWriting, () => setWriting(null));
  }, [episode, lang]);
  if (writing === null) return <p role="status">{t('aiWriting.noEpisode')}</p>;
  return writing ? <WritingBox writing={writing} label={t('aiWriting.retell.label')} ai /> : null;
}

export function AfterWatching({ episode, lang }: { episode: string; lang: string }) {
  const t = useT();
  const on = useAiOn();
  if (!on) return null;
  return (
    <section aria-labelledby="ai-after-title" className="ai-after">
      <h2 id="ai-after-title">{t('aiWriting.after.title')}</h2>
      <Part title={t('aiWriting.recap.title')} name="recap">
        <Recap episode={episode} lang={lang} />
      </Part>
      <Part title={t('aiWriting.tutor.title')} name="tutor">
        <Tutor episode={episode} lang={lang} />
      </Part>
      <Part title={t('aiWriting.retell.title')} name="retell">
        <Retell episode={episode} lang={lang} />
      </Part>
    </section>
  );
}
