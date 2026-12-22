/**
 * OUT-02 and OUT-03 (W72): a text the learner writes with a few words they are learning, kept as they
 * type. With AI help on it is corrected when they ask, each mistake explained in a few words; a word
 * used well counts as met once more, as a sentence of one's own does (OUT-01). Without AI help the text
 * is kept all the same, and only whether the words are in it is said.
 */
import { Button } from '@ui-sdk/react/button';
import { Field, FieldLabel } from '@ui-sdk/react/field';
import { Textarea } from '@ui-sdk/react/textarea';
import { useEffect, useRef, useState } from 'react';
import { useT } from '../i18n/react.tsx';
import { send } from '../protocol.ts';
import { hasWord } from '../review/sentence.ts';
import { unavailableText } from './chat-view.ts';
import { callAi } from './client.ts';
import { AiTag, messageOf } from './parts.tsx';
import { MAX_WRITING, type Writing, type WritingCheck } from './writing.ts';

const SAVE_MS = 600;

/** A correction with its notes. */
export function Correction({ check, lang }: { check: WritingCheck; lang: string }) {
  const t = useT();
  return (
    <>
      <p>
        <AiTag /> {t(check.correct ? 'aiWriting.writing.right' : 'aiWriting.writing.corrected')}
      </p>
      {!check.correct && (
        <p className="writing-corrected" lang={lang}>
          {check.corrected}
        </p>
      )}
      {check.notes.length > 0 && (
        <ul className="writing-notes">
          {check.notes.map((n, i) => (
            <li key={i}>
              {n.wrote && <del lang={lang}>{n.wrote}</del>} {n.better && <ins lang={lang}>{n.better}</ins>} {n.why}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

export function WritingBox({ writing, label, ai, onChange }: { writing: Writing; label: string; ai: boolean; onChange?: (writing: Writing) => void }) {
  const t = useT();
  const [entry, setEntry] = useState(writing);
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<{ text: string; keys: string[] }>();
  const [status, setStatus] = useState('');
  const current = useRef(writing);
  const timer = useRef(0);
  const changed = useRef(onChange);
  changed.current = onChange;

  const keep = (next: Writing) => {
    current.current = next;
    setEntry(next);
  };
  const saveNow = () => {
    if (!timer.current) return;
    clearTimeout(timer.current);
    timer.current = 0;
    const saved = current.current;
    void callAi({ type: 'ai:saveWriting', writing: saved }).then(() => changed.current?.(saved), (e) => setStatus(messageOf(e)));
  };
  useEffect(() => {
    // (closing the tab right after the last key)
    const leave = () => document.visibilityState === 'hidden' && saveNow();
    document.addEventListener('visibilitychange', leave);
    return () => {
      document.removeEventListener('visibilitychange', leave);
      saveNow();
    };
  }, []);

  const text = entry.text.trim();
  const task = `writing:${entry.key}`;
  const check = async () => {
    if (busy) return void callAi({ type: 'ai:stop', task });
    if (!text) return;
    clearTimeout(timer.current);
    timer.current = 0;
    setBusy(true);
    setStatus('');
    try {
      if (ai) {
        const answer = await callAi({ type: 'ai:checkWriting', writing: current.current });
        if (answer.state === 'ok') {
          // What was typed while waiting is on screen and saved by itself; the answer brings the rest.
          keep({ ...answer.writing, text: current.current.text });
          changed.current?.(answer.writing);
          if (answer.count.length) {
            await send({ type: 'exposures', lang: entry.lang, keys: answer.count });
            setStatus(t('aiWriting.writing.counted', { count: answer.count.length }));
          }
        } else setStatus(unavailableText(answer));
      } else {
        await callAi({ type: 'ai:saveWriting', writing: current.current });
        changed.current?.(current.current);
        const { lines } = await send({ type: 'analyze', lang: entry.lang, lines: text.split(/\n+/) });
        const keys = entry.words.filter((w) => lines.some((tokens) => hasWord(tokens, w.key))).map((w) => w.key);
        setFound({ text, keys });
        if (!keys.length) setStatus(t('aiWriting.writing.noneFound'));
      }
    } catch (e) {
      setStatus(messageOf(e));
    } finally {
      setBusy(false);
    }
  };

  // A correction belongs to the text it was made for.
  const shown = entry.check?.text === text ? entry.check : undefined;
  const here = found?.text === text ? found.keys : [];
  return (
    <div className="writing-box">
      <Field name="writing">
        <FieldLabel>{label}</FieldLabel>
        <Textarea
          lang={entry.lang}
          value={entry.text}
          rows={4}
          autoResize
          maxLength={MAX_WRITING}
          onValueChange={(value: string) => {
            setStatus('');
            keep({ ...current.current, text: value });
            clearTimeout(timer.current);
            timer.current = window.setTimeout(saveNow, SAVE_MS);
          }}
          onBlur={saveNow}
        />
      </Field>
      {entry.words.length > 0 && (
        <div>
          <p className="muted">{t(entry.kind === 'retell' ? 'aiWriting.writing.lookedUp' : 'aiWriting.writing.words')}</p>
          <ul className="writing-words">
            {entry.words.map((w) => (
              <li key={w.key} data-used={shown?.right.includes(w.key) || undefined}>
                <b lang={entry.lang}>{w.headword}</b>
                {w.gloss && <span className="muted">{w.gloss}</span>}
                {shown?.right.includes(w.key) ? <span className="ok">✓ {t('aiWriting.writing.used')}</span> : here.includes(w.key) && <span className="ok">✓ {t('aiWriting.writing.found')}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="row-buttons">
        {(ai || entry.words.length > 0) && (
          <Button data-variant="solid" disabled={!busy && !text} focusableWhenDisabled onClick={() => void check()}>
            {busy ? t('aiWriting.stop') : t(ai ? 'aiWriting.writing.check' : 'aiWriting.writing.checkLocal')}
          </Button>
        )}
        <span className="muted">{t(ai ? 'aiWriting.writing.sends' : 'aiWriting.writing.noAi')}</span>
      </div>
      <div className="writing-check" role="status">
        {busy && <p className="muted">{t('aiWriting.writing.checking')}</p>}
        {shown && <Correction check={shown} lang={entry.lang} />}
        {status && <p>{status}</p>}
      </div>
    </div>
  );
}
