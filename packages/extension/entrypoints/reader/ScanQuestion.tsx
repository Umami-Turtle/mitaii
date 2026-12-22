/**
 * W65 (READ-24): a book whose pages are pictures is opened on the manga page. Its language is asked
 * for first (a scan seldom says it), with the best guess already chosen, so Enter is enough.
 */
import { Button } from '@ui-sdk/react/button';
import { Field, FieldLabel } from '@ui-sdk/react/field';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@ui-sdk/react/select';
import { useState } from 'react';
import { languageName } from '../../lib/i18n/format.ts';
import { useT } from '../../lib/i18n/react.tsx';
import { volumeLanguages } from '../../lib/manga/languages.ts';
import type { ScanFacts } from '../../lib/manga/scanned.ts';
import { SettingSwitch } from './tools.tsx';

export function ScanQuestion({ facts, busy, onOpen, onCancel }: { facts: ScanFacts; busy: boolean; onOpen: (choice: { lang: string; comic: boolean }) => void; onCancel: () => void }) {
  const t = useT();
  const [lang, setLang] = useState(facts.lang);
  const [comic, setComic] = useState(facts.comic);
  return (
    <form
      className="scan-question"
      aria-labelledby="scan-heading"
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy) onOpen({ lang, comic });
      }}
    >
      <h2 id="scan-heading">{t('readMore.scan.heading', { title: facts.title })}</h2>
      <p className="muted">{t('readMore.scan.intro')}</p>
      <Field>
        <FieldLabel>{t('readMore.scan.language')}</FieldLabel>
        <Select value={lang} onValueChange={(v) => v && setLang(String(v))} disabled={busy}>
          <SelectTrigger>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {volumeLanguages(facts.lang).map((code) => (
              <SelectItem key={code} value={code}>
                {languageName(code)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <SettingSwitch label={t('readMore.scan.comic')} hint={t('readMore.scan.comicHint')} checked={comic} onChange={setComic} />
      <div className="row-buttons">
        <Button type="submit" data-variant="solid" disabled={busy} focusableWhenDisabled autoFocus>
          {t('readMore.scan.open')}
        </Button>
        <Button onClick={onCancel} disabled={busy}>
          {t('readMore.scan.cancel')}
        </Button>
        {busy && (
          <span role="status" className="muted">
            {t('readMore.scan.opening')}
          </span>
        )}
      </div>
    </form>
  );
}
