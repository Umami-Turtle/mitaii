/** Importing an Anki deck (ONB-04): choose a file, check decks and fields, bring it in. */
import { Button } from '@ui-sdk/react/button';
import { Checkbox, CheckboxIndicator } from '@ui-sdk/react/checkbox';
import { FileInput, FileInputDropzone, FileInputTrigger } from '@ui-sdk/react/file-input';
import { useMemo, useState } from 'react';
import { guessLanguage } from '../../language-guess.ts';
import { LANGUAGES } from '../../protocol.ts';
import { readApkg, type AnkiCollection, type AnkiNotetype } from '../apkg-read.ts';
import { writeImport, type AnkiImportResult } from '../anki-import.ts';
import { deckCounts, guessMapping, noteValues, planImport, ROLES, wordsToResolve, type NotetypeMapping, type Role } from '../anki-map.ts';
import { plainText } from '../anki-text.ts';
import { takeBackup } from '../backups.ts';
import { analyzeInBackground, pageScheduler, soundLength } from '../page-services.ts';
import { t } from '../../i18n/index.ts';
import { useT } from '../../i18n/react.tsx';
import { T } from '../strings.ts';
import { callReviews } from '../../review/messages.ts';
import { resolveKeys } from '../words.ts';
import { Choice, fileBytes, LanguageChoice, TaskStatus, useTask } from './common.tsx';

const ANKI_FILES = ['.apkg', '.colpkg', '.anki2', '.anki21', '.anki21b'];
const NONE = 'none';
const roleLabel = (role: Role) => t(`data.role.${role}`);

interface Outcome {
  result: AnkiImportResult;
  noKey: string[];
  empty: number;
}

/** `onDone` runs after anything was written (a backup was taken, too). */
export function AnkiImport({ defaultLang, onDone }: { defaultLang: string; onDone?: () => void }) {
  useT();
  const task = useTask();
  const [collection, setCollection] = useState<AnkiCollection>();
  const [lang, setLang] = useState(defaultLang);
  const [decks, setDecks] = useState<Set<number>>(new Set());
  const [mappings, setMappings] = useState<Map<number, NotetypeMapping>>(new Map());
  const [outcome, setOutcome] = useState<Outcome>();

  const deckList = useMemo(() => (collection ? deckCounts(collection) : []), [collection]);
  /** Note types with notes in the chosen decks, and those notes. */
  const used = useMemo(() => {
    if (!collection) return [];
    const noteDecks = new Map<number, Set<number>>();
    for (const c of collection.cards) noteDecks.set(c.noteId, (noteDecks.get(c.noteId) ?? new Set()).add(c.odid || c.deckId));
    const chosen = collection.notes.filter((n) => [...(noteDecks.get(n.id) ?? [])].some((d) => decks.has(d)));
    return [...collection.notetypes.values()]
      .map((nt) => ({ notetype: nt, notes: chosen.filter((n) => n.notetypeId === nt.id) }))
      .filter((u) => u.notes.length > 0);
  }, [collection, decks]);
  const importable = used.reduce((n, u) => n + (mappings.get(u.notetype.id)?.kind === 'skip' ? 0 : u.notes.length), 0);

  const open = (file: File) =>
    void task.run(async () => {
      setOutcome(undefined);
      setCollection(undefined);
      task.setStatus(T.ankiReading);
      const col = await readApkg(await fileBytes(file));
      const guess = guessLanguage(col.notes.slice(0, 300).map((n) => plainText(n.fields.slice(0, 2).join(' '))).join('\n'));
      if (guess && LANGUAGES.some((l) => l.code === guess)) setLang(guess);
      setDecks(new Set(deckCounts(col).map((d) => d.id)));
      setMappings(new Map([...col.notetypes.values()].map((nt) => [nt.id, guessMapping(nt, col.notes)])));
      setCollection(col);
      task.setStatus(T.ankiSummary(col.notes.length, col.cards.length, col.revlog.length, col.mediaNames.length));
    });

  const bringIn = () =>
    void task.run(async () => {
      if (!collection) return;
      task.setStatus(T.stepWords, 0);
      const keys = await resolveKeys(lang, wordsToResolve(collection, mappings, decks), analyzeInBackground, (done, total) => task.setStatus(T.stepWords, done / total));
      const plan = planImport(collection, { lang, mappings, keys, replay: await pageScheduler(), now: Date.now(), decks });
      task.setStatus(T.stepBackup);
      await takeBackup('before-import');
      task.setStatus(T.stepCards, 0);
      const result = await writeImport(plan, collection, { lang, soundLength: (bytes) => soundLength(bytes), onProgress: (done, total) => task.setStatus(T.stepCards, done / total) });
      void callReviews({ type: 'reviews:changed' }).catch(() => {}); // the toolbar's due count
      const byId = new Map(collection.notes.map((n) => [n.id, n]));
      const noKey = plan.skipped
        .filter((s) => s.reason === 'noKey')
        .map((s) => {
          const note = byId.get(s.noteId)!;
          return noteValues(note, mappings.get(note.notetypeId)!).word;
        });
      setOutcome({ result, noKey, empty: plan.skipped.filter((s) => s.reason === 'empty').length });
      onDone?.();
      setCollection(undefined);
      task.setStatus(undefined);
    });

  const setMapping = (id: number, change: (m: NotetypeMapping) => NotetypeMapping) => setMappings((all) => new Map(all).set(id, change(all.get(id) ?? { kind: 'word', fields: {} })));

  return (
    <div className="data-block">
      <h4>{T.ankiTitle}</h4>
      <p className="section-note">{T.ankiHint}</p>
      <FileInput accept={ANKI_FILES} disabled={task.busy} onValueChange={(files) => files[0] && open(files[0])}>
        <FileInputDropzone className="data-drop">
          <span className="muted">{T.ankiDrop}</span>
          <FileInputTrigger>{T.ankiChoose}</FileInputTrigger>
        </FileInputDropzone>
      </FileInput>
      <TaskStatus task={task} />

      {collection && !task.busy && (
        <div className="data-setup">
          <LanguageChoice value={lang} onChange={setLang} />
          {deckList.length > 1 && (
            <fieldset className="data-decks">
              <legend>{T.decks}</legend>
              {deckList.map((d) => (
                <label key={d.id} className="data-check">
                  <Checkbox checked={decks.has(d.id)} onCheckedChange={(on) => setDecks((s) => { const next = new Set(s); if (on) next.add(d.id); else next.delete(d.id); return next; })}>
                    <CheckboxIndicator>✓</CheckboxIndicator>
                  </Checkbox>
                  {d.name} <span className="muted">({T.number(d.notes)})</span>
                </label>
              ))}
            </fieldset>
          )}
          {used.map(({ notetype, notes }) => (
            <NotetypeSetup key={notetype.id} notetype={notetype} count={notes.length} mapping={mappings.get(notetype.id)!} onChange={(change) => setMapping(notetype.id, change)} sample={notes.slice(0, 3).map((n) => noteValues(n, mappings.get(notetype.id)!))} />
          ))}
          <Button data-variant="solid" disabled={!importable} onClick={bringIn}>
            {T.ankiImport(importable)}
          </Button>
        </div>
      )}

      {outcome && (
        <div className="data-result" role="status">
          <p>{T.ankiDone(outcome.result.added, outcome.result.existing, outcome.result.reviews, outcome.result.pictures, outcome.result.sounds)}</p>
          <p>{T.knowledgeDone(outcome.result.knowledge.changed, outcome.result.knowledge.unchanged)}</p>
          {outcome.noKey.length > 0 && (
            <details>
              <summary>{T.skippedNoKey(outcome.noKey.length)}</summary>
              <p className="data-words">{outcome.noKey.slice(0, 200).join(', ')}</p>
            </details>
          )}
          {outcome.empty > 0 && <p className="muted">{T.skippedEmpty(outcome.empty)}</p>}
          <p className="muted">{T.undoHint}</p>
        </div>
      )}
    </div>
  );
}

