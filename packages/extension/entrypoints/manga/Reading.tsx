/**
 * Reading a volume (MANGA-07, MANGA-13, MANGA-03 to -06, MANGA-09, MINE-17): pages one at a time, as
 * spreads, or as one continuous strip (webtoons); right to left or left to right; fitted to the
 * width, the height, or at their own size. Neighbouring pages are loaded ahead. Arrow keys follow the
 * reading direction; the wheel turns pages once a page is scrolled to its end; a click on the left or
 * right part of the page turns it too.
 *
 * The words over the pictures are drawn by `MangaView` (lib/manga/view.ts). Pages without text can be
 * read from their pictures (lib/manga/reading.ts), one page or the whole volume in the background.
 */
import { Button } from '@ui-sdk/react/button';
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from '@ui-sdk/react/collapsible';
import { Field, FieldDescription, FieldLabel } from '@ui-sdk/react/field';
import { Progress, ProgressIndicator, ProgressLabel, ProgressTrack, ProgressValue } from '@ui-sdk/react/progress';
import { SegmentedControl, SegmentedControlIndicator, SegmentedControlItem } from '@ui-sdk/react/segmented-control';
import { Slider, SliderControl, SliderIndicator, SliderThumb, SliderTrack, SliderValue } from '@ui-sdk/react/slider';
import { Textarea } from '@ui-sdk/react/textarea';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { formatPercent, languageName } from '../../lib/i18n/format.ts';
import { getLocale } from '../../lib/i18n/index.ts';
import { KBD, Rich, useT } from '../../lib/i18n/react.tsx';
import { correctBlock, linesOf, restoreBlock } from '../../lib/manga/correct.ts';
import type { Direction, MangaReading, MangaSeries, MangaVolume, PageFit, PageView, ReadJob } from '../../lib/manga/library.ts';
import { addReadPages, clampPage, markPagesOnce, pageChars, spreadOf, spreadsOf, volumeProgress } from '../../lib/manga/progress.ts';
import { volumeJobs } from '../../lib/manga/jobs.ts';
import { jobFor, ocrAvailability, pagesFor, readPageText, type OcrAvailability } from '../../lib/manga/reading.ts';
import { getPage, getSeries, getVolume, loadMangaReading, loadPrefs, pageSizes, putText, removeText, savePrefs, textsOf, updateMangaReading, updateText, updateVolume } from '../../lib/manga/store.ts';
import { PrepareText, useAiOn } from '../../lib/ai/PrepareText.tsx';
import { ReadPage } from '../../lib/ai/ReadPage.tsx'; // W72 (AI-16)
import { readByAi, readPoorly } from '../../lib/ai/read-page.ts'; // W72
import { AiTag } from '../../lib/ai/parts.tsx'; // W72
import { PreparedSenses } from '../../lib/ai/text-senses.ts';
import { volumeAiJobs } from '../../lib/manga/ai-volume.ts';
import { otherLanguage } from '../../lib/manga/languages.ts';
import { moveScreenshot } from '../../lib/manga/screenshot.ts';
import { joinBlock } from '../../lib/manga/text.ts';
import { blockLines, type MangaPageText } from '../../lib/manga/types.ts';
import { MangaView } from '../../lib/manga/view.ts';
import { callModule } from '../../lib/modules/types.ts';
import { mangaOcr } from '../../lib/ocr/manga/index.ts';
import { resolveKeys } from '../../lib/shortcuts.ts';
import { requestVoiceAccess } from '../../lib/tts/download.ts';
import { DEFAULT_WATCHING, loadWatching, type WatchSettings } from '../../lib/watching.ts';
import { watchingFor } from '../../lib/per-language.ts'; // W70 (UX-13)
import { formatBytes, placeUrl, Toast, Toggle, useStored, useToast } from './shared.tsx';
import { useImmersionTime } from '../../lib/library/useTime.ts'; // W55 (DISC-13)

interface PageSize {
  width: number;
  height: number;
  name: string;
}

/**
 * The learner's own word colours (the "Colours" settings for subtitles), unless they are the defaults,
 * which are made for a dark picture: then the page's own, readable over white bubbles.
 */
function wordColours(w: WatchSettings): React.CSSProperties {
  const c = w.colours;
  if (c.monochrome) return { '--m-fresh': '#111', '--m-learning': '#111' } as React.CSSProperties;
  const own = (value: string, stock: string) => (value && value.toLowerCase() !== stock ? value : undefined);
  const fresh = own(c.fresh, '#6cb6ff');
  const learning = own(c.learning, '#ffb454');
  return { ...(fresh && { '--m-fresh': fresh }), ...(learning && { '--m-learning': learning }) } as React.CSSProperties;
}

/** Pages loaded ahead on each side of what is shown. */
const AHEAD = 2;
/** Wheel turns are at least this far apart. */
const WHEEL_MS = 400;

interface Editing {
  page: number;
  block: number;
  value: string;
}

