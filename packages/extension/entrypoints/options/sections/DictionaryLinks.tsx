/**
 * W45 (DICT-20): Settings → Dictionaries → "Look up elsewhere": the links to other dictionaries shown in
 * the word panel and on the dictionary page. Add, edit, reorder and remove them; `{word}` and
 * `{reading}` in an address stand for the word and its reading (lib/dictionaries/links.ts).
 */
import { Button } from '@ui-sdk/react/button';
import { Field, FieldDescription, FieldLabel } from '@ui-sdk/react/field';
import { Input } from '@ui-sdk/react/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@ui-sdk/react/select';
import { useEffect, useRef, useState } from 'react';
import { ALL_LANGUAGES, linkName, loadLinks, moveLink, newLinkId, resetLinks, saveLinks, validLinkUrl, watchLinks, type LinkOut } from '../../../lib/dictionaries/links.ts';
import { languageName } from '../../../lib/i18n/format.ts';
import { useT } from '../../../lib/i18n/react.tsx';
import { LANGUAGES } from '../../../lib/protocol.ts';

const PLACEHOLDERS = { word: '{word}', reading: '{reading}' };

interface Draft {
  /** The link being edited, or undefined for a new one. */
  id?: string;
  name: string;
  url: string;
  lang: string;
}

export function DictionaryLinks() {
  const t = useT();
  const [links, setLinks] = useState<LinkOut[]>();
  const [draft, setDraft] = useState<Draft>();
  const [problem, setProblem] = useState('');
  const [status, setStatus] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    void loadLinks().then(setLinks);
    return watchLinks(setLinks);
  }, []);

  const store = async (next: LinkOut[], message = '') => {
    setLinks(next);
    await saveLinks(next);
    setStatus(message);
  };
  const langLabel = (code: string) => (code === ALL_LANGUAGES ? t('dictLinks.allLanguages') : languageName(code));

  const save = () => {
    if (!draft || !links) return;
    const original = draft.id ? links.find((l) => l.id === draft.id) : undefined;
    // A built-in link without a name of its own ("Pictures") keeps following the interface language.
    const name = original && !original.name && draft.name.trim() === linkName(original) ? '' : draft.name.trim();
    if (!name && !(original && !original.name)) return setProblem(t('dictLinks.needName'));
    if (!validLinkUrl(draft.url)) return setProblem(t('dictLinks.badAddress', PLACEHOLDERS));
    const link: LinkOut = { id: draft.id ?? newLinkId(), name, url: draft.url.trim(), lang: draft.lang };
    void store(original ? links.map((l) => (l.id === link.id ? link : l)) : [...links, link]);
    setDraft(undefined);
    setProblem('');
  };

  if (!links) return null;
  return (
    <section className="dictionary-links" aria-labelledby="dictionary-links-title">
      <h3 id="dictionary-links-title" ref={heading} tabIndex={-1}>
        {t('dictLinks.title')}
      </h3>
      <p className="section-note">{t('dictLinks.note', PLACEHOLDERS)}</p>
      <ol className="link-list" aria-label={t('dictLinks.list')}>
        {links.map((link, i) => {
          const name = linkName(link);
          return (
            <li key={link.id} className="link-row" data-link={link.id}>
              <span className="link-text">
                <span className="link-name">{name}</span>
                <span className="muted link-lang">{langLabel(link.lang)}</span>
                <span className="muted link-url">{link.url}</span>
              </span>
              <span className="link-buttons">
                <Button data-variant="ghost" disabled={i === 0} aria-label={t('dictLinks.moveUp', { name })} onClick={() => void store(moveLink(links, link.id, -1))}>
                  ↑
                </Button>
                <Button data-variant="ghost" disabled={i === links.length - 1} aria-label={t('dictLinks.moveDown', { name })} onClick={() => void store(moveLink(links, link.id, 1))}>
                  ↓
                </Button>
                <Button
                  data-variant="ghost"
                  aria-label={t('dictLinks.editLabel', { name })}
                  onClick={() => {
                    setDraft({ id: link.id, name, url: link.url, lang: link.lang });
                    setProblem('');
                  }}
                >
                  {t('dictLinks.edit')}
                </Button>
                <Button
                  data-variant="ghost"
                  aria-label={t('dictLinks.removeLabel', { name })}
                  onClick={() => {
                    void store(
                      links.filter((l) => l.id !== link.id),
                      t('dictLinks.removed', { name }),
                    );
                    heading.current?.focus();
                  }}
                >
                  {t('dictLinks.remove')}
                </Button>
              </span>
            </li>
          );
        })}
      </ol>

      {draft ? (
        <div className="link-form" role="group" aria-labelledby="link-form-title">
          <h4 id="link-form-title">{draft.id ? t('dictLinks.editing', { name: draft.name || t('dictLinks.adding') }) : t('dictLinks.adding')}</h4>
          <Field>
            <FieldLabel>{t('dictLinks.name')}</FieldLabel>
            <Input value={draft.name} onValueChange={(name: string) => setDraft({ ...draft, name })} autoComplete="off" autoFocus />
          </Field>
          <Field>
            <FieldLabel>{t('dictLinks.address')}</FieldLabel>
            <Input value={draft.url} onValueChange={(url: string) => setDraft({ ...draft, url })} placeholder="https://example.com/search?q={word}" spellCheck={false} autoComplete="off" type="url" />
            <FieldDescription>{t('dictLinks.note', PLACEHOLDERS)}</FieldDescription>
          </Field>
          <Field className="setting-row">
            <FieldLabel>{t('dictLinks.language')}</FieldLabel>
            <Select value={draft.lang} onValueChange={(v) => v && setDraft({ ...draft, lang: String(v) })}>
              <SelectTrigger aria-label={t('dictLinks.language')}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL_LANGUAGES}>{t('dictLinks.allLanguages')}</SelectItem>
                {LANGUAGES.map((l) => (
                  <SelectItem key={l.code} value={l.code}>
                    {languageName(l.code)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          {problem && (
            <p className="section-note error" role="alert">
              {problem}
            </p>
          )}
          <div className="link-form-buttons">
            <Button data-variant="solid" onClick={save}>
              {t('dictLinks.save')}
            </Button>
            <Button
              onClick={() => {
                setDraft(undefined);
                setProblem('');
              }}
            >
              {t('dictLinks.cancel')}
            </Button>
          </div>
        </div>
      ) : (
        <div className="link-form-buttons">
          <Button onClick={() => setDraft({ name: '', url: '', lang: ALL_LANGUAGES })}>{t('dictLinks.add')}</Button>
          <Button
            data-variant="ghost"
            onClick={() =>
              void resetLinks().then(async () => {
                setLinks(await loadLinks());
                setStatus(t('dictLinks.wasReset'));
              })
            }
          >
            {t('dictLinks.reset')}
          </Button>
        </div>
      )}
      <p className="visually-hidden" role="status" aria-live="polite">
        {status}
      </p>
    </section>
  );
}