function NotetypeSetup({ notetype, count, mapping, onChange, sample }: {
  notetype: AnkiNotetype;
  count: number;
  mapping: NotetypeMapping;
  onChange: (change: (m: NotetypeMapping) => NotetypeMapping) => void;
  sample: ReturnType<typeof noteValues>[];
}) {
  useT();
  const fieldOptions = [{ value: NONE, label: T.noField }, ...notetype.fields.map((name, i) => ({ value: String(i), label: name }))];
  const roles: Role[] = mapping.kind === 'sentence' ? ROLES.filter((r) => r !== 'word' && r !== 'reading' && r !== 'meaning') : [...ROLES];
  return (
    <fieldset className="data-notetype">
      <legend>{T.noteType(notetype.name, count)}</legend>
      <Choice
        label={T.noteKind}
        value={mapping.kind}
        options={[{ value: 'word', label: T.kindWord }, { value: 'sentence', label: T.kindSentence }, { value: 'skip', label: T.kindSkip }]}
        onChange={(kind) => onChange((m) => ({ ...m, kind }))}
      />
      {mapping.kind !== 'skip' && (
        <>
          <div className="data-mapping">
            {roles.map((role) => (
              <Choice
                key={role}
                label={roleLabel(role)}
                value={mapping.fields[role] === undefined ? NONE : String(mapping.fields[role])}
                options={fieldOptions}
                onChange={(value) =>
                  onChange((m) => {
                    const fields = { ...m.fields };
                    if (value === NONE) delete fields[role];
                    else fields[role] = Number(value);
                    return { ...m, fields };
                  })
                }
              />
            ))}
          </div>
          <table className="data-preview" aria-label={T.preview}>
            <caption>{T.preview}</caption>
            <thead>
              <tr>
                {(mapping.kind === 'word' ? (['word', 'reading', 'meaning', 'sentence'] as const) : (['sentence', 'translation'] as const)).map((r) => (
                  <th key={r}>{roleLabel(r)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {sample.map((v, i) => (
                <tr key={i}>
                  {mapping.kind === 'word' ? (
                    <>
                      <td>{v.word}</td>
                      <td>{v.reading}</td>
                      <td>{v.meaning}</td>
                      <td>{v.sentence}</td>
                    </>
                  ) : (
                    <>
                      <td>{v.sentence ?? v.word}</td>
                      <td>{v.translation}</td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </fieldset>
  );
}
