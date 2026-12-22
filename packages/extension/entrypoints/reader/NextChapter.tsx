/** W65 (READ-17): after a web novel's last chapter here: the next one, fetched when asked for. */
import { Button } from '@ui-sdk/react/button';
import { useState } from 'react';
import { useT } from '../../lib/i18n/react.tsx';
import { askAccess, fetchPage, FetchPageError } from '../../lib/reader/fetch-page.ts';
import { keepChapter, nextToFetch, novelPage } from '../../lib/reader/novel.ts';
import { getDoc } from '../../lib/reader/store.ts';
import type { ReaderDoc } from '../../lib/reader/types.ts';
import type { ReaderToast } from '../../lib/reader/view.ts';
import { addressProblem } from './FromAddress.tsx';

/** Fetches a chapter of a novel and adds it. `added` is absent when there is none yet. */
export async function fetchChapter(doc: ReaderDoc, fetcher: typeof fetchPage = fetchPage): Promise<{ doc: ReaderDoc; added?: number }> {
  let url = nextToFetch(doc);
  // The last chapter again first, when it had no next one: its page may have one now.
  for (let looked = false; url; looked = true) {
    const got = await fetcher(url);
    const page = got.kind === 'page' ? novelPage(got.html, got.url) : undefined;
    if (!page || page.work !== doc.novel?.work) throw new FetchPageError('missing');
    const kept = await keepChapter(page, doc.lang, () => Promise.reject(new Error('no such novel')));
    if (kept.added) return { doc: (await getDoc(doc.id))!, added: kept.chapter };
    if (looked) break;
    url = page.next;
  }
  return { doc: (await getDoc(doc.id)) ?? doc };
}

export function NextChapter({ doc, onAdded, onNext, onToast }: { doc: ReaderDoc; onAdded: (doc: ReaderDoc, chapter: number) => void; onNext: (doc: ReaderDoc) => void; onToast: (toast: ReaderToast) => void }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const url = nextToFetch(doc);
  if (!url) return null;
  const get = () => {
    const allowed = askAccess(url);
    setBusy(true);
    void (async () => {
      if (!(await allowed)) throw new FetchPageError('access');
      const got = await fetchChapter(doc);
      if (got.added !== undefined) return onAdded(got.doc, got.added);
      onNext(got.doc);
      onToast({ text: t('readMore.novel.none') });
    })()
      .catch((error) => onToast({ text: addressProblem(error, t) }))
      .finally(() => setBusy(false));
  };
  return (
    <Button className="next-chapter" title={t('readMore.novel.hint')} disabled={busy} focusableWhenDisabled onClick={get}>
      {busy ? t('readMore.novel.fetching') : doc.novel?.next ? t('readMore.novel.next') : t('readMore.novel.look')}
    </Button>
  );
}