export function Reading({ volumeId, start, highlight, onBack, onWords, onMoved }: { volumeId: string; start?: number; highlight?: number; onBack: () => void; onWords: (id: string) => void; onMoved: (id: string, page: number) => void }) {
  const t = useT();
  const watching = useStored<WatchSettings>('watching', loadWatching, DEFAULT_WATCHING);
  const [volume, setVolume] = useState<MangaVolume | null>();
  const [series, setSeries] = useState<MangaSeries>();
  const [sizes, setSizes] = useState<PageSize[]>([]);
  const [texts, setTexts] = useState<Map<number, MangaPageText>>(new Map());
  const [reading, setReading] = useState<MangaReading>();
  const [page, setPage] = useState(0);
  const [showText, setShowText] = useState(false);
  const [urls, setUrls] = useState<Map<number, string>>(new Map());
  const [stage, setStage] = useState({ width: 0, height: 0 });
  const [ocr, setOcr] = useState<OcrAvailability>();
  const [job, setJob] = useState<ReadJob>();
  /** W59: whether the queue is reading this volume now (or will next). */
  const [jobRunning, setJobRunning] = useState(false);
  /** W59 (MANGA-18): pages read before manga-ocr was downloaded (when it is). */
  const [betterPages, setBetterPages] = useState(0);
  /** W59 (MANGA-12): sound effects and side notes shown. */
  const [sideText, setSideText] = useState(false);
  const [download, setDownload] = useState<{ done: number; total: number }>();
  const [readingPage, setReadingPage] = useState<number>();
  const [editing, setEditing] = useState<Editing>();
  const [toast, showToast, hideToast] = useToast();
  const stageRef = useRef<HTMLDivElement>(null);
  const pageEls = useRef(new Map<number, HTMLElement>());
  const viewRef = useRef<MangaView | undefined>(undefined);
  /** The latest `goTo`, for the view's bubble keys (they go on to the next page). */
  const goToRef = useRef<(page: number) => void>(() => {});
  const urlsRef = useRef(new Map<number, string>());
  const lastWheel = useRef(0);
  const shownRef = useRef<number[]>([]);
  const highlighted = useRef(false);
  const [viewReady, setViewReady] = useState(0);

  // ---------------------------------------------------------------- loading the volume
  useEffect(() => {
    let alive = true;
    void (async () => {
      const v = await getVolume(volumeId);
      if (!alive) return;
      if (!v) return setVolume(null);
      const [s, list, textMap, state, prefs] = await Promise.all([getSeries(v.series), pageSizes(volumeId), textsOf(volumeId), loadMangaReading(volumeId), loadPrefs()]);
      if (!alive) return;
      const ordered = list.sort((a, b) => a.index - b.index);
      setSeries(s);
      setSizes(ordered);
      setTexts(textMap);
      const fresh = !state.read.length && state.page === 0 && !state.marked.length;
      const initial: MangaReading = fresh ? { ...state, view: prefs.view, fit: prefs.fit } : state;
      setReading(initial);
      setShowText(prefs.showText);
      setSideText(Boolean(prefs.sideText));
      setPage(clampPage(start ?? initial.page, v.pages));
      setVolume(v);
      void updateVolume(volumeId, (x) => ({ ...x, opened: Date.now() }));
      const availability = await ocrAvailability(v.lang);
      setOcr(availability);
      const stored = await jobFor(v);
      if (!alive) return;
      setJob(stored);
      setJobRunning(volumeJobs.has(v.id));
      if (availability.kind === 'ready' && availability.status.better?.ready) setBetterPages(await pagesFor(v, 'better'));
    })().catch(() => alive && setVolume(null));
    return () => {
      alive = false;
    };
  }, [volumeId, start]);

  useEffect(() => {
    const name = volume ? (volume.number !== undefined && series ? t('manga.library.volumeName', { series: series.title, n: volume.number }) : volume.title) : '';
    document.title = name ? t('manga.documentTitleVolume', { title: name }) : t('manga.documentTitle');
  }, [volume, series, t]);

  // Object URLs are given back when the screen goes.
  useEffect(
    () => () => {
      for (const u of urlsRef.current.values()) URL.revokeObjectURL(u);
      urlsRef.current.clear();
    },
    [],
  );

  const view: PageView = reading?.view ?? 'single';
  const fit: PageFit = reading?.fit ?? 'height';
  const direction: Direction = volume?.direction ?? 'rtl';
  const spreads = useMemo(() => spreadsOf(sizes, reading?.coverAlone ?? true), [sizes, reading?.coverAlone]);
  const shown = useMemo(() => {
    if (!sizes.length) return [];
    if (view === 'scroll') return sizes.map((_, i) => i);
    if (view === 'spread') return spreads[spreadOf(spreads, page)] ?? [page];
    return [page];
  }, [view, sizes, spreads, page]);
  const onScreen = useMemo(() => (view === 'scroll' ? [page] : shown), [view, page, shown]);
  shownRef.current = onScreen;

  // ---------------------------------------------------------------- the stage's size, pictures
  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const measure = () => setStage({ width: el.clientWidth, height: el.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [volume]);

  const wanted = useMemo(() => {
    if (!sizes.length) return [];
    const lo = Math.max(0, Math.min(...onScreen) - AHEAD);
    const hi = Math.min(sizes.length - 1, Math.max(...onScreen) + AHEAD + (view === 'spread' ? 1 : 0));
    return Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);
  }, [onScreen, sizes.length, view]);

  useEffect(() => {
    if (!volume) return;
    let alive = true;
    void (async () => {
      const map = urlsRef.current;
      let changed = false;
      for (const i of wanted) {
        if (map.has(i)) continue;
        const p = await getPage(volume.id, i);
        if (!alive) return;
        if (p?.blob) {
          map.set(i, URL.createObjectURL(p.blob));
          changed = true;
        }
      }
      // Pictures far away are let go (a long volume would otherwise keep every page in memory).
      const keep = new Set(wanted);
      for (const [i, u] of map) {
        if (!keep.has(i) && Math.abs(i - (onScreen[0] ?? 0)) > AHEAD * 4) {
          URL.revokeObjectURL(u);
          map.delete(i);
          changed = true;
        }
      }
      if (changed) setUrls(new Map(map));
    })();
    return () => {
      alive = false;
    };
  }, [wanted, volume, onScreen]);

  // ---------------------------------------------------------------- the words over the pages
  const keyHints = useMemo(() => {
    const keys = resolveKeys(watching.shortcuts);
    const k = (a: Parameters<typeof keys.get>[0]) => keys.get(a) ?? '–';
    return { prevLine: k('prevLine'), nextLine: k('nextLine'), prevWord: k('prevWord'), nextWord: k('nextWord') };
  }, [watching.shortcuts]);
  const lang = volume?.lang;
  // W65 (AI-17): meanings prepared with AI help for this volume
  const prepared = useMemo(() => new PreparedSenses(lang ?? ''), [lang]);
  const title = volume ? (volume.number !== undefined && series ? t('manga.library.volumeName', { series: series.title, n: volume.number }) : volume.title) : '';
  useEffect(() => {
    const root = stageRef.current;
    if (!volume || !lang || !root) return;
    const v = new MangaView({
      root,
      lang,
      volumeId: volume.id,
      title,
      direction: volume.direction,
      hoverDelayMs: watchingFor(watching, lang).hoverDelayMs, // W70 (UX-13)
      prepared,
      popupTheme: matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light',
      keys: resolveKeys(watching.shortcuts),
      pages: volume.pages,
      sideText,
      onToast: showToast,
      placeUrl: (p, b) => placeUrl(volume.id, p, b),
      goToPage: (p) => goToRef.current(p),
    });
    viewRef.current = v;
    setViewReady((n) => n + 1);
    return () => {
      v.destroy();
      viewRef.current = undefined;
    };
    // One view per volume and language; settings reach it through `update`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [volume?.id, lang]);

  useEffect(() => {
    viewRef.current?.update({ hoverDelayMs: watchingFor(watching, lang).hoverDelayMs, keys: resolveKeys(watching.shortcuts), direction, title, sideText });
  }, [watching, direction, title, viewReady, sideText]);

  // W55 (DISC-13): time spent on the volume, in the immersion time log.
  useImmersionTime('manga', lang, volume ? `manga:${volume.id}` : undefined);

  // Each page drawn gets its text layer; pages no longer drawn let theirs go.
  useEffect(() => {
    const v = viewRef.current;
    if (!v) return;
    const drawn = new Set<number>();
    // In the strip only the pages near the screen are read (a long volume would analyse every page).
    const near = view === 'scroll' ? new Set(wanted) : undefined;
    for (const i of shown) {
      if (near && !near.has(i)) continue;
      const el = pageEls.current.get(i);
      if (!el) continue;
      const img = el.querySelector('img') ?? undefined;
      v.attach(i, el, img, texts.get(i));
      drawn.add(i);
    }
    for (const i of v.attached()) if (!drawn.has(i)) v.detach(i);
    if (!highlighted.current && highlight !== undefined && drawn.has(page)) {
      highlighted.current = true;
      requestAnimationFrame(() => v.highlight(page, highlight));
    }
  }, [shown, texts, urls, viewReady, highlight, page, view, wanted]);

  // ---------------------------------------------------------------- moving through the volume
  const save = useCallback(
    (next: number, past: number[]) => {
      if (!volume) return;
      void updateMangaReading(volume.id, (s) => {
        const moved = { ...s, page: next };
        return past.length ? addReadPages(moved, past, (p) => pageChars(texts.get(p))).state : moved;
      }).then(setReading);
    },
    [volume, texts],
  );

  const goTo = useCallback(
    (target: number) => {
      if (!volume) return;
      const next = clampPage(target, volume.pages);
      if (next === page) return;
      // Pages left behind going forward count as read.
      const past = next > page ? (view === 'spread' ? shownRef.current : view === 'scroll' ? Array.from({ length: next - page }, (_, i) => page + i) : [page]) : [];
      setPage(next);
      save(next, past);
      if (view === 'scroll') pageEls.current.get(next)?.scrollIntoView({ block: 'start' });
    },
    [volume, page, view, save],
  );

  goToRef.current = goTo;

  const turn = useCallback(
    (delta: 1 | -1) => {
      if (view === 'spread') {
        const at = spreadOf(spreads, page) + delta;
        const s = spreads[at];
        if (s) goTo(s[0]!);
      } else goTo(page + delta);
    },
    [view, spreads, page, goTo],
  );

  // Left and right follow the reading direction: in a right-to-left volume, left is the next page.
  const leftward = useCallback(() => turn(direction === 'rtl' ? 1 : -1), [turn, direction]);
  const rightward = useCallback(() => turn(direction === 'rtl' ? -1 : 1), [turn, direction]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || editing) return;
      const target = event.target as Element | null;
      if (target?.closest?.('input, textarea, select, [contenteditable], [role="slider"], [role="radiogroup"], [role="radio"], [role="listbox"], [role="tablist"], [role="tab"], [data-slot="segmented-control"]')) return;
      const scrollView = view === 'scroll';
      if (event.key === 'ArrowLeft') leftward();
      else if (event.key === 'ArrowRight') rightward();
      else if (!scrollView && (event.key === 'PageDown' || (event.key === ' ' && !viewRef.current?.isOpen))) turn(1);
      else if (!scrollView && event.key === 'PageUp') turn(-1);
      else if (event.key === 'Home') goTo(0);
      else if (event.key === 'End') goTo((volume?.pages ?? 1) - 1);
      else return;
      event.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [leftward, rightward, turn, goTo, view, volume, editing]);

  // The wheel turns pages in the paged views, once the page cannot scroll further that way.
  useEffect(() => {
    const el = stageRef.current;
    if (!el || view === 'scroll') return;
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || Math.abs(event.deltaY) < Math.abs(event.deltaX)) return;
      const down = event.deltaY > 0;
      const canScroll = down ? el.scrollTop + el.clientHeight < el.scrollHeight - 2 : el.scrollTop > 2;
      if (canScroll) return;
      event.preventDefault();
      const now = Date.now();
      if (now - lastWheel.current < WHEEL_MS) return;
      lastWheel.current = now;
      turn(down ? 1 : -1);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [view, turn, volume]);

  // In the strip, the page at the top of the screen is the place.
  useEffect(() => {
    const el = stageRef.current;
    if (!el || view !== 'scroll') return;
    let timer = 0;
    const onScroll = () => {
      clearTimeout(timer);
      timer = window.setTimeout(() => {
        const top = el.getBoundingClientRect().top + el.clientHeight * 0.3;
        let current = 0;
        for (const [i, p] of pageEls.current) if (p.getBoundingClientRect().top <= top) current = Math.max(current, i);
        if (current !== page) {
          const past = current > page ? Array.from({ length: current - page }, (_, i) => page + i) : [];
          setPage(current);
          save(current, past);
        }
      }, 150);
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      clearTimeout(timer);
      el.removeEventListener('scroll', onScroll);
    };
  }, [view, page, save]);

  // Opening the strip goes to the remembered page once.
  const scrolledTo = useRef(false);
  useEffect(() => {
    if (view !== 'scroll' || scrolledTo.current || !stage.width) return;
    scrolledTo.current = true;
    requestAnimationFrame(() => pageEls.current.get(page)?.scrollIntoView({ block: 'start' }));
  }, [view, stage.width, page]);

  const onStageClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if (view === 'scroll' || (event.target as Element).closest('.mblock')) return;
    const r = event.currentTarget.getBoundingClientRect();
    const x = (event.clientX - r.left) / r.width;
    if (x < 0.3) leftward();
    else if (x > 0.7) rightward();
  };

  // ---------------------------------------------------------------- settings
  const changeReading = (patch: Partial<MangaReading>) => {
    if (!volume) return;
    setReading((r) => (r ? { ...r, ...patch } : r));
    void updateMangaReading(volume.id, (s) => ({ ...s, ...patch }));
    if (patch.view || patch.fit) void savePrefs({ ...(patch.view && { view: patch.view }), ...(patch.fit && { fit: patch.fit }) });
    if (patch.view) scrolledTo.current = false;
  };
  const changeDirection = (next: Direction) => {
    if (!volume) return;
    setVolume({ ...volume, direction: next });
    void updateVolume(volume.id, (v) => ({ ...v, direction: next }));
  };

  // ---------------------------------------------------------------- reading pictures
  const pageText = useCallback((index: number, text: MangaPageText) => setTexts((m) => new Map(m).set(index, text)), []);

  const ensureReady = async (): Promise<boolean> => {
    if (!volume || !ocr) return false;
    if (ocr.kind === 'unavailable') return false;
    if (ocr.kind === 'ready') return true;
    // Asked from the click: the browser shows its prompt only then.
    const granted = await requestVoiceAccess().catch(() => false);
    if (!granted) {
      showToast({ text: t('manga.ocr.noAccess') });
      return false;
    }
    setDownload({ done: 0, total: ocr.status.downloadBytes });
    try {
      await mangaOcr().prepare(volume.lang, (done, total) => setDownload({ done, total }));
      setOcr(await ocrAvailability(volume.lang));
      return true;
    } catch (error) {
      showToast({ text: t('manga.ocr.downloadFailed'), detail: error instanceof Error ? error.message : String(error) });
      return false;
    } finally {
      setDownload(undefined);
    }
  };

  const aiOn = useAiOn(); // W72 (AI-16)
  const [failedPages, setFailedPages] = useState<ReadonlySet<number>>(new Set());
  const readThisPage = async (index: number) => {
    if (!volume || readingPage !== undefined) return;
    if (!(await ensureReady())) return;
    setReadingPage(index);
    try {
      const text = await readPageText(volume, index);
      pageText(index, text);
      showToast({ text: text.blocks.length ? t('manga.ocr.pageDone', { count: text.blocks.length }) : t('manga.ocr.pageEmpty') });
    } catch (error) {
      showToast({ text: t('manga.ocr.pageFailed'), detail: error instanceof Error ? error.message : String(error) });
      setFailedPages((s) => new Set(s).add(index)); // W72
    } finally {
      setReadingPage(undefined);
    }
  };

  // W59: the volume is read by the manga page's one queue (lib/manga/jobs.ts), which the library uses
  // too; this screen follows it.
  const volumeKey = volume?.id;
  useEffect(() => {
    if (!volumeKey) return;
    return volumeJobs.subscribe((event) => {
      if (event.type === 'page') {
        if (event.volume === volumeKey) pageText(event.index, event.text);
        return;
      }
      if (event.job.volume !== volumeKey) return;
      setJob(event.job);
      setJobRunning(event.job.state === 'running' && volumeJobs.has(volumeKey));
      if (event.job.state === 'done' && event.job.mode === 'better') setBetterPages(0);
    });
  }, [volumeKey, pageText]);

  const startJob = useCallback(
    async (mode?: ReadJob['mode']) => {
      if (!volume) return;
      setJobRunning(true);
      await volumeJobs.start(volume.id, mode);
      setJobRunning(volumeJobs.has(volume.id));
    },
    [volume],
  );

  const readVolume = async () => {
    if (!(await ensureReady())) return;
    void startJob();
  };

  const readAgainBetter = async () => {
    if (!volume) return;
    await volumeJobs.pause(volume.id);
    void startJob('better');
  };

  // W65 (READ-24): the text read shows that the volume's language was chosen wrong: offer the right one.
  // (each screenshot of a day has a language of its own: only the one shown is looked at)
  const textHere = texts.get(page);
  const other = useMemo(() => (volume ? otherLanguage(volume, volume.screenshots ? (textHere ? [textHere] : []) : texts.values()) : undefined), [volume, texts, textHere]);
  const readAs = async (language: string) => {
    if (!volume) return;
    await volumeJobs.pause(volume.id);
    const moved = await moveScreenshot(volume, page, language);
    if (moved) {
      void volumeJobs.start(moved.volume.id);
      return onMoved(moved.volume.id, moved.page);
    }
    const changed = await updateVolume(volume.id, (v) => ({ ...v, lang: language }));
    if (!changed) return;
    setVolume(changed);
    setOcr(await ocrAvailability(language));
    setJobRunning(true);
    await volumeJobs.start(volume.id, 'all');
    setJobRunning(volumeJobs.has(volume.id));
  };

  // A volume left reading when the page was closed goes on where it stopped.
  const resumed = useRef(false);
  useEffect(() => {
    if (resumed.current || !job || !ocr || ocr.kind !== 'ready' || job.state !== 'running' || volumeJobs.has(job.volume)) return;
    resumed.current = true;
    void startJob();
  }, [job, ocr, startJob]);

  // ---------------------------------------------------------------- correcting a bubble (MANGA-09)
  const openEditor = () => {
    const at = viewRef.current?.current;
    const text = at && texts.get(at.page);
    const block = at && text?.blocks[at.block];
    if (!at || !block) return showToast({ text: t('manga.correct.pickFirst') });
    viewRef.current?.close();
    setEditing({ page: at.page, block: at.block, value: blockLines(block).join('\n') });
  };

  const fixCards = async (index: number, block: number, text: MangaPageText) => {
    if (!volume) return 0;
    const b = text.blocks[block];
    if (!b) return 0;
    try {
      const { fixed } = await callModule<{ fixed: number }>({ type: 'manga:fixCards', lang: volume.lang, volume: volume.id, page: index, block, sentence: joinBlock(b, volume.lang).text });
      return fixed;
    } catch {
      return 0;
    }
  };

  const saveCorrection = async (lines: string[]) => {
    if (!volume || !editing) return;
    const { page: index, block } = editing;
    let previous: string[] | undefined;
    let changed = false;
    const next = await updateText(volume.id, index, (text) => {
      const r = correctBlock(text, block, lines);
      previous = r.previous;
      changed = r.changed;
      return r.text;
    });
    setEditing(undefined);
    if (!next || !changed) return;
    pageText(index, next);
    const fixed = await fixCards(index, block, next);
    showToast({
      text: t('manga.correct.saved'),
      detail: fixed ? t('manga.correct.cardsFixed', { count: fixed }) : undefined,
      undo: () =>
        void (async () => {
          const back = await updateText(volume.id, index, (text) => restoreBlock(text, block, previous));
          if (!back) return;
          pageText(index, back);
          await fixCards(index, block, back);
          showToast({ text: t('manga.correct.undone') });
        })(),
    });
  };

  // ---------------------------------------------------------------- marking pages as read
  const markRead = async () => {
    const v = viewRef.current;
    if (!v || !volume || !reading) return;
    try {
      const state = await loadMangaReading(volume.id);
      const fresh = onScreen.filter((p) => !state.marked.includes(p) && texts.get(p)?.blocks.length);
      if (!fresh.length) return showToast({ text: onScreen.some((p) => texts.get(p)?.blocks.length) ? t('manga.markRead.already') : t('manga.markRead.noText') });
      const words = await v.markRead(fresh);
      setReading(await updateMangaReading(volume.id, (s) => markPagesOnce(s, fresh, words).state));
      showToast({ text: words ? t('manga.markRead.done', { count: words }) : t('manga.markRead.none') });
    } catch (error) {
      showToast({ text: t('manga.markRead.failed'), detail: error instanceof Error ? error.message : String(error) });
    }
  };

  // ---------------------------------------------------------------- drawing
  if (volume === null) {
    return (
      <main className="manga-start">
        <p role="alert">{t('manga.missing')}</p>
        <Button onClick={onBack}>{t('manga.backName')}</Button>
      </main>
    );
  }

  const pageBox = (i: number, count: number, ratioSum: number): { width: number; height: number } => {
    const s = sizes[i];
    if (!s) return { width: 0, height: 0 };
    const ar = s.width / Math.max(1, s.height);
    // Whole pixels, a little inside the stage, so a fitted page never makes the stage scroll.
    const W = Math.max(200, Math.floor(stage.width) - 12);
    const H = Math.max(200, Math.floor(stage.height) - 12);
    if (fit === 'original') return { width: s.width, height: s.height };
    if (view === 'scroll') return fit === 'width' ? { width: Math.min(W, s.width * 2), height: Math.min(W, s.width * 2) / ar } : { width: H * ar, height: H };
    if (fit === 'width') {
      const h = W / Math.max(0.1, ratioSum);
      return { width: h * ar, height: h };
    }
    // Fit the height, but never wider than the screen.
    const h = Math.min(H, W / Math.max(0.1, ratioSum));
    return { width: h * ar, height: h };
  };

  const ratioSum = shown.length && view !== 'scroll' ? shown.reduce((n, i) => n + (sizes[i] ? sizes[i]!.width / Math.max(1, sizes[i]!.height) : 0), 0) : 1;
  const total = volume?.pages ?? 0;
  const done = reading ? volumeProgress({ read: reading.read, page }, total) : 0;
  const shownText = onScreen.find((p) => !texts.get(p));
  const noTextHere = shownText !== undefined;
  // W72 (AI-16): a page this computer's reader failed on, found nothing on, read badly, or has no way to read.
  const forAi = aiOn ? onScreen.find((p) => readPoorly(texts.get(p)) || (!texts.get(p) && (ocr?.kind === 'unavailable' || failedPages.has(p)))) : undefined;
  const keepAiText = async (index: number, text: MangaPageText) => {
    if (!volume) return;
    const before = texts.get(index);
    try {
      await putText(volume.id, index, text);
    } catch (error) {
      return showToast({ text: t('manga.ocr.pageFailed'), detail: error instanceof Error ? error.message : String(error) });
    }
    pageText(index, text);
    showToast({
      text: text.blocks.length ? t('aiWriting.page.done', { count: text.blocks.length }) : t('aiWriting.page.empty'),
      undo: () =>
        void (before ? putText(volume.id, index, before) : removeText(volume.id, index)).then(() =>
          setTexts((m) => {
            const next = new Map(m);
            if (before) next.set(index, before);
            else next.delete(index);
            return next;
          }),
        ),
    });
  };
  const pagesLabel = onScreen.length > 1 ? t('manga.pageOfPair', { a: Math.min(...onScreen) + 1, b: Math.max(...onScreen) + 1, total }) : t('manga.pageOf', { page: page + 1, total });

  return (
    <main className={`manga-reader view-${view} fit-${fit} dir-${direction}${showText ? ' show-text' : ''}`} style={wordColours(watching)}>
      <header className="manga-bar">
        <Button data-variant="ghost" aria-label={t('manga.backName')} onClick={onBack}>
          ← {t('manga.back')}
        </Button>
        <h1 className="manga-title" lang={volume?.lang}>
          {title || t('manga.loading')}
        </h1>
        <Button data-variant="ghost" aria-label={t(direction === 'rtl' ? 'manga.nextPage' : 'manga.previousPage')} onClick={leftward}>
          ‹
        </Button>
        <span className="page-number" aria-live="polite">
          {pagesLabel}
        </span>
        <Button data-variant="ghost" aria-label={t(direction === 'rtl' ? 'manga.previousPage' : 'manga.nextPage')} onClick={rightward}>
          ›
        </Button>
        <Progress className="manga-progress" value={Math.round(done * 100)} max={100} format={() => t('manga.progress.value', { percent: formatPercent(done) })}>
          <ProgressLabel className="visually-hidden">{t('manga.progress.label')}</ProgressLabel>
          <ProgressTrack>
            <ProgressIndicator />
          </ProgressTrack>
          <ProgressValue className="muted" />
        </Progress>
        <Button title={t('manga.markRead.hint')} onClick={() => void markRead()}>
          {t('manga.markRead')}
        </Button>
        <Button onClick={() => volume && onWords(volume.id)}>{t('manga.wordsButton')}</Button>
      </header>

      {volume && reading && (
        <Collapsible className="manga-tools">
          <CollapsibleTrigger>{t('manga.tools.button')}</CollapsibleTrigger>
          <CollapsiblePanel>
            <div className="tools-grid">
              <Field>
                <FieldLabel>{t('manga.view.label')}</FieldLabel>
                <SegmentedControl value={view} onValueChange={(v) => v && changeReading({ view: v as PageView })} aria-label={t('manga.view.label')}>
                  <SegmentedControlIndicator />
                  <SegmentedControlItem value="single">{t('manga.view.single')}</SegmentedControlItem>
                  <SegmentedControlItem value="spread">{t('manga.view.spread')}</SegmentedControlItem>
                  <SegmentedControlItem value="scroll">{t('manga.view.scroll')}</SegmentedControlItem>
                </SegmentedControl>
              </Field>
              <Field>
                <FieldLabel>{t('manga.fit.label')}</FieldLabel>
                <SegmentedControl value={fit} onValueChange={(v) => v && changeReading({ fit: v as PageFit })} aria-label={t('manga.fit.label')}>
                  <SegmentedControlIndicator />
                  <SegmentedControlItem value="width">{t('manga.fit.width')}</SegmentedControlItem>
                  <SegmentedControlItem value="height">{t('manga.fit.height')}</SegmentedControlItem>
                  <SegmentedControlItem value="original">{t('manga.fit.original')}</SegmentedControlItem>
                </SegmentedControl>
              </Field>
              <Field>
                <FieldLabel>{t('manga.direction.label')}</FieldLabel>
                <SegmentedControl value={direction} onValueChange={(v) => v && changeDirection(v as Direction)} aria-label={t('manga.direction.label')}>
                  <SegmentedControlIndicator />
                  <SegmentedControlItem value="rtl">{t('manga.direction.rtl')}</SegmentedControlItem>
                  <SegmentedControlItem value="ltr">{t('manga.direction.ltr')}</SegmentedControlItem>
                </SegmentedControl>
              </Field>
              {view === 'spread' && <Toggle label={t('manga.coverAlone')} hint={t('manga.coverAloneHint')} checked={reading.coverAlone} onChange={(v) => changeReading({ coverAlone: v })} />}
              <Toggle
                label={t('manga.showText')}
                hint={t('manga.showTextHint')}
                checked={showText}
                onChange={(v) => {
                  setShowText(v);
                  void savePrefs({ showText: v });
                }}
              />
              <Toggle
                label={t('mangaMore.side.label')}
                hint={t('mangaMore.side.hint')}
                checked={sideText}
                onChange={(v) => {
                  setSideText(v);
                  void savePrefs({ sideText: v });
                }}
              />
              {total > 1 && (
                <Field className="page-slider">
                  <Slider value={page + 1} min={1} max={total} step={1} locale={getLocale()} onValueCommit={(v) => goTo((v as number) - 1)}>
                    <div className="row">
                      <FieldLabel>{t('manga.goTo')}</FieldLabel>
                      <SliderValue />
                    </div>
                    <SliderControl>
                      <SliderTrack>
                        <SliderIndicator />
                        <SliderThumb aria-label={t('manga.goTo')} />
                      </SliderTrack>
                    </SliderControl>
                  </Slider>
                </Field>
              )}
            </div>
            <p className="muted">{t('manga.unknownMark')}</p>
            {volume.textPages > 0 && (
              <PrepareText label={t('readMore.ai.volume')} intro={t('readMore.ai.intro')} jobs={(signal) => volumeAiJobs(prepared, volume, signal)} onPrepared={() => prepared.forget()} />
            )}
          </CollapsiblePanel>
        </Collapsible>
      )}

      <div className="manga-text-tools">
        <Button onClick={openEditor}>{t('manga.correct.button')}</Button>
        {ocr && ocr.kind !== 'unavailable' && noTextHere && (
          <Button disabled={readingPage !== undefined || download !== undefined} focusableWhenDisabled onClick={() => void readThisPage(shownText!)}>
            {readingPage !== undefined ? t('manga.ocr.readingPage') : t('manga.ocr.readPage')}
          </Button>
        )}
        {ocr && ocr.kind !== 'unavailable' && job && job.total > 0 && job.state !== 'done' && (
          <>
            {jobRunning ? (
              <Button onClick={() => volume && void volumeJobs.pause(volume.id)}>{t('manga.ocr.pause')}</Button>
            ) : (
              <Button disabled={download !== undefined} focusableWhenDisabled onClick={() => void readVolume()}>
                {job.done > 0 ? t('manga.ocr.resume') : t('manga.ocr.readVolume')}
              </Button>
            )}
            {(job.done > 0 || jobRunning) && (
              <Progress className="job-progress" value={job.total ? Math.round((job.done / job.total) * 100) : null} max={100} format={() => t('manga.ocr.jobProgress', { done: job.done, total: job.total })}>
                <ProgressLabel className="visually-hidden">{t('manga.ocr.jobLabel')}</ProgressLabel>
                <ProgressTrack>
                  <ProgressIndicator />
                </ProgressTrack>
                <ProgressValue className="muted" />
              </Progress>
            )}
            {job.state === 'failed' && <span className="error">{t('manga.ocr.jobFailed', { error: job.error ?? '' })}</span>}
          </>
        )}
        {ocr?.kind === 'ready' && ocr.status.better?.ready && betterPages > 0 && !jobRunning && (
          <Button title={t('mangaMore.again.hint')} onClick={() => void readAgainBetter()}>
            {t('mangaMore.again.button', { count: betterPages })}
          </Button>
        )}
        {ocr && ocr.kind !== 'unavailable' && ocr.status.better && !ocr.status.better.ready && noTextHere && !download && <span className="muted">{t('mangaMore.better.offer', { size: formatBytes(ocr.status.better.size, getLocale()) })}</span>}
        {ocr?.kind === 'download' && noTextHere && !download && <span className="muted">{t('manga.ocr.needsDownload', { size: formatBytes(ocr.status.downloadBytes, getLocale()), licence: ocr.status.licence })}</span>}
        {download && <span className="muted" role="status">{t('manga.ocr.downloading', { done: formatBytes(download.done, getLocale()), total: formatBytes(download.total, getLocale()) })}</span>}
        {ocr?.kind === 'unavailable' && noTextHere && <span className="muted">{t('manga.ocr.unavailable', { language: languageName(volume?.lang ?? '') })}</span>}
        {/* W72 (AI-16) */}
        {forAi !== undefined && volume && <ReadPage key={forAi} lang={volume.lang} volume={volume.id} page={forAi} onRead={(text) => void keepAiText(forAi, text)} />}
        {onScreen.some((p) => readByAi(texts.get(p))) && (
          <span className="muted">
            <AiTag /> {t('aiWriting.page.label')}
          </span>
        )}
        {other && volume && (
          <span className="other-language" role="status">
            {t('readMore.otherLanguage', { language: languageName(other) })}
            <Button onClick={() => void readAs(other)}>{t('readMore.otherLanguage.switch', { language: languageName(other) })}</Button>
          </span>
        )}
        <span className="manga-keys muted">
          <span className="by-keys"><Rich text={t('manga.keys', keyHints)} tags={KBD} /></span>
          <span className="by-touch">{t('comfortPages.touch.keys')}</span>
          {reading && reading.readChars > 0 && (
            <>
              {t('common.separator')}
              {t('manga.progress.chars', { count: reading.readChars })}
            </>
          )}
        </span>
      </div>

      <div ref={stageRef} className="manga-stage" role="region" aria-label={t('manga.pages')} tabIndex={0} onClick={onStageClick}>
        <div className="manga-pages">
          {shown.map((i) => {
            const raw = pageBox(i, shown.length, ratioSum);
            const box = { width: Math.floor(raw.width), height: Math.floor(raw.height) };
            const src = urls.get(i);
            return (
              <div
                key={i}
                className={`mpage${texts.get(i)?.blocks.length ? ' has-text' : ''}`}
                data-p={i}
                style={{ width: `${box.width}px`, height: `${box.height}px` }}
                ref={(el) => {
                  if (el) pageEls.current.set(i, el);
                  else pageEls.current.delete(i);
                }}
              >
                {src ? <img src={src} alt={t('manga.pageAlt', { page: i + 1 })} draggable={false} decoding="async" /> : <div className="mpage-wait" aria-hidden="true" />}
              </div>
            );
          })}
        </div>
      </div>

      {editing && volume && (
        <aside className="manga-editor" aria-labelledby="editor-heading">
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void saveCorrection(linesOf(editing.value));
            }}
          >
            <h2 id="editor-heading">{t('manga.correct.heading', { page: editing.page + 1 })}</h2>
            <Field>
              <FieldLabel>{t('manga.correct.label')}</FieldLabel>
              <Textarea value={editing.value} onValueChange={(value: string) => setEditing({ ...editing, value })} rows={Math.max(3, editing.value.split('\n').length + 1)} lang={volume.lang} autoResize autoFocus />
              <FieldDescription>{t('manga.correct.hint')}</FieldDescription>
            </Field>
            <p className="muted read-as">
              {t('manga.correct.readAs')} <span lang={volume.lang}>{texts.get(editing.page)?.blocks[editing.block]?.lines.join(' / ')}</span>
            </p>
            <div className="row-buttons">
              <Button type="submit" data-variant="solid">
                {t('manga.correct.save')}
              </Button>
              {texts.get(editing.page)?.blocks[editing.block]?.corrected && <Button onClick={() => void saveCorrection(texts.get(editing.page)!.blocks[editing.block]!.lines)}>{t('manga.correct.useRead')}</Button>}
              <Button data-variant="ghost" onClick={() => setEditing(undefined)}>
                {t('manga.correct.cancel')}
              </Button>
            </div>
          </form>
        </aside>
      )}

      <Toast toast={toast} onClose={hideToast} />
    </main>
  );
}
