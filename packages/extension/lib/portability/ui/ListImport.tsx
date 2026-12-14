/** Importing a known-word list (ONB-05). */
import { Button } from '@ui-sdk/react/button';
import { Field, FieldLabel } from '@ui-sdk/react/field';
import { FileInput, FileInputDropzone, FileInputTrigger } from '@ui-sdk/react/file-input';
import { Textarea } from '@ui-sdk/react/textarea';
import { useMemo, useState } from 'react';
import { guessLanguage } from '../../language-guess.ts';
import { LANGUAGES } from '../../protocol.ts';
import { takeBackup } from '../backups.ts';
import { analyzeInBackground } from '../page-services.ts';
import { T } from '../strings.ts';
import { t } from '../../i18n/index.ts';
import { useT } from '../../i18n/react.tsx';
import { detectFormat, FORMAT_LABELS, parseList, type ListFormat, type ParsedList } from '../wordlists.ts';
import { applyStates, resolveKeys, wordId, type ApplyResult, type ImportState } from '../words.ts';
import { Choice, LanguageChoice, TaskStatus, useTask } from './common.tsx';

const LIST_FILES = ['.txt', '.csv', '.tsv', '.json'];

/** `onDone` runs after anything was written (a backup was taken, too). */
export function ListImport({ defaultLang, onDone }: { defaultLang: string; onDone?: () => void }) {
  useT();
  const task = useTask();
  const [source, setSource] = useState<{ name: string; text: string }>();
  const [format, setFormat] = useState<ListFormat>('text');
  const [fallback, setFallback] = useState<ImportState>('known');
  const [lang, setLang] = useState(defaultLang);
  const [outcome, setOutcome] = useState<{ applied: ApplyResult; unmatched: string[] }>();

  const parsed = useMemo((): ParsedList | { error: string } | undefined => {
    if (!source?.text.trim()) return undefined;
    try {
      return parseList(source.text, { name: source.name, format, fallback });
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e) };
    }
  }, [source, format, fallback]);
  const list = parsed && 'entries' in parsed ? parsed : undefined;
  const counts = useMemo(() => {
    const c = { known: 0, learning: 0, ignored: 0 };
    for (const e of list?.entries ?? []) c[e.state]++;
    return c;
  }, [list]);

  const use = (name: string, text: string) => {
    setOutcome(undefined);
    task.clear();
    setSource({ name, text });
    setFormat(detectFormat(name, text));
    const guess = guessLanguage(text);
    if (guess && LANGUAGES.some((l) => l.code === guess)) setLang(guess);
  };

  const bringIn = () =>
    void task.run(async () => {
      if (!list) return;
      task.setStatus(T.stepWords, 0);
      const keys = await resolveKeys(lang, list.entries, analyzeInBackground, (done, total) => task.setStatus(T.stepWords, done / total));
      const states = new Map<string, ImportState>();
      const unmatched: string[] = [];
      for (const entry of list.entries) {
        const key = keys.get(wordId(entry));
        if (!key) unmatched.push(entry.word);
        // The strongest state wins when two entries meet in one word ("ging" and "gehen").
        else if (!states.has(key) || entry.state === 'known') states.set(key, entry.state);
      }
      task.setStatus(T.stepBackup);
      await takeBackup('before-import');
      const applied = await applyStates(lang, states, `import:${list.format}`);
      setOutcome({ applied, unmatched });
      onDone?.();
      setSource(undefined);
      task.setStatus(undefined);
    });

  return (
    <div className="data-block">
      <h4>{T.listTitle}</h4>
      <p className="section-note">{T.listHint}</p>
      <FileInput accept={LIST_FILES} disabled={task.busy} onValueChange={(files) => files[0] && void files[0].text().then((text) => use(files[0]!.name, text))}>
        <FileInputDropzone className="data-drop">
          <span className="muted">{T.listDrop}</span>
          <FileInputTrigger>{T.listChoose}</FileInputTrigger>
        </FileInputDropzone>
      </FileInput>
      <Field className="data-field">
        <FieldLabel>{T.listPaste}</FieldLabel>
        <Textarea rows={3} disabled={task.busy} value={source?.name === '' ? source.text : ''} onValueChange={(text) => use('', text)} />
      </Field>

      {source && parsed && !task.busy && (
        <div className="data-setup">
          <div className="data-row">
            <Choice label={T.listFormat} value={format} options={(Object.keys(FORMAT_LABELS) as ListFormat[]).map((f) => ({ value: f, label: t(`data.format.${f}`) }))} onChange={setFormat} />
            <Choice label={T.listFallback} value={fallback} options={(['known', 'learning', 'ignored'] as const).map((s) => ({ value: s, label: T.state(s) }))} onChange={setFallback} />
            <LanguageChoice value={lang} onChange={setLang} />
          </div>
          {'error' in parsed ? (
            <p className="data-error" role="alert">{parsed.error}</p>
          ) : (
            <>
              <p>{T.listCounts(counts.known, counts.learning, counts.ignored, parsed.skipped)}</p>
              <p className="data-words muted">{parsed.entries.slice(0, 12).map((e) => e.word).join(', ')}{parsed.entries.length > 12 ? ', …' : ''}</p>
              <Button data-variant="solid" disabled={!parsed.entries.length} onClick={bringIn}>
                {T.listImport(parsed.entries.length)}
              </Button>
            </>
          )}
        </div>
      )}
      <TaskStatus task={task} />
      {outcome && (
        <div className="data-result" role="status">
          <p>{T.knowledgeDone(outcome.applied.changed, outcome.applied.unchanged)}</p>
          {outcome.unmatched.length > 0 && (
            <details>
              <summary>{T.listUnmatched(outcome.unmatched.length)}</summary>
              <p className="data-words">{outcome.unmatched.slice(0, 300).join(', ')}</p>
            </details>
          )}
          <p className="muted">{T.undoHint}</p>
        </div>
      )}
    </div>
  );
}
