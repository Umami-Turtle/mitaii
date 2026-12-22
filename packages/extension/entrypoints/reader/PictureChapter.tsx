/** W65 (READ-24): a chapter that is only a picture: its text read when asked, and put under it. */
import { Button } from '@ui-sdk/react/button';
import { useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import { Rich, useT } from '../../lib/i18n/react.tsx';
import { ocrAvailability } from '../../lib/manga/reading.ts';
import { mangaOcr } from '../../lib/ocr/manga/index.ts';
import { readPictureChapter } from '../../lib/reader/picture-chapter.ts';
import type { ReaderDoc } from '../../lib/reader/types.ts';

export function PictureChapter({ doc, chapter, onRead }: { doc: ReaderDoc; chapter: number; onRead: (doc: ReaderDoc) => void }) {
  const t = useT();
  const [kind, setKind] = useState<'ready' | 'download' | 'unavailable'>();
  const [state, setState] = useState<'idle' | 'reading' | 'none' | { error: string }>('idle');
  useEffect(() => {
    let alive = true;
    void ocrAvailability(doc.lang).then((a) => alive && setKind(a.kind));
    return () => {
      alive = false;
    };
  }, [doc.lang]);
  if (!kind || kind === 'unavailable') return null;
  const read = async () => {
    setState('reading');
    try {
      const next = await readPictureChapter(doc, chapter, (picture, lang) => mangaOcr().readPage(picture, { lang, document: true }));
      if (next) onRead(next);
      else setState('none');
    } catch (error) {
      setState({ error: error instanceof Error ? error.message : String(error) });
    }
  };
  return (
    <div className="picture-chapter">
      {kind === 'ready' ? (
        <Button data-variant="solid" disabled={state === 'reading'} focusableWhenDisabled onClick={() => void read()}>
          {t('readMore.picture.read')}
        </Button>
      ) : (
        <span className="muted">
          <Rich text={t('readMore.picture.download')} tags={{ a: (chunk) => <a href={(browser.runtime.getURL as (p: string) => string)('/manga.html')}>{chunk}</a> }} />
        </span>
      )}
      <span role="status" className={typeof state === 'object' ? 'error' : 'muted'}>
        {state === 'reading' ? t('readMore.picture.reading') : state === 'none' ? t('readMore.picture.none') : typeof state === 'object' ? t('readMore.picture.failed', { error: state.error }) : ''}
      </span>
    </div>
  );
}
