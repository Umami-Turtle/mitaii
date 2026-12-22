/**
 * W65 (READ-26): a page read from its address, from a link's right-click menu or pasted on the start
 * screen: the site is asked for once, then the page is fetched, cleaned and opened.
 */
import { Button } from '@ui-sdk/react/button';
import { useEffect, useRef, useState } from 'react';
import { useT } from '../../lib/i18n/react.tsx';
import { loadSettings } from '../../lib/protocol.ts';
import { siteOf } from '../../lib/reader/article.ts';
import { askAccess, FetchPageError, hasAccess } from '../../lib/reader/fetch-page.ts';
import { ReaderImportError, type Opened } from '../../lib/reader/import.ts';
import { openAddress, type OpenedAddress } from '../../lib/reader/open-address.ts';

export function addressProblem(error: unknown, t: ReturnType<typeof useT>): string {
  if (error instanceof FetchPageError) return t(`readMore.link.problem.${error.problem}`, { page: t('readerMenu.page') });
  if (error instanceof ReaderImportError) return error.reason === 'empty' ? t('readerTools.inbox.empty') : t(`reader.problem.${error.reason}`);
  return t('reader.problem.other', { error: error instanceof Error ? error.message : String(error) });
}

type State = 'checking' | 'ask' | 'opening' | { problem: string };

export function FromAddress({ url, asked, keep, onOpened, onCancel }: { url: string; asked?: Promise<boolean>; keep: (opened: Opened) => Promise<void>; onOpened: (kept: OpenedAddress) => void; onCancel: () => void }) {
  const t = useT();
  const [state, setState] = useState<State>('checking');
  const started = useRef(false);
  const site = siteOf(url);

  const read = async () => {
    setState('opening');
    try {
      onOpened(await openAddress(url, (await loadSettings()).targetLang, keep));
    } catch (error) {
      setState({ problem: addressProblem(error, t) });
    }
  };
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void (async () => {
      if (!/^https?:/i.test(url)) return setState({ problem: t('readMore.link.problem.address') });
      if ((await asked) || (await hasAccess(url))) await read();
      else setState('ask');
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (state === 'checking' || state === 'opening')
    return (
      <p role="status" className="muted">
        {t('readerTools.inbox.opening')}
      </p>
    );
  // (asked for in this very click: nothing is waited for before it)
  const allow = () => void askAccess(url).then((granted) => (granted ? read() : undefined));
  const problem = typeof state === 'object' ? state.problem : undefined;
  return (
    <section className="from-address" aria-label={t('readMore.link.askHeading', { site })}>
      {problem ? (
        <p role="alert" className="error">
          {problem}
        </p>
      ) : (
        <>
          <h2>{t('readMore.link.askHeading', { site })}</h2>
          <p>{t('readMore.link.ask', { site })}</p>
        </>
      )}
      <div className="row-buttons">
        <Button data-variant="solid" onClick={allow}>
          {problem ? t('readMore.link.retry') : t('readMore.link.allow')}
        </Button>
        {/^https?:/i.test(url) && (
          <a href={url} target="_blank" rel="noopener noreferrer">
            {t('readMore.link.openPage')}
          </a>
        )}
        <Button data-variant="ghost" onClick={onCancel}>
          {t('readerTools.inbox.toStart')}
        </Button>
      </div>
    </section>
  );
}
