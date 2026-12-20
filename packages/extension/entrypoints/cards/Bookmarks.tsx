/**
 * SUB-18 (W44): the lines bookmarked while watching, one language at a time, on the cards page next to
 * the cards themselves: that is where the learner decides what to learn. Each line can open its moment
 * again (where a card gets the picture and the sound), be made into a card from any of its words here
 * (the line only), or be removed.
 */
import { Button } from '@ui-sdk/react/button';
import type { Token } from '@mitaii/engine/view';
import { useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import { bilibiliMomentUrl } from '../../lib/adapters/bilibili-urls.ts';
import type { LineBookmark } from '../../lib/bookmarks.ts';
import type { MineRequest, SceneSource } from '../../lib/cards.ts';
import { errorText } from '../../lib/errors.ts';
import { KBD, Rich, useT } from '../../lib/i18n/react.tsx';
import { localMomentUrl } from '../../lib/local-video/source.ts';
import { anySiteMoment } from '../../lib/adapters/moment.ts'; // W53 (PLAT-24)
import { callModule } from '../../lib/modules/types.ts';
import { clock } from '../../lib/overlay-panels.ts';
import { mineTarget } from '../../lib/overlay/words.ts';
import { send } from '../../lib/protocol.ts';
import { displayKey, SHORTCUT_INFO } from '../../lib/shortcuts.ts';
import { MomentStorage, SavedLineMoment, useMoments } from '../../lib/mining/SavedLineMoment.tsx'; // W51 (SUB-78)

/** The video a moment before the line starts, as the review page opens a card's scene. */
export function momentUrl(source: SceneSource): string {
  const seconds = Math.max(0, Math.floor(source.startMs / 1000) - 1);
  if (source.site === 'local') return localMomentUrl(source, browser.runtime.getURL as (path: string) => string);
  if (source.site === 'netflix') return `${source.url.split('?')[0]}?t=${seconds}`;
  if (source.site === 'bilibili') return bilibiliMomentUrl(source.url, seconds);
  if (source.site !== 'youtube') return anySiteMoment(source.url, seconds, browser.runtime.getURL as (path: string) => string); // W53 (PLAT-24)
  return `${source.url}&t=${seconds}s`;
}

export function BookmarksView({ lang }: { lang: string }) {
  const t = useT();
  const [list, setList] = useState<LineBookmark[]>();
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [picking, setPicking] = useState<{ id: string; tokens: Token[] }>();
  const [busy, setBusy] = useState(false);
  const [momentsVersion, setMomentsVersion] = useState(0); // W51 (SUB-78)

  useEffect(() => {
    setList(undefined);
    setPicking(undefined);
    setStatus('');
    callModule<LineBookmark[]>({ type: 'overlay:bookmarks', lang }).then(
      (found) => setList(Array.isArray(found) ? found : []),
      (e: unknown) => setError(errorText(e)),
    );
  }, [lang]);
  const moments = useMoments(lang, momentsVersion); // W51 (SUB-78): after the lines are asked for

  const remove = async (b: LineBookmark) => {
    try {
      await callModule({ type: 'overlay:unbookmark', lang, id: b.id });
      setList((current) => current?.filter((x) => x.id !== b.id));
      if (picking?.id === b.id) setPicking(undefined);
    } catch (e) {
      setStatus(t('watchToolsPages.failed', { error: errorText(e) }));
    }
  };

  const pick = async (b: LineBookmark) => {
    if (picking?.id === b.id) return setPicking(undefined);
    try {
      const result = await send({ type: 'analyze', lang, lines: [b.text] });
      setPicking({ id: b.id, tokens: result.lines[0] ?? [] });
    } catch (e) {
      setStatus(t('watchToolsPages.failed', { error: errorText(e) }));
    }
  };

  const mine = async (b: LineBookmark, tokens: Token[], index: number) => {
    const target = mineTarget(tokens, index, false);
    if (!target) return;
    const card: MineRequest = {
      lang,
      kind: 'word',
      itemKey: target.itemKey,
      headword: target.headword,
      reading: target.reading,
      pos: target.pos,
      gloss: target.gloss,
      entryId: target.entryIds[0],
      scene: { sentence: b.text, marks: target.marks, translation: b.translation, source: b.source, ...(b.around && { around: b.around }) },
      savedLine: { lang, id: b.id }, // W51 (SUB-78): the line's stored picture and sound go to the card
    };
    setBusy(true);
    try {
      const result = await send({ type: 'mine', card });
      setStatus(result.outcome === 'duplicate' || result.outcome === 'sceneAdded' ? t('watchToolsPages.duplicate', { word: card.headword }) : t('watchToolsPages.saved', { word: card.headword }));
      setMomentsVersion((v) => v + 1); // W51: the moment moved to the card
    } catch (e) {
      setStatus(t('watchToolsPages.failed', { error: errorText(e) }));
    } finally {
      setBusy(false);
    }
  };

  const key = displayKey(SHORTCUT_INFO.bookmarkLine.key);
  if (error) return <p className="note" role="alert">{error}</p>;
  if (!list) return <p className="muted">{t('common.loading')}</p>;
  return (
    <section className="bookmarks" aria-label={t('watchToolsPages.tab')}>
      {list.length === 0 ? (
        <p className="muted">
          <Rich text={t('watchToolsPages.empty', { key })} tags={KBD} />
        </p>
      ) : (
        <>
          <p className="muted bookmarks-note">
            {t('watchToolsPages.count', { count: list.length })} · <Rich text={t('watchToolsPages.note', { key: displayKey(SHORTCUT_INFO.mine.key) })} tags={KBD} />
          </p>
          <MomentStorage onRemoved={() => setMomentsVersion((v) => v + 1)} /> {/* W51 (SUB-78) */}
          <ul className="bookmark-list">
            {list.map((b) => {
              const words = picking?.id === b.id ? picking.tokens.map((tk, i) => ({ tk, i })).filter(({ tk }) => tk.isWord && tk.itemKey) : undefined;
              return (
                <li key={b.id} className="bookmark">
                  <p className="bookmark-line" lang={lang}>
                    {b.speaker && <span className="muted bookmark-speaker">{b.speaker}: </span>}
                    {b.text}
                  </p>
                  {b.translation && <p className="muted bookmark-translation">{b.translation}</p>}
                  <SavedLineMoment id={b.id} info={moments[b.id]} text={b.text} /> {/* W51 (SUB-78) */}
                  <p className="muted bookmark-when">{t('watchToolsPages.when', { title: b.source.title || b.source.url, time: clock(b.source.startMs) })}</p>
                  <div className="bookmark-actions">
                    <Button render={<a href={momentUrl(b.source)} target="_blank" rel="noreferrer" />} aria-label={t('watchToolsPages.openName', { text: b.text })}>
                      {t('watchToolsPages.open')}
                    </Button>
                    <Button aria-expanded={picking?.id === b.id} aria-label={t('watchToolsPages.wordsName', { text: b.text })} onClick={() => void pick(b)}>
                      {t('watchToolsPages.words')}
                    </Button>
                    <Button data-variant="ghost" aria-label={t('watchToolsPages.removeName', { text: b.text })} onClick={() => void remove(b)}>
                      {t('watchToolsPages.remove')}
                    </Button>
                  </div>
                  {words && (
                    <div className="bookmark-words" role="group" aria-label={t('watchToolsPages.pick')}>
                      <span className="muted">{t('watchToolsPages.pick')}</span>
                      {words.length === 0 && <span className="muted">{t('watchToolsPages.noWords')}</span>}
                      {words.map(({ tk, i }) => (
                        <Button key={i} data-variant="ghost" disabled={busy} lang={lang} aria-label={t('watchToolsPages.wordName', { word: tk.text })} onClick={() => void mine(b, picking!.tokens, i)}>
                          {tk.text}
                        </Button>
                      ))}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
      <p className="muted bookmarks-status" role="status">
        {status}
      </p>
    </section>
  );
}
