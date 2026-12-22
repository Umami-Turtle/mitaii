/**
 * W75 (DICT-25): "Report a mistake", opened from the word panel for one dictionary entry. The learner says what
 * is wrong and what it should say; the page turns that into a correction (lib/dictionaries/report.ts), offers to
 * open it as a filled-in GitHub issue or to copy it, and links to the open dictionary the entry comes from.
 */
import type { Entry, PackSource } from '@mitaii/engine/view';
import { Button } from '@ui-sdk/react/button';
import { Field, FieldDescription, FieldLabel } from '@ui-sdk/react/field';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@ui-sdk/react/select';
import { Textarea } from '@ui-sdk/react/textarea';
import { useEffect, useState } from 'react';
import { complete, issueUrl, meaningsOf, REPORT_KINDS, reportText, upstreamOf, type Report, type ReportKind } from '../../lib/dictionaries/report.ts';
import { useT } from '../../lib/i18n/react.tsx';
import { callModule } from '../../lib/modules/types.ts';
import { send } from '../../lib/protocol.ts';

interface Credits {
  lang: string;
  version: string;
  sources: PackSource[];
}

export function ReportPage({ search = location.search }: { search?: string }) {
  const t = useT();
  const params = new URLSearchParams(search);
  const lang = params.get('lang') ?? '';
  const id = Number(params.get('id')) || 0;
  const [entry, setEntry] = useState<Entry | null>();
  const [pack, setPack] = useState<Credits>();
  const [kind, setKind] = useState<ReportKind>('meaning');
  const [which, setWhich] = useState(0);
  const [to, setTo] = useState('');
  const [why, setWhy] = useState('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    document.title = `${t('report.title')} · mitaii`;
  }, [t]);

  useEffect(() => {
    send({ type: 'entries', lang, ids: [id] }).then(
      ([found]) => {
        setEntry(found ?? null);
        if (found) setTo(meaningsOf(found)[0] ?? '');
      },
      () => setEntry(null),
    );
    void callModule<Credits[]>({ type: 'packs:sources' }).then((all) => setPack(all.find((p) => p.lang === lang)), () => {});
  }, [lang, id]);

  if (entry === undefined) return null;
  if (entry === null) {
    return (
      <main className="report-page">
        <h1>{t('report.title')}</h1>
        <p role="status">{t('report.noEntry')}</p>
      </main>
    );
  }

  const meanings = meaningsOf(entry);
  const now = (k: ReportKind, i: number) => (k === 'meaning' ? (meanings[i] ?? '') : k === 'reading' ? (entry.reading ?? '') : '');
  const pick = (k: ReportKind, i: number) => {
    setKind(k);
    setWhich(i);
    // What it says now is the start of what it should say.
    setTo(now(k, i));
    setCopied(false);
  };
  const report: Report = { lang, kind, headword: entry.headword, reading: entry.reading, from: now(kind, which), to, why, version: pack?.version };
  const ready = complete(report);
  const upstream = upstreamOf(lang, pack?.sources ?? [], entry.headword);

  return (
    <main className="report-page">
      <h1>{t('report.title')}</h1>
      <p className="word">
        <span lang={lang}>{entry.headword}</span>
        {entry.reading && entry.reading !== entry.headword && <small lang={lang}>{entry.reading}</small>}
      </p>
      <div className="report-form">
        <Field>
          <FieldLabel>{t('report.what')}</FieldLabel>
          <Select value={kind} onValueChange={(v) => v && pick(v as ReportKind, 0)}>
            <SelectTrigger aria-label={t('report.what')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {REPORT_KINDS.filter((k) => k !== 'reading' || entry.reading).map((k) => (
                <SelectItem key={k} value={k}>
                  {t(`report.kind.${k}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        {kind === 'meaning' && meanings.length > 1 && (
          <Field>
            <FieldLabel>{t('report.which')}</FieldLabel>
            <Select value={String(which)} onValueChange={(v) => v && pick('meaning', Number(v))}>
              <SelectTrigger aria-label={t('report.which')}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {meanings.map((m, i) => (
                  <SelectItem key={i} value={String(i)}>
                    {`${i + 1}. ${m}`}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        )}
        {kind !== 'remove' && (
          <Field>
            <FieldLabel>{t('report.should')}</FieldLabel>
            <Textarea value={to} rows={2} autoResize onChange={(e) => (setTo(e.currentTarget.value), setCopied(false))} />
          </Field>
        )}
        <Field>
          <FieldLabel>{t('report.why')}</FieldLabel>
          <Textarea value={why} rows={1} autoResize onChange={(e) => (setWhy(e.currentTarget.value), setCopied(false))} />
          <FieldDescription>{t('report.whyHint')}</FieldDescription>
        </Field>
      </div>
      {ready ? (
        <section aria-labelledby="preview">
          <h2 id="preview">{t('report.preview')}</h2>
          <pre>{reportText(report)}</pre>
          <div className="report-actions" style={{ marginTop: 12 }}>
            <Button data-variant="solid" render={<a href={issueUrl(report)} target="_blank" rel="noopener noreferrer" />}>
              {t('report.send')}
            </Button>
            <Button onClick={() => void navigator.clipboard.writeText(reportText(report)).then(() => setCopied(true), () => {})}>{t('report.copy')}</Button>
            <span role="status">{copied ? t('report.copied') : ''}</span>
          </div>
          <p className="hint">{t('report.sendHint')}</p>
        </section>
      ) : (
        <p role="status" className="hint">
          {t('report.incomplete')}
        </p>
      )}
      {upstream.length > 0 && (
        <section aria-labelledby="source">
          <h2 id="source">{t('report.source')}</h2>
          <p className="hint">{t('report.sourceHint')}</p>
          <ul>
            {upstream.map((u) => (
              <li key={u.name}>
                <a href={u.url} target="_blank" rel="noopener noreferrer">
                  {u.name}
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}
