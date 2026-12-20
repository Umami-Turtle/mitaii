/**
 * MANGA-10: the words of a volume and of its series. How many there are, how many are not known yet,
 * how hard the volume will be (the share of its running words already known: 98 % reads comfortably,
 * 95 % is fine with the popup, below 90 % is hard; Hu & Nation 2000, Schmitt, Jiang & Grabe 2011),
 * the words worth learning before the next volume, and every word with a bubble it occurs in: shown
 * where it is on the page, or saved as a card from here (with the picture of that bubble).
 */
import type { KnowledgeState } from '@mitaii/engine/view';
import { Button } from '@ui-sdk/react/button';
import { Progress, ProgressIndicator, ProgressLabel, ProgressTrack, ProgressValue } from '@ui-sdk/react/progress';
import { SegmentedControl, SegmentedControlIndicator, SegmentedControlItem } from '@ui-sdk/react/segmented-control';
import { Tabs, TabsList, TabsPanel, TabsTab } from '@ui-sdk/react/tabs';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { formatNumber, formatPercent } from '../../lib/i18n/format.ts';
import { useT } from '../../lib/i18n/react.tsx';
import type { MineRequest } from '../../lib/cards.ts';
import type { MangaSeries, MangaVolume } from '../../lib/manga/library.ts';
import { bubblePicture } from '../../lib/manga/picture.ts';
import { getPage, getSeries, getText, getVolume, volumesOf } from '../../lib/manga/store.ts';
import { mineCard } from '../../lib/manga/view.ts';
import { wordListOf } from '../../lib/manga/volume-words.ts';
import { difficultyOf, mergeWordLists, worthLearning, type MangaWordList, type WordRow } from '../../lib/manga/wordlist.ts';
import { send } from '../../lib/protocol.ts';
import { placeUrl, Toast, useToast } from './shared.tsx';

/** Rows drawn at first; "Show more" adds as many again. */
const PAGE_ROWS = 150;
const UNKNOWN_STATES = new Set<KnowledgeState | undefined>([undefined, 'new', 'seen', 'lookedUp']);

type Scope = 'volume' | 'series';
type Filter = 'unknown' | 'all';

/** A volume's name as the learner reads it. */
function volumeName(t: ReturnType<typeof useT>, v: MangaVolume, series?: MangaSeries): string {
  return v.number !== undefined && series ? t('manga.library.volumeName', { series: series.title, n: v.number }) : v.title;
}

/** Volumes in reading order: by number, then by when they were added. */
function inOrder(volumes: MangaVolume[]): MangaVolume[] {
  return [...volumes].sort((a, b) => (a.number ?? Infinity) - (b.number ?? Infinity) || a.created - b.created);
}

