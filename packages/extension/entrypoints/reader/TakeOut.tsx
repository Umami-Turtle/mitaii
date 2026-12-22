/** W65 (READ-25): highlights and notes saved as a file, or made into cards, from the list of marks. */
import { Button } from '@ui-sdk/react/button';
import { useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import type { MineUndo } from '../../lib/protocol.ts';
import { send } from '../../lib/protocol.ts';
import { formatDate } from '../../lib/i18n/format.ts';
import { useT } from '../../lib/i18n/react.tsx';
import { callReviews } from '../../lib/review/messages.ts';
import { download } from '../../lib/portability/ui/common.tsx';
import { cardsOf, collectMarks, marksCsv, marksFileName, marksMarkdown, marksToCards, type MarkOut, type MarkWords } from '../../lib/reader/marks-export.ts';
import { marksOf } from '../../lib/reader/marks.ts';
import { getChapter, updateReading } from '../../lib/reader/store.ts';
import type { ReaderDoc, ReaderMark } from '../../lib/reader/types.ts';
import type { ReaderToast } from '../../lib/reader/view.ts';

export function TakeOut({ doc, marks, chapterTitle, onToast }: { doc: ReaderDoc; marks: readonly ReaderMark[]; chapterTitle: (chapter: number) => string; onToast: (toast: ReaderToast) => void }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const words: MarkWords = {
    chapter: chapterTitle,
    bookmark: t('readerTools.marks.bookmark'),
    highlight: t('readerTools.marks.highlight'),
    colour: (mark) => t(`readerTools.colour.${mark.colour ?? 'yellow'}`),
    note: t('readerTools.marks.note'),
    date: (at) => formatDate(at, { dateStyle: 'medium' }),
    untitled: t('reader.library.untitled'),
    columns: [t('readMore.marks.col.text'), t('readMore.marks.col.note'), t('readMore.marks.col.kind'), t('readMore.marks.col.colour'), t('readMore.marks.col.chapter'), t('readMore.marks.col.title'), t('readMore.marks.col.author'), t('readMore.marks.col.date')],
  };
  const run = async (work: (all: MarkOut[]) => void | Promise<void>) => {
    setBusy(true);
    try {
      // The marks as they are after everything typed so far is saved: a note is written when its field is
      // left, which is this very click.
      const now = marksOf(await updateReading(doc.id, (s) => s));
      await work(await collectMarks(now, (chapter) => getChapter(doc.id, chapter)));
    } catch (error) {
      onToast({ text: t('readMore.marks.failed', { error: error instanceof Error ? error.message : String(error) }) });
    } finally {
      setBusy(false);
    }
  };
  const placeUrl = (chapter: number, block: number) => `${(browser.runtime.getURL as (p: string) => string)('/reader.html')}?doc=${encodeURIComponent(doc.id)}&ch=${chapter}&b=${block}`;
  // How many cards that makes is only known from the text itself: marks in one sentence share a card.
  const [cards, setCards] = useState(0);
  useEffect(() => {
    let alive = true;
    void collectMarks(marks, (chapter) => getChapter(doc.id, chapter)).then((all) => alive && setCards(cardsOf(all).length), () => {});
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc.id, marks.map((m) => `${m.id}${m.note ? 'n' : ''}`).join()]);
  const makeCards = () =>
    run(async (all) => {
      const made = await marksToCards(doc, all, placeUrl, {
        mine: (card) => send({ type: 'mine', card }),
        note: (id, notes) => callReviews({ type: 'reviews:edit', id, changes: { notes } }),
      });
      onToast({
        text: t('readMore.marks.cardsMade', { count: made.made }),
        ...(made.there > 0 && { detail: t('readMore.marks.cardsThere', { count: made.there }) }),
        ...(made.undo.length > 0 && {
          undo: () => {
            void (async () => {
              for (const undo of made.undo) await send({ type: 'unmine', undo: undo as MineUndo });
              onToast({ text: t('readMore.marks.cardsUndone') });
            })().catch(() => {});
          },
        }),
      });
    });
  return (
    <div className="row-buttons take-out" role="group" aria-label={t('readMore.marks.group')}>
      <Button data-variant="ghost" disabled={busy} focusableWhenDisabled onClick={() => void run((all) => download(marksMarkdown(doc, all, words), marksFileName(doc.title, 'md'), 'text/markdown;charset=utf-8'))}>
        {t('readMore.marks.markdown')}
      </Button>
      <Button data-variant="ghost" disabled={busy} focusableWhenDisabled onClick={() => void run((all) => download(marksCsv(doc, all, words), marksFileName(doc.title, 'csv'), 'text/csv;charset=utf-8'))}>
        {t('readMore.marks.csv')}
      </Button>
      {cards > 0 && (
        <Button data-variant="ghost" disabled={busy} focusableWhenDisabled title={t('readMore.marks.cardsHint')} onClick={() => void makeCards()}>
          {t('readMore.marks.cards', { count: cards })}
        </Button>
      )}
    </div>
  );
}
