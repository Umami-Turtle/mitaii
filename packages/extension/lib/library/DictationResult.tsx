/** The line heard with each word marked caught, nearly or missed (LISTEN-03 in the library, SRS-33 in reviews). */
import type { ReactNode } from 'react';
import { formatList } from '../i18n/format.ts';
import { useT } from '../i18n/react.tsx';
import type { Dictation } from './dictation.ts';

export function DictationResult({ line, result, lang, children }: { line: string; result: Dictation; lang: string; children?: ReactNode }) {
  const t = useT();
  const caught = result.words.filter((w) => w.verdict === 'right').length;
  const parts: ReactNode[] = [];
  let at = 0;
  for (const [i, w] of result.words.entries()) {
    if (w.start > at) parts.push(line.slice(at, w.start));
    parts.push(
      <span key={i} className="drill-word" data-verdict={w.verdict} title={t(`library.drills.word.${w.verdict}`)}>
        {line.slice(w.start, w.end)}
        <span className="visually-hidden"> ({t(`library.drills.word.${w.verdict}`)})</span>
      </span>,
    );
    at = w.end;
  }
  parts.push(line.slice(at));
  return (
    <div className="drill-result" data-verdict={result.verdict} role="status">
      <p className="drill-line" lang={lang}>
        {parts}
      </p>
      <p>{result.verdict === 'right' ? t('library.drills.right') : t('library.drills.caught', { caught, count: result.words.length })}</p>
      {result.extra.length > 0 && <p className="muted">{t('library.drills.extra', { words: formatList(result.extra) })}</p>}
      {children}
    </div>
  );
}