export function Words({ volumeId, onBack, onRead }: { volumeId: string; onBack: () => void; onRead: (volume: string, page: number, block?: number) => void }) {
  const t = useT();
  const [volume, setVolume] = useState<MangaVolume | null>();
  const [series, setSeries] = useState<MangaSeries>();
  const [siblings, setSiblings] = useState<MangaVolume[]>([]);
  const [lists, setLists] = useState<Map<string, MangaWordList>>(new Map());
  const [making, setMaking] = useState<{ name: string; done: number; total: number }>();
  const [failed, setFailed] = useState<string>();
  const [states, setStates] = useState<Map<string, KnowledgeState>>(new Map());
  const [scope, setScope] = useState<Scope>('volume');
  const [toast, showToast, hideToast] = useToast();

  useEffect(() => {
    let alive = true;
    void (async () => {
      const v = await getVolume(volumeId);
      if (!alive) return;
      if (!v) return setVolume(null);
      const [s, all] = await Promise.all([getSeries(v.series), volumesOf(v.series)]);
      if (!alive) return;
      setSeries(s);
      setSiblings(inOrder(all));
      setVolume(v);
    })().catch(() => alive && setVolume(null));
    return () => {
      alive = false;
    };
  }, [volumeId]);

  useEffect(() => {
    document.title = volume ? t('manga.words.documentTitle', { title: volumeName(t, volume, series) }) : t('manga.documentTitle');
  }, [volume, series, t]);

  // The lists are made one volume at a time: this volume first, then (for the series tab and the
  // next volume) the others that have text.
  const wanted = useMemo(() => {
    if (!volume) return [];
    const others = siblings.filter((v) => v.id !== volume.id && v.textPages > 0);
    return [volume, ...others];
  }, [volume, siblings]);

  useEffect(() => {
    if (!wanted.length) return;
    const controller = new AbortController();
    void (async () => {
      for (const v of wanted) {
        if (controller.signal.aborted) return;
        if (!v.textPages) {
          setLists((m) => new Map(m).set(v.id, { volume: v.id, fingerprint: '', lang: v.lang, at: 0, words: [], tokens: 0, chars: 0, pages: 0 }));
          continue;
        }
        const name = volumeName(t, v, series);
        try {
          const list = await wordListOf(v, { signal: controller.signal, onProgress: (done, total) => setMaking(total > 40 ? { name, done, total } : undefined) });
          if (controller.signal.aborted) return;
          setLists((m) => new Map(m).set(v.id, list));
          const keys = list.words.map((w) => w.itemKey);
          if (keys.length) {
            const found = await send({ type: 'states', lang: v.lang, keys });
            if (controller.signal.aborted) return;
            setStates((m) => {
              const next = new Map(m);
              for (const [k, s] of Object.entries(found)) next.set(k, s);
              return next;
            });
          }
        } catch (error) {
          if (controller.signal.aborted) return;
          setFailed(error instanceof Error ? error.message : String(error));
        } finally {
          if (!controller.signal.aborted) setMaking(undefined);
        }
      }
    })();
    return () => controller.abort();
    // `t` and the series name only label the progress.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted]);

  const stateOf = useCallback((key: string) => states.get(key), [states]);

  const mine = async (row: WordRow, listVolume: string) => {
    const v = siblings.find((x) => x.id === listVolume) ?? volume;
    if (!v) return;
    try {
      const [page, text] = await Promise.all([getPage(v.id, row.first.page), getText(v.id, row.first.page)]);
      const block = text?.blocks[row.first.block];
      let frame: string | undefined;
      if (page?.blob && text && block) {
        const [x1, y1, x2, y2] = block.box;
        frame = await bubblePicture(page.blob, text, { x1, y1, x2, y2 }).catch(() => undefined);
      }
      const card: MineRequest = {
        lang: v.lang,
        kind: 'word',
        itemKey: row.itemKey,
        headword: row.headword,
        reading: row.reading,
        pos: row.pos,
        gloss: row.gloss,
        entryId: row.entryId,
        scene: { sentence: row.first.sentence, marks: row.first.marks, source: { site: 'manga', id: v.id, title: volumeName(t, v, series), url: placeUrl(v.id, row.first.page, row.first.block), startMs: 0, endMs: 0 } },
        ...(frame && { frame }),
      };
      await mineCard(card, showToast, (key, state) => setStates((m) => new Map(m).set(key, state)));
    } catch (error) {
      showToast({ text: t('manga.card.failed'), detail: error instanceof Error ? error.message : String(error) });
    }
  };

  if (volume === null) {
    return (
      <main className="manga-start">
        <p role="alert">{t('manga.missing')}</p>
        <Button onClick={onBack}>{t('manga.backName')}</Button>
      </main>
    );
  }
  if (!volume) {
    return (
      <main className="manga-start">
        <p className="muted">{t('manga.loading')}</p>
      </main>
    );
  }

  const own = lists.get(volume.id);
  const withText = siblings.filter((v) => v.textPages > 0);
  const seriesList = withText.length > 1 && withText.every((v) => lists.has(v.id)) ? mergeWordLists(withText.map((v) => lists.get(v.id)!)) : undefined;
  const place = siblings.findIndex((v) => v.id === volume.id);
  const next = siblings.slice(place + 1).find((v) => v.textPages > 0);
  const nextList = next && lists.get(next.id);

  return (
    <main className="manga-words">
      <header className="manga-bar">
        <Button data-variant="ghost" aria-label={t('manga.backName')} onClick={onBack}>
          ← {t('manga.back')}
        </Button>
        <h1 className="manga-title">{t('manga.words.heading', { title: volumeName(t, volume, series) })}</h1>
        <Button onClick={() => onRead(volume.id, 0)}>{t('manga.library.read')}</Button>
      </header>

      {making && (
        <Progress className="job-progress" value={making.total ? Math.round((making.done / making.total) * 100) : null} max={100} format={() => t('manga.words.making', { done: making.done, total: making.total })}>
          <ProgressLabel>{t('manga.words.makingLabel', { name: making.name })}</ProgressLabel>
          <ProgressTrack>
            <ProgressIndicator />
          </ProgressTrack>
          <ProgressValue className="muted" />
        </Progress>
      )}
      {failed && (
        <p className="error" role="alert">
          {t('manga.words.failed', { error: failed })}
        </p>
      )}

      {!volume.textPages ? (
        <p className="muted">{t('manga.words.noText')}</p>
      ) : (
        <Tabs value={scope} onValueChange={(v) => v && setScope(v as Scope)}>
          <TabsList aria-label={t('manga.words.scope')}>
            <TabsTab value="volume">{t('manga.words.thisVolume')}</TabsTab>
            <TabsTab value="series" disabled={withText.length < 2}>
              {t('manga.words.series', { count: withText.length })}
            </TabsTab>
          </TabsList>
          <TabsPanel value="volume">
            {own ? (
              <ListView
                list={own}
                lang={volume.lang}
                stateOf={stateOf}
                summaryTitle={t('manga.words.summaryVolume')}
                worth={
                  nextList && next
                    ? { title: t('manga.words.worthNext', { name: volumeName(t, next, series) }), rows: worthLearning(nextList, stateOf), volume: next.id }
                    : { title: t('manga.words.worthThis'), rows: worthLearning(own, stateOf), volume: volume.id }
                }
                onShow={(row, v) => onRead(v, row.first.page, row.first.block)}
                onMine={(row, v) => void mine(row, v)}
              />
            ) : (
              <p className="muted">{t('manga.loading')}</p>
            )}
          </TabsPanel>
          <TabsPanel value="series">
            {seriesList ? (
              <ListView
                list={seriesList}
                lang={volume.lang}
                stateOf={stateOf}
                summaryTitle={t('manga.words.summarySeries', { title: series?.title ?? volume.title })}
                volumes={new Map(siblings.map((v) => [v.id, volumeName(t, v, series)]))}
                onShow={(row, v) => onRead(v, row.first.page, row.first.block)}
                onMine={(row, v) => void mine(row, v)}
              />
            ) : (
              <p className="muted">{t('manga.loading')}</p>
            )}
          </TabsPanel>
        </Tabs>
      )}
      <Toast toast={toast} onClose={hideToast} />
    </main>
  );
}

function ListView({
  list,
  lang,
  stateOf,
  summaryTitle,
  worth,
  volumes,
  onShow,
  onMine,
}: {
  list: MangaWordList;
  lang: string;
  stateOf: (key: string) => KnowledgeState | undefined;
  summaryTitle: string;
  worth?: { title: string; rows: WordRow[]; volume: string };
  volumes?: Map<string, string>;
  onShow: (row: WordRow, volume: string) => void;
  onMine: (row: WordRow, volume: string) => void;
}) {
  const t = useT();
  const [filter, setFilter] = useState<Filter>('unknown');
  const [shown, setShown] = useState(PAGE_ROWS);
  const difficulty = difficultyOf(list, stateOf);
  const rows = filter === 'all' ? list.words : list.words.filter((w) => UNKNOWN_STATES.has(stateOf(w.itemKey)));

  return (
    <>
      <section className="manga-section" aria-labelledby={`sum-${list.volume}`}>
        <h2 id={`sum-${list.volume}`}>{summaryTitle}</h2>
        <dl className="manga-facts">
          <div>
            <dt>{t('manga.words.distinct')}</dt>
            <dd>{formatNumber(list.words.length)}</dd>
          </div>
          <div>
            <dt>{t('manga.words.unknown')}</dt>
            <dd>{formatNumber(difficulty.unknownWords)}</dd>
          </div>
          <div>
            <dt>{t('manga.words.coverage')}</dt>
            <dd>{list.tokens ? formatPercent(difficulty.coverage) : '–'}</dd>
          </div>
          <div>
            <dt>{t('manga.words.level')}</dt>
            <dd>{t(`manga.words.level.${difficulty.level}`)}</dd>
          </div>
          <div>
            <dt>{t('manga.words.running')}</dt>
            <dd>{formatNumber(list.tokens)}</dd>
          </div>
          <div>
            <dt>{t('manga.words.chars')}</dt>
            <dd>{formatNumber(list.chars)}</dd>
          </div>
        </dl>
        <p className="muted">{t('manga.words.levelHint')}</p>
      </section>

      {worth && (
        <section className="manga-section" aria-labelledby={`worth-${list.volume}`}>
          <h2 id={`worth-${list.volume}`}>{worth.title}</h2>
          {worth.rows.length ? (
            <>
              <p className="muted">{t('manga.words.worthHint')}</p>
              <WordTable rows={worth.rows} lang={lang} stateOf={stateOf} fallbackVolume={worth.volume} onShow={onShow} onMine={onMine} />
            </>
          ) : (
            <p className="muted">{t('manga.words.worthNone')}</p>
          )}
        </section>
      )}

      <section className="manga-section" aria-labelledby={`all-${list.volume}`}>
        <div className="row">
          <h2 id={`all-${list.volume}`}>{t('manga.words.allHeading')}</h2>
          <SegmentedControl value={filter} onValueChange={(v) => v && (setFilter(v as Filter), setShown(PAGE_ROWS))} aria-label={t('manga.words.filter')}>
            <SegmentedControlIndicator />
            <SegmentedControlItem value="unknown">{t('manga.words.filterUnknown')}</SegmentedControlItem>
            <SegmentedControlItem value="all">{t('manga.words.filterAll')}</SegmentedControlItem>
          </SegmentedControl>
        </div>
        {rows.length ? (
          <>
            <WordTable rows={rows.slice(0, shown)} lang={lang} stateOf={stateOf} fallbackVolume={list.volume} volumes={volumes} onShow={onShow} onMine={onMine} />
            {rows.length > shown && (
              <Button onClick={() => setShown((n) => n + PAGE_ROWS)}>{t('manga.words.more', { count: Math.min(PAGE_ROWS, rows.length - shown) })}</Button>
            )}
          </>
        ) : (
          <p className="muted">{filter === 'unknown' ? t('manga.words.allKnown') : t('manga.words.none')}</p>
        )}
      </section>
    </>
  );
}

function WordTable({
  rows,
  lang,
  stateOf,
  fallbackVolume,
  volumes,
  onShow,
  onMine,
}: {
  rows: WordRow[];
  lang: string;
  stateOf: (key: string) => KnowledgeState | undefined;
  fallbackVolume: string;
  volumes?: Map<string, string>;
  onShow: (row: WordRow, volume: string) => void;
  onMine: (row: WordRow, volume: string) => void;
}) {
  const t = useT();
  return (
    <table className="manga-table">
      <thead>
        <tr>
          <th scope="col">{t('manga.words.word')}</th>
          <th scope="col">{t('manga.words.count')}</th>
          <th scope="col">{t('manga.words.state')}</th>
          <th scope="col">{t('manga.words.bubble')}</th>
          <th scope="col">
            <span className="visually-hidden">{t('manga.words.actions')}</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => {
          const v = row.volume ?? fallbackVolume;
          const state = stateOf(row.itemKey) ?? 'new';
          const [from, to] = row.first.marks[0] ?? [0, 0];
          const s = row.first.sentence;
          return (
            <tr key={`${v}:${row.itemKey}`} className={`state-${state}`}>
              <td>
                <span className="headword" lang={lang}>
                  {row.headword}
                </span>
                {row.reading && row.reading !== row.headword && (
                  <span className="reading muted" lang={lang}>
                    {' '}
                    {row.reading}
                  </span>
                )}
                {row.gloss && <div className="gloss muted">{row.gloss}</div>}
              </td>
              <td className="num">{formatNumber(row.count)}</td>
              <td>{t(`word.state.${state}`)}</td>
              <td>
                <span className="sentence" lang={lang}>
                  {s.slice(0, from)}
                  <mark>{s.slice(from, to)}</mark>
                  {s.slice(to)}
                </span>
                <div className="muted where">{volumes?.get(v) ? t('manga.words.whereVolume', { name: volumes.get(v)!, page: row.first.page + 1 }) : t('manga.words.where', { page: row.first.page + 1 })}</div>
              </td>
              <td className="actions">
                <Button data-variant="ghost" aria-label={t('manga.words.showName', { word: row.headword })} onClick={() => onShow(row, v)}>
                  {t('manga.words.show')}
                </Button>
                <Button aria-label={t('manga.words.saveName', { word: row.headword })} onClick={() => onMine(row, v)}>
                  {t('manga.words.save')}
                </Button>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
