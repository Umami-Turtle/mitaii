/**
 * OUT-02 (W72): the daily journal, `write.html`: three sentences about the day with a few words in
 * learning, corrected when the learner asks (AI help), and what they wrote before, the retellings of
 * episodes (OUT-03, written on the after-watching page) among them. In the language being learned.
 */
import { Button } from '@ui-sdk/react/button';
import { useCallback, useEffect, useRef, useState } from 'react';
import { callAi } from '../../lib/ai/client.ts';
import { useAiOn } from '../../lib/ai/PrepareText.tsx';
import type { Writing } from '../../lib/ai/writing.ts';
import { Correction, WritingBox } from '../../lib/ai/WritingBox.tsx';
import { formatDate, languageName } from '../../lib/i18n/format.ts';
import { useT } from '../../lib/i18n/react.tsx';
import { loadSettings } from '../../lib/protocol.ts';

/** "2026-12-22" as a date in the interface language. */
const dayName = (day: string) => formatDate(new Date(`${day}T12:00:00`).getTime(), { dateStyle: 'full' });

function Entry({ writing, onRemove }: { writing: Writing; onRemove: () => void }) {
  const t = useT();
  const day = dayName(writing.day);
  // A correction stays with the text it was made for; text changed after it stands alone.
  const check = writing.check?.text === writing.text.trim() ? writing.check : undefined;
  return (
    <li>
      <div className="write-entry-head">
        <h3>
          {day}
          {writing.title && <span className="muted"> {t('aiWriting.journal.retold', { title: writing.title })}</span>}
        </h3>
        <Button data-variant="ghost" aria-label={t('aiWriting.journal.removeName', { day })} onClick={onRemove}>
          {t('aiWriting.journal.remove')}
        </Button>
      </div>
      <p className="own" lang={writing.lang}>
        {writing.text}
      </p>
      {check && <Correction check={check} lang={writing.lang} />}
    </li>
  );
}

export function JournalPage() {
  const t = useT();
  const ai = useAiOn();
  const [today, setToday] = useState<Writing | null>();
  const [entries, setEntries] = useState<Writing[]>([]);
  const [removed, setRemoved] = useState<Writing>();
  const undo = useRef<HTMLButtonElement>(null);

  const load = useCallback(async () => {
    const { targetLang: lang } = await loadSettings();
    const entry = await callAi({ type: 'ai:writing', lang });
    setEntries(await callAi({ type: 'ai:writings', lang }));
    setToday(entry);
  }, []);
  useEffect(() => {
    document.title = `${t('aiWriting.journal.pageTitle')} · mitaii`;
    load().catch(() => setToday(null));
  }, [load, t]);
  // the button pressed went with its entry: the focus goes to Undo
  useEffect(() => {
    if (removed) undo.current?.focus();
  }, [removed]);

  const remove = async (writing: Writing) => {
    await callAi({ type: 'ai:saveWriting', writing: { ...writing, text: '' } });
    setEntries((all) => all.filter((w) => w.key !== writing.key));
    setRemoved(writing);
  };
  const putBack = async () => {
    if (!removed) return;
    await callAi({ type: 'ai:saveWriting', writing: removed });
    setRemoved(undefined);
    if (today) setEntries(await callAi({ type: 'ai:writings', lang: today.lang }));
  };

  const earlier = entries.filter((w) => w.key !== today?.key);
  return (
    <main className="write-page">
      <header className="write-head">
        <h1>{t('aiWriting.journal.pageTitle')}</h1>
        {today && <span className="muted">{languageName(today.lang)}</span>}
      </header>
      {today === null && <p role="status">{t('aiWriting.journal.failed')}</p>}
      {today && (
        <section aria-labelledby="today-title">
          <div className="write-head">
            <h2 id="today-title">{t('aiWriting.journal.today')}</h2>
            <span className="muted">{dayName(today.day)}</span>
          </div>
          <WritingBox key={today.key} writing={today} label={t('aiWriting.journal.label')} ai={ai} />
        </section>
      )}
      {today && (
        <section aria-labelledby="earlier-title">
          <h2 id="earlier-title">{t('aiWriting.journal.earlier')}</h2>
          {removed && (
            <p className="write-removed" role="status">
              {t('aiWriting.journal.removed')}
              <Button ref={undo} onClick={() => void putBack()}>
                {t('aiWriting.undo')}
              </Button>
            </p>
          )}
          {!earlier.length && !removed && <p className="muted">{t('aiWriting.journal.none')}</p>}
          <ol className="write-entries">
            {earlier.map((w) => (
              <Entry key={w.key} writing={w} onRemove={() => void remove(w)} />
            ))}
          </ol>
        </section>
      )}
    </main>
  );
}
