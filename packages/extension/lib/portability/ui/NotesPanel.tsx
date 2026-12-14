/** The learner's notes and tags on words (KNOW-23): search, filter by tag, edit, delete. */
import { Button } from '@ui-sdk/react/button';
import { Field, FieldLabel } from '@ui-sdk/react/field';
import { Input } from '@ui-sdk/react/input';
import { Textarea } from '@ui-sdk/react/textarea';
import { useCallback, useEffect, useState } from 'react';
import { deleteNote, searchNotes, setNote, tagCounts, type Note } from '../notes-db.ts';
import { languageName } from '../../i18n/format.ts';
import { useT } from '../../i18n/react.tsx';
import { T } from '../strings.ts';
import { Choice, ConfirmButton, Panel } from './common.tsx';

const ANY = 'any';

export function NotesPanel({ version = 0 }: { version?: number }) {
  useT();
  const [query, setQuery] = useState('');
  const [tag, setTag] = useState(ANY);
  const [notes, setNotes] = useState<Note[]>();
  const [tags, setTags] = useState<{ tag: string; count: number }[]>([]);

  const refresh = useCallback(async () => {
    const [found, all] = await Promise.all([searchNotes({ query, tag: tag === ANY ? undefined : tag }), tagCounts()]);
    setNotes(found);
    setTags(all);
  }, [query, tag]);
  useEffect(() => {
    void refresh();
  }, [refresh, version]);

  return (
    <Panel title={T.notesTitle} hint={T.notesHint}>
      <div className="data-row">
        <Field className="data-field">
          <FieldLabel>{T.notesSearch}</FieldLabel>
          <Input type="search" value={query} onValueChange={setQuery} />
        </Field>
        {tags.length > 0 && <Choice label={T.notesTag} value={tag} options={[{ value: ANY, label: T.notesAllTags }, ...tags.map((t) => ({ value: t.tag, label: `${t.tag} (${t.count})` }))]} onChange={setTag} />}
      </div>
      {notes && notes.length === 0 && <p className="muted">{query || tag !== ANY ? T.notesNoMatch : T.notesNone}</p>}
      {notes && notes.length > 0 && (
        <ul className="data-list" aria-label={T.notesTitle}>
          {notes.map((n) => (
            <NoteRow key={`${n.lang}\t${n.key}`} note={n} onChange={refresh} />
          ))}
        </ul>
      )}
    </Panel>
  );
}

function NoteRow({ note, onChange }: { note: Note; onChange: () => void }) {
  useT();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(note.text);
  const [tags, setTags] = useState(note.tags.join(', '));
  const word = note.word ?? note.key.split('|')[0]!;
  const language = languageName(note.lang);

  const save = async () => {
    await setNote({ lang: note.lang, key: note.key, text, tags: tags.split(',') });
    setEditing(false);
    onChange();
  };

  return (
    <li className="data-note">
      <div className="data-note-body">
        <strong lang={note.lang}>{word}</strong> <span className="muted">· {language}</span>
        {editing ? (
          <div className="data-note-edit">
            <Field className="data-field">
              <FieldLabel>{T.noteText}</FieldLabel>
              <Textarea rows={3} value={text} onValueChange={setText} />
            </Field>
            <Field className="data-field">
              <FieldLabel>{T.noteTags}</FieldLabel>
              <Input value={tags} onValueChange={setTags} />
            </Field>
          </div>
        ) : (
          <>
            {note.text && <p className="data-note-text">{note.text}</p>}
            {note.tags.length > 0 && (
              <p className="data-tags">
                {note.tags.map((t) => (
                  <span key={t} className="data-tag">
                    {t}
                  </span>
                ))}
              </p>
            )}
          </>
        )}
      </div>
      <div className="data-actions">
        {editing ? (
          <>
            <Button data-variant="solid" onClick={() => void save()}>
              {T.save}
            </Button>
            <Button data-variant="ghost" onClick={() => setEditing(false)}>
              {T.cancel}
            </Button>
          </>
        ) : (
          <>
            <Button data-variant="ghost" aria-label={T.noteAction(T.edit, word)} onClick={() => setEditing(true)}>
              {T.edit}
            </Button>
            <ConfirmButton label={T.delete} name={T.noteAction(T.delete, word)} title={T.deleteNoteTitle(word)} body={T.deleteNoteBody} confirmLabel={T.delete} onConfirm={() => void deleteNote(note.lang, note.key).then(onChange)} />
          </>
        )}
      </div>
    </li>
  );
}
