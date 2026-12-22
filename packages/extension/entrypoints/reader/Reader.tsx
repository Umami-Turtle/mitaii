/**
 * The reader page (wave 9, W46; wave 10, W52): read pasted text, text, Markdown and HTML files, EPUB
 * books, PDFs with text (READ-04) and web pages (READ-02, from the right-click menu, READ-20) with the
 * same word colouring, popup and cards as subtitles (READ-01, READ-03, READ-05, READ-06, READ-07,
 * READ-16, READ-18).
 *
 * The start screen opens a text and lists the books and texts kept (removable), with the reading time
 * and words read in all. The reading screen's controls are ui-sdk parts; the text itself is plain DOM
 * drawn by `ReaderView` (lib/reader/view.ts), for speed on long texts. Wave 10 adds pages (READ-05),
 * the word cursor (READ-19), bookmarks, highlights and notes (READ-07), what is in the text and what
 * to learn first (READ-08, READ-09) and reading aloud (READ-11). Everything is stored in the browser
 * (lib/reader/store.ts).
 *
 * `?doc=<id>&ch=<chapter>&b=<paragraph>` opens a text at a place (a card's "where it was read");
 * `?inbox=<id>` takes a selection or a page handed over by the right-click menu (lib/reader/inbox.ts).
 */
import { textDirection } from '../../lib/overlay/direction.ts'; // W56 (LANG-07)
import type { KnowledgeState } from '@mitaii/engine/view';
import { Button } from '@ui-sdk/react/button';
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from '@ui-sdk/react/collapsible';
import { Field, FieldDescription, FieldLabel } from '@ui-sdk/react/field';
import { FileInput, FileInputDropzone, FileInputTrigger } from '@ui-sdk/react/file-input';
import { Progress, ProgressIndicator, ProgressLabel, ProgressTrack, ProgressValue } from '@ui-sdk/react/progress';
import { SegmentedControl, SegmentedControlIndicator, SegmentedControlItem } from '@ui-sdk/react/segmented-control';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@ui-sdk/react/select';
import { Textarea } from '@ui-sdk/react/textarea';
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { browser } from 'wxt/browser';
import type { MineRequest } from '../../lib/cards.ts';
import { formatPercent, languageName } from '../../lib/i18n/format.ts';
import { KBD, Rich, useT } from '../../lib/i18n/react.tsx';
import { recordHeardWords } from '../../lib/knowledge/messages.ts'; // W54 (KNOW-19)
import { loadOverlayWords, OVERLAY_WORDS_DEFAULTS, type OverlayWordSettings } from '../../lib/overlay/settings.ts';
import { DEFAULT_SETTINGS, LANGUAGES, loadSettings, send, type Settings } from '../../lib/protocol.ts';
import { analysedKeys, analyseText, emptyAnalysis, estimate, usable, type BookAnalysis, type ListedWord } from '../../lib/reader/analysis.ts';
import { fromSelection } from '../../lib/reader/article.ts';
import { addressIn, askAccess } from '../../lib/reader/fetch-page.ts'; // W65
import { keepPage } from '../../lib/reader/open-address.ts'; // W65
import { TranslationPanel } from './TranslationPanel.tsx'; // W65
import { isParallelFile, loadParallel, type ParallelRow } from '../../lib/reader/parallel.ts'; // W65
import { NextChapter } from './NextChapter.tsx'; // W65
import { Feeds } from './Feeds.tsx'; // W65 (READ-15)
import { FromAddress } from './FromAddress.tsx'; // W65
import { fromFile, fromText, READER_ACCEPT, ReaderImportError, type Opened } from '../../lib/reader/import.ts';
import { sweepInbox, takeInbox } from '../../lib/reader/inbox.ts';
import { canBeVertical, LOOK_LIMITS, lookVars, normalizeLook, startingLook } from '../../lib/reader/look.ts';
import { library } from '../../lib/library/client.ts'; // W55 (DISC-13)
import { addMark, addReadingTime, bookmarkAt, marksOf, newMarkId, quote, readingTimeToAdd, readingTotals, removeMark, updateMark } from '../../lib/reader/marks.ts';
import { addRead, markOnce, progressOf, startPosition } from '../../lib/reader/progress.ts';
import { ReadAloud, type AloudStatus } from '../../lib/reader/read-aloud.ts';
import { DEFAULT_READER_SETTINGS, loadReaderSettings, saveReaderSettings, type ReaderSettings } from '../../lib/reader/settings.ts';
import { EasierPanel } from '../../lib/ai/EasierPanel.tsx'; // W72 (AI-12)
import { PrepareText, useAiOn } from '../../lib/ai/PrepareText.tsx';
import { MAX_PASSAGE } from '../../lib/ai/writing.ts'; // W72
import { PreparedSenses } from '../../lib/ai/text-senses.ts';
import { chapterJobs } from '../../lib/reader/ai-chapter.ts';
import { getAnalysis, getChapter, getDoc, getFiles, listDocs, loadReading, putAnalysis, removeDoc, saveDoc, updateDoc, updateReading } from '../../lib/reader/store.ts';
import type { Look, MarkColour, Position, ReaderDoc, ReaderMark, ReadingState } from '../../lib/reader/types.ts';
import { ReaderView, type Place, type ReaderToast, type Selected } from '../../lib/reader/view.ts';
import { resolveKeys } from '../../lib/shortcuts.ts';
import { DEFAULT_WATCHING, loadWatching, modeSettings, normalizeWatching, type WatchSettings } from '../../lib/watching.ts';
import { watchingFor } from '../../lib/per-language.ts'; // W70 (UX-13)
import type { ScanFacts } from '../../lib/manga/scanned.ts';
import { PictureChapter } from './PictureChapter.tsx'; // W65
import { ScanQuestion } from './ScanQuestion.tsx'; // W65
import { aloudProblem, AloudBar, formatReadingTime, MarksPanel, Range, SelectionBar, SettingSwitch, WordsPanel } from './tools.tsx';

const url = (path: string) => (browser.runtime.getURL as (p: string) => string)(path);

/** Where the page opens: a text at a place, or the start screen. */
export function parsePlace(search: string): { id?: string; start?: Position } {
  const q = new URLSearchParams(search);
  const id = q.get('doc') ?? undefined;
  if (!id) return {};
  const ch = Number(q.get('ch'));
  const b = Number(q.get('b'));
  return { id, start: q.has('ch') && Number.isFinite(ch) ? { chapter: ch, block: Number.isFinite(b) ? b : 0 } : undefined };
}

export function placeUrl(id: string, chapter: number, block: number): string {
  return `${url('/reader.html')}?doc=${encodeURIComponent(id)}&ch=${chapter}&b=${block}`;
}

function problemText(error: unknown, t: ReturnType<typeof useT>): string {
  if (error instanceof ReaderImportError) return t(`reader.problem.${error.reason}`);
  return t('reader.problem.other', { error: error instanceof Error ? error.message : String(error) });
}

/** W65 (READ-14): what the text area needs to show a translation. */
const parallelOf = (doc: ReaderDoc, rows: ParallelRow[], settings: Pick<ReaderSettings, 'parallel' | 'parallelClear'>) => (doc.parallel && rows.length ? { rows, lang: doc.parallel.lang, mode: settings.parallel ?? 'beside', clear: settings.parallelClear === true } : undefined);

/** Keeps a newly opened text in the library, with the look the last one had. */
async function keepOpened(opened: Opened): Promise<void> {
  const last = (await loadReaderSettings()).lastLook;
  await saveDoc(opened.doc, opened.chapters, opened.files);
  await updateReading(opened.doc.id, (s) => ({ ...s, look: startingLook(last, opened.doc.lang, opened.doc.direction) }));
}

/** The learner's settings that the reader follows, kept up to date. */
function useStored<T>(key: string, load: () => Promise<T>, fallback: T): T {
  const [value, setValue] = useState<T>(fallback);
  useEffect(() => {
    let alive = true;
    void load().then((v) => alive && setValue(v), () => {});
    const onChange = (changes: Record<string, unknown>, area: string) => {
      if (area === 'local' && key in changes) void load().then((v) => alive && setValue(v), () => {});
    };
    browser.storage.onChanged.addListener(onChange);
    return () => {
      alive = false;
      browser.storage.onChanged.removeListener(onChange);
    };
  }, [key, load]);
  return value;
}

export function Reader({ search = location.search }: { search?: string }) {
  const [place, setPlace] = useState(() => parsePlace(search));
  const [inbox, setInbox] = useState(() => new URLSearchParams(search).get('inbox') ?? undefined);
  const settings = useStored<Settings>('settings', loadSettings, DEFAULT_SETTINGS);

  useEffect(() => {
    const onPop = () => {
      setInbox(undefined);
      setPlace(parsePlace(location.search));
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const open = useCallback((id: string, chapter?: number) => {
    history.pushState(null, '', `?doc=${encodeURIComponent(id)}`);
    setPlace({ id, ...(chapter && { start: { chapter, block: 0 } }) });
  }, []);
  const back = useCallback(() => {
    history.pushState(null, '', location.pathname);
    setInbox(undefined);
    setPlace({});
  }, []);

  if (inbox)
    return (
      <InboxScreen
        id={inbox}
        onOpened={(id, chapter) => {
          history.replaceState(null, '', `?doc=${encodeURIComponent(id)}`);
          setInbox(undefined);
          setPlace({ id, ...(chapter && { start: { chapter, block: 0 } }) });
        }}
        onStart={back}
      />
    );
  return place.id ? <ReadingScreen key={place.id} id={place.id} start={place.start} onBack={back} /> : <StartScreen learning={settings.targetLang} onOpen={open} />;
}

// ------------------------------------------------------------------ READ-20: from the right-click menu

function InboxScreen({ id, onOpened, onStart }: { id: string; onOpened: (doc: string, chapter?: number) => void; onStart: () => void }) {
  const t = useT();
  const [problem, setProblem] = useState<string>();
  const [link, setLink] = useState<string>(); // W65 (READ-26)
  const started = useRef(false);
  useEffect(() => {
    document.title = t('reader.documentTitle');
    // Once: the item is taken out of storage (twice would find it gone).
    if (started.current) return;
    started.current = true;
    void (async () => {
      void sweepInbox().catch(() => {});
      const item = await takeInbox(id);
      if (!item) return setProblem(t('readerTools.inbox.gone'));
      if (item.problem === 'blocked' && !item.text?.trim()) return setProblem(t('readerTools.inbox.blocked'));
      if (item.problem === 'empty') return setProblem(t('readerTools.inbox.empty'));
      if (item.kind === 'link') return setLink(item.url ?? '');
      const learning = (await loadSettings()).targetLang;
      if (item.kind === 'page' && item.html) {
        const kept = await keepPage({ html: item.html, url: item.url ?? '', title: item.title, lang: item.lang }, learning, keepOpened);
        return onOpened(kept.id, kept.chapter);
      }
      const opened = fromSelection({ text: item.text, html: item.html }, learning, { url: item.url, title: item.title, lang: item.lang });
      await keepOpened(opened);
      onOpened(opened.doc.id);
    })().catch((error) => setProblem(problemText(error, t)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  return (
    <main className="reader-start">
      <h1>{t('reader.heading')}</h1>
      {link !== undefined ? (
        <FromAddress url={link} keep={keepOpened} onOpened={(kept) => onOpened(kept.id, kept.chapter)} onCancel={onStart} />
      ) : problem ? (
        <>
          <p role="alert" className="error">
            {problem}
          </p>
          <Button onClick={onStart}>{t('readerTools.inbox.toStart')}</Button>
        </>
      ) : (
        <p role="status" className="muted">
          {t('readerTools.inbox.opening')}
        </p>
      )}
    </main>
  );
}

// ------------------------------------------------------------------ the start screen

function StartScreen({ learning, onOpen }: { learning: string; onOpen: (id: string, chapter?: number) => void }) {
  const t = useT();
  const [docs, setDocs] = useState<{ doc: ReaderDoc; reading: ReadingState }[]>();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [confirming, setConfirming] = useState<string>();
  /** W65 (READ-26): a web address pasted instead of a text. */
  const [address, setAddress] = useState<{ url: string; asked: Promise<boolean> }>();

  const refresh = useCallback(async () => {
    const list = await listDocs();
    setDocs(await Promise.all(list.map(async (doc) => ({ doc, reading: await loadReading(doc.id) }))));
  }, []);
  useEffect(() => {
    document.title = t('reader.documentTitle');
    void refresh().catch(() => setDocs([]));
  }, [refresh, t]);

  /** W65 (READ-24): a book of page pictures waiting for its language. */
  const [scan, setScan] = useState<{ file: File; facts: ScanFacts }>();

  const keep = async (make: () => Opened | Promise<Opened>, file?: File) => {
    setBusy(true);
    setProblem('');
    setScan(undefined);
    try {
      const opened = await make();
      await keepOpened(opened);
      onOpen(opened.doc.id);
    } catch (error) {
      // W59, W65 (READ-24): a book of page pictures opens in the manga reader, which reads them; its
      // language is asked for first
      if (file && error instanceof ReaderImportError && error.reason === 'noTextLayer') {
        const { describeScan } = await import('../../lib/manga/scanned.ts'); // only for a scan
        setScan({ file, facts: await describeScan(file, learning) });
        return;
      }
      setProblem(problemText(error, t));
    } finally {
      setBusy(false);
    }
  };

  const openScanAs = async (choice: { lang: string; comic: boolean }) => {
    if (!scan) return;
    setBusy(true);
    try {
      const { openScan } = await import('../../lib/manga/scanned.ts');
      const volume = await openScan(scan.file, choice);
      location.assign(`${url('/manga.html')}?v=${encodeURIComponent(volume.id)}`);
    } catch (error) {
      setScan(undefined);
      setProblem(t('mangaMore.scan.failed', { error: error instanceof Error ? error.message : String(error) }));
      setBusy(false);
    }
  };

  const remove = async (id: string) => {
    setConfirming(undefined);
    await removeDoc(id);
    await refresh();
  };

  const totals = docs ? readingTotals(docs.map((d) => d.reading)) : undefined;

  return (
    <main className="reader-start">
      <header>
        <h1>{t('reader.heading')}</h1>
        <p className="muted">{t('reader.intro')}</p>
        {/* W48 (MANGA-01): manga and comics have their own page. */}
        <p>
          <a href={url('/manga.html')}>{t('manga.readerLink')}</a>
        </p>
      </header>

      <section className="open" aria-labelledby="open-heading">
        <h2 id="open-heading" className="visually-hidden">
          {t('reader.open')}
        </h2>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const url = addressIn(text);
            // (the site is asked for in this very click)
            if (url) setAddress({ url, asked: askAccess(url) });
            else if (text.trim()) void keep(() => fromText(text, learning));
          }}
        >
          <Field>
            <FieldLabel>{t('reader.paste.label')}</FieldLabel>
            <Textarea className="paste" value={text} onValueChange={(v: string) => setText(v)} rows={6} autoResize />
            <FieldDescription>{t('reader.paste.hint')}</FieldDescription>
          </Field>
          <div className="row-buttons">
            <Button type="submit" data-variant="solid" disabled={busy || !text.trim()} focusableWhenDisabled>
              {t('reader.paste.read')}
            </Button>
            <FileInput
              accept={READER_ACCEPT}
              value={[]}
              onValueChange={(_, details) => details.added[0] && void keep(() => fromFile(details.added[0] as File, learning), details.added[0] as File)}
              onReject={() => setProblem(t('reader.problem.unsupported'))}
            >
              <FileInputTrigger>{t('reader.file.choose')}</FileInputTrigger>
              <FileInputDropzone target="document" data-variant="overlay">
                <p>{t('reader.file.drop')}</p>
              </FileInputDropzone>
            </FileInput>
          </div>
          <p className="muted">{t('reader.file.hint')}</p>
          {busy && !scan && (
            <p role="status" className="muted">
              {t('reader.opening')}
            </p>
          )}
          {problem && (
            <p role="alert" className="error">
              {problem}
            </p>
          )}
        </form>
        {address && <FromAddress key={address.url} url={address.url} asked={address.asked} keep={keepOpened} onOpened={(kept) => onOpen(kept.id, kept.chapter)} onCancel={() => setAddress(undefined)} />}
        {scan && <ScanQuestion key={scan.facts.title} facts={scan.facts} busy={busy} onOpen={(choice) => void openScanAs(choice)} onCancel={() => setScan(undefined)} />}
      </section>

      <section className="library" aria-labelledby="library-heading">
        <h2 id="library-heading">{t('reader.library.heading')}</h2>
        {docs && !docs.length && <p className="muted">{t('reader.library.empty')}</p>}
        {totals && totals.ms >= 60_000 && <p className="muted reader-totals">{t('readerTools.totals', { time: formatReadingTime(totals.ms, t), words: t('reader.progress.words', { count: totals.words }) })}</p>}
        <ul>
          {docs?.map(({ doc, reading }) => {
            const title = doc.title || t('reader.library.untitled');
            const position = startPosition(reading.position, doc.chapters.length);
            const done = reading.position ? progressOf(doc.chapters.map((c) => c.chars), position.chapter, reading.position.share ?? 0) : 0;
            const facts = [
              t(`reader.kind.${doc.kind}`),
              doc.source?.site,
              languageName(doc.lang),
              doc.author,
              doc.chapters.length > 1 && t('reader.library.chapters', { count: doc.chapters.length }),
              reading.readChars > 0 && t('reader.progress.chars', { count: reading.readChars }),
              done > 0 && t('reader.progress.value', { percent: formatPercent(done) }),
              (reading.readingMs ?? 0) >= 60_000 && t('readerTools.time.read', { time: formatReadingTime(reading.readingMs ?? 0, t) }),
              reading.known !== undefined && t('readerTools.known', { percent: formatPercent(reading.known) }),
            ].filter(Boolean);
            return (
              <li key={doc.id} className="doc">
                <div className="doc-text">
                  <span className="doc-title" lang={doc.lang}>
                    {title}
                  </span>
                  <span className="muted">{facts.join(t('common.separator'))}</span>
                </div>
                {confirming === doc.id ? (
                  <div className="confirm" role="group" aria-label={t('reader.library.removeName', { title })}>
                    <span>{t('reader.library.confirm', { title })}</span>
                    <Button data-variant="solid" onClick={() => void remove(doc.id)}>
                      {t('reader.library.confirmRemove')}
                    </Button>
                    <Button onClick={() => setConfirming(undefined)}>{t('reader.library.keep')}</Button>
                  </div>
                ) : (
                  <div className="row-buttons">
                    <Button data-variant="solid" aria-label={t('reader.library.readName', { title })} onClick={() => onOpen(doc.id)}>
                      {t('reader.library.read')}
                    </Button>
                    <Button data-variant="ghost" aria-label={t('reader.library.removeName', { title })} onClick={() => setConfirming(doc.id)}>
                      {t('reader.library.remove')}
                    </Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </section>

      {/* W65 (READ-15): below the learner's own texts, closed until a feed was added. */}
      <Feeds
        learning={learning}
        docs={docs?.map((d) => d.doc) ?? NO_DOCS}
        onOpen={onOpen}
        onRead={(url) => {
          setAddress({ url, asked: askAccess(url) });
          document.querySelector('.reader-start > .open')?.scrollIntoView({ block: 'nearest' });
        }}
      />
    </main>
  );
}

// ------------------------------------------------------------------ the reading screen

const NO_DOCS: readonly ReaderDoc[] = [];

/** Where to go once a chapter is drawn: a place, an anchor, or its last page. */
interface Jump {
  chapter: number;
  block?: number;
  offset?: number;
  anchor?: string;
  atEnd?: boolean;
}

/** How much of the text the analysis has looked through. */
const analysedShare = (analysis: BookAnalysis, chars: readonly number[]) => {
  const total = chars.reduce((a, b) => a + b, 0) || 1;
  return chars.reduce((n, c, i) => n + (analysis.chapters[i] ? c : 0), 0) / total;
};

/** The learner's states for many words, asked a part at a time. */
async function statesFor(lang: string, keys: readonly string[]): Promise<Record<string, KnowledgeState>> {
  const out: Record<string, KnowledgeState> = {};
  for (let i = 0; i < keys.length; i += 2000) Object.assign(out, await send({ type: 'states', lang, keys: keys.slice(i, i + 2000) }));
  return out;
}

function ReadingScreen({ id, start, onBack }: { id: string; start?: Position; onBack: () => void }) {
  const t = useT();
  const watching = useStored<WatchSettings>('watching', loadWatching, DEFAULT_WATCHING);
  const words = useStored<OverlayWordSettings>('overlayWords', loadOverlayWords, OVERLAY_WORDS_DEFAULTS);
  const readerSettings = useStored<ReaderSettings>('reader', loadReaderSettings, DEFAULT_READER_SETTINGS);
  const [doc, setDoc] = useState<ReaderDoc | null>();
  const [reading, setReading] = useState<ReadingState>();
  const [look, setLook] = useState<Look>();
  const [chapter, setChapter] = useState<number>();
  const [share, setShare] = useState(0);
  const [atBlock, setAtBlock] = useState(0);
  const [toast, setToast] = useState<ReaderToast & { at: number }>();
  const [files, setFiles] = useState<Map<string, string>>();
  const [page, setPage] = useState<{ page: number; pages: number }>();
  const [cursorWord, setCursorWord] = useState<string>();
  const aiOn = useAiOn(); // W72 (AI-12)
  const aiOnRef = useRef(aiOn);
  aiOnRef.current = aiOn;
  const [easier, setEasier] = useState<string>();
  const [selected, setSelected] = useState<{ sel: Selected; top: number; left: number }>();
  const [marksOpen, setMarksOpen] = useState(false);
  const [wordsOpen, setWordsOpen] = useState(false);
  const [noteFor, setNoteFor] = useState<string>();
  const [aloud, setAloud] = useState<{ status: AloudStatus; voice?: { name: string; builtIn: boolean; estimated: boolean } }>({ status: 'idle' });
  const [analysis, setAnalysis] = useState<BookAnalysis>();
  const [analysisShare, setAnalysisShare] = useState(0);
  const [analysisProblem, setAnalysisProblem] = useState<string>();
  const [states, setStates] = useState<Record<string, KnowledgeState>>({});
  const [mined, setMined] = useState<ReadonlySet<string>>(new Set());
  const scrollerRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<ReaderView | undefined>(undefined);
  const aloudRef = useRef<ReadAloud | undefined>(undefined);
  const chapterRef = useRef(0);
  const readingRef = useRef<ReadingState | undefined>(undefined);
  const firstShow = useRef(true);
  const pending = useRef<Jump | undefined>(undefined);
  const activity = useRef(Date.now());
  const [viewReady, setViewReady] = useState(0);
  readingRef.current = reading;

  // The text, where the learner was, its look, and its pictures as object URLs.
  useEffect(() => {
    let alive = true;
    let urls: string[] = [];
    void (async () => {
      const found = await getDoc(id);
      if (!alive) return;
      if (!found) return setDoc(null);
      const state = await loadReading(id);
      const blobs = await getFiles(id);
      if (!alive) return;
      const map = new Map([...blobs].filter(([path]) => !isParallelFile(path)).map(([path, blob]) => [path, URL.createObjectURL(blob)]));
      urls = [...map.values()];
      setFiles(map);
      setReading(state);
      setLook(normalizeLook(state.look, found.lang, startingLook((await loadReaderSettings()).lastLook, found.lang, found.direction)));
      const at = startPosition(start ?? state.position, found.chapters.length);
      chapterRef.current = at.chapter;
      setChapter(at.chapter);
      setDoc(found);
      void updateDoc(id, (d) => ({ ...d, opened: Date.now() }));
    })().catch(() => alive && setDoc(null));
    return () => {
      alive = false;
      for (const u of urls) URL.revokeObjectURL(u);
    };
  }, [id, start]);

  useEffect(() => {
    document.title = doc ? t('reader.documentTitleDoc', { title: doc.title || t('reader.library.untitled') }) : t('reader.documentTitle');
  }, [doc, t]);

  const showToast = useCallback((toast: ReaderToast) => setToast({ ...toast, at: Date.now() }), []);
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(undefined), toast.undo ? 12000 : 6000);
    return () => clearTimeout(timer);
  }, [toast]);

  // ---------------------------------------------------------------- READ-07: marks

  const changeReading = useCallback(
    (change: (s: ReadingState) => ReadingState) => {
      if (!doc) return Promise.resolve(undefined);
      return updateReading(doc.id, change).then((s) => (setReading(s), s));
    },
    [doc],
  );

  const toggleBookmark = () => {
    const view = viewRef.current;
    if (!view || !doc) return;
    const place = view.exactPlace();
    const shown = view.chapterShown;
    const existing = bookmarkAt(readingRef.current ?? { marks: [] }, shown, place.block);
    if (existing) {
      void changeReading((s) => removeMark(s, existing.id));
      showToast({ text: t('readerTools.bookmark.removed'), undo: () => void changeReading((s) => addMark(s, existing)) });
      return;
    }
    const mark: ReaderMark = { id: newMarkId(), kind: 'bookmark', chapter: shown, block: place.block, start: place.offset, end: place.offset, text: quote(view.textAt(place.block, place.offset)), created: Date.now() };
    void changeReading((s) => addMark(s, mark));
    showToast({ text: t('readerTools.bookmark.added'), undo: () => void changeReading((s) => removeMark(s, mark.id)) });
  };

  const highlight = (colour: MarkColour, withNote: boolean) => {
    const sel = selected?.sel ?? viewRef.current?.selection();
    const view = viewRef.current;
    if (!sel || !view) return;
    const mark: ReaderMark = {
      id: newMarkId(),
      kind: 'highlight',
      chapter: view.chapterShown,
      block: sel.block,
      start: sel.start,
      end: sel.end,
      ...(sel.endBlock !== sel.block && { endBlock: sel.endBlock }),
      colour,
      text: quote(sel.text),
      created: Date.now(),
    };
    document.getSelection()?.removeAllRanges();
    setSelected(undefined);
    void changeReading((s) => addMark(s, mark));
    if (withNote) {
      setMarksOpen(true);
      setNoteFor(mark.id);
    } else showToast({ text: t('readerTools.highlight.added'), undo: () => void changeReading((s) => removeMark(s, mark.id)) });
  };

  // W72 (AI-12): an easier version of the passage chosen, beside it.
  const showEasier = () => {
    const text = selected?.sel.text.trim();
    if (!text) return;
    if (text.length > MAX_PASSAGE) return showToast({ text: t('aiWriting.easier.tooLong', { max: MAX_PASSAGE }) });
    document.getSelection()?.removeAllRanges();
    setSelected(undefined);
    setEasier(text);
  };

  const jumpTo = (target: Jump) => {
    const view = viewRef.current;
    if (!view) return;
    if (target.chapter === view.chapterShown && target.anchor === undefined) {
      view.goToPlace({ block: target.block ?? 0, offset: target.offset ?? 0 });
    } else {
      pending.current = target;
      firstShow.current = false;
      if (target.chapter === chapter) setViewReady((n) => n + 1);
      else setChapter(target.chapter);
    }
    scrollerRef.current?.focus({ preventScroll: true });
  };

  // Callbacks the view calls, always with the newest state.
  const latest = useRef({ toggleBookmark, onEdge: (_: 1 | -1) => {} });
  latest.current.toggleBookmark = toggleBookmark;
  latest.current.onEdge = (direction) => {
    const n = doc?.chapters.length ?? 0;
    const now = chapterRef.current;
    if (direction > 0 && now < n - 1) jumpTo({ chapter: now + 1 });
    if (direction < 0 && now > 0) jumpTo({ chapter: now - 1, atEnd: true });
  };

  // The text area: one view per text and language.
  const lang = doc?.lang;
  // W65 (AI-17): meanings prepared with AI help for this text
  const prepared = useMemo(() => new PreparedSenses(lang ?? ''), [lang]);
  useEffect(() => {
    const scroller = scrollerRef.current;
    const content = contentRef.current;
    if (!doc || !lang || !scroller || !content) return;
    let positionTimer = 0;
    // The position is written 400 ms after scrolling stops, and at once when the page is left or
    // hidden, so closing the tab right after scrolling still keeps it.
    let pendingPosition: Position | undefined;
    // Another chapter is written at once: a short one is never scrolled, and may be left right away.
    let savedChapter = chapterRef.current;
    const savePosition = (show: boolean) => {
      clearTimeout(positionTimer);
      const position = pendingPosition;
      pendingPosition = undefined;
      if (!position) return;
      savedChapter = position.chapter;
      const saved = updateReading(doc.id, (s) => ({ ...s, position }));
      if (show) void saved.then(setReading);
    };
    // The place right now (scrolled less than 150 ms ago, it has not been told yet).
    const onHide = () => {
      if (document.visibilityState !== 'hidden') return;
      viewRef.current?.flushPosition();
      savePosition(true);
    };
    const onLeave = () => {
      viewRef.current?.flushPosition();
      savePosition(false);
    };
    window.addEventListener('pagehide', onLeave);
    document.addEventListener('visibilitychange', onHide);
    const view = new ReaderView({
      scroller,
      content,
      lang,
      docId: doc.id,
      title: doc.title,
      hoverDelayMs: watchingFor(watching, lang).hoverDelayMs, // W70 (UX-13)
      readings: modeSettings(watching).readings,
      chineseReading: words.chineseReading,
      wordMarks: words.wordMarks, // W75 (LANG-70)
      popupTheme: look?.theme === 'dark' ? 'dark' : 'light',
      keys: resolveKeys(watching.shortcuts),
      onToast: showToast,
      placeUrl: (c, b) => placeUrl(doc.id, c, b),
      onPosition: (block, part, offset) => {
        setShare(part);
        setAtBlock(block);
        clearTimeout(positionTimer);
        pendingPosition = { chapter: chapterRef.current, block, share: part, ...(offset ? { offset } : {}) };
        // A hidden page's timers are slowed to about once a second (reading aloud goes on there): at once.
        if (document.visibilityState === 'hidden' || chapterRef.current !== savedChapter) savePosition(true);
        else positionTimer = window.setTimeout(() => savePosition(true), 400);
      },
      onRead: (blocks) => {
        const chapterNow = chapterRef.current;
        void updateReading(doc.id, (s) => addRead(s, chapterNow, blocks).state).then(setReading);
      },
      onCursor: (word) => setCursorWord(word?.text),
      onPage: (p, n) => setPage({ page: p, pages: n }),
      onWordClick: (place) => {
        const reader = aloudRef.current;
        if (!reader?.active) return false;
        reader.jump(place);
        return true;
      },
      onBookmarkKey: () => latest.current.toggleBookmark(),
      prepared,
      onEdge: (direction) => latest.current.onEdge(direction),
      onActivity: () => {
        activity.current = Date.now();
      },
    });
    viewRef.current = view;
    // READ-11: reading aloud reads the chapter shown, through the view.
    aloudRef.current = new ReadAloud(lang, {
      sentenceAt: (p) => view.sentenceAt(p),
      sentenceNext: (s, d) => view.sentenceNext(s, d),
      wordsIn: (s) => view.wordsIn(s),
      setSpeech: (s) => view.setSpeech(s),
    }, {
      onStatus: (status, voice) => setAloud({ status, voice }),
      onError: (message) => showToast({ text: aloudProblem(message, lang, t) }),
      onEnd: () => showToast({ text: t('readerTools.aloud.end') }),
      // W54 (KNOW-19): a sentence read aloud counts as heard for its words.
      onSpoken: (sentence) => void view.keysIn(sentence).then((keys) => (keys.length > 0 ? recordHeardWords(lang, keys) : 0)).catch(() => 0),
    });
    setViewReady((n) => n + 1);
    return () => {
      savePosition(false);
      window.removeEventListener('pagehide', onLeave);
      document.removeEventListener('visibilitychange', onHide);
      aloudRef.current?.stop();
      aloudRef.current = undefined;
      view.destroy();
      viewRef.current = undefined;
    };
    // The view is made again only for another text or language; settings reach it through `update`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc?.id, lang]);

  useEffect(() => {
    viewRef.current?.update({
      hoverDelayMs: watchingFor(watching, lang).hoverDelayMs, // W70 (UX-13)
      readings: modeSettings(normalizeWatching(watching)).readings,
      chineseReading: words.chineseReading,
      wordMarks: words.wordMarks, // W75 (LANG-70)
      popupTheme: look?.theme === 'dark' ? 'dark' : 'light',
      keys: resolveKeys(normalizeWatching(watching).shortcuts),
    });
  }, [watching, words, look?.theme, viewReady]);

  useEffect(() => {
    if (readerSettings.aloudSpeed && aloudRef.current) aloudRef.current.setSpeed(readerSettings.aloudSpeed);
  }, [readerSettings.aloudSpeed, viewReady]);

  // Draw the chapter: at the remembered place the first time, at a place asked for (a bookmark, the
  // table of contents, the previous chapter's last page), or at its start.
  // A boolean, so the look arriving (undefined → false) does not draw the chapter again.
  const remote = look?.remoteImages === true;
  useEffect(() => {
    const view = viewRef.current;
    if (!view || chapter === undefined || !doc) return;
    let alive = true;
    chapterRef.current = chapter;
    void Promise.all([getChapter(doc.id, chapter), doc.parallel ? loadParallel(doc.id, chapter).catch(() => []) : []]).then(([html, rows]) => {
      if (!alive) return;
      setParallelRows({ chapter, rows }); // W65 (READ-14)
      view.setParallel(parallelOf(doc, rows, readerSettings));
      const first = firstShow.current ? startPosition(start ?? readingRef.current?.position, doc.chapters.length) : undefined;
      const jump = pending.current?.chapter === chapter ? pending.current : undefined;
      pending.current = undefined;
      // Pictures shown or hidden: the same place again.
      const keep = !firstShow.current && !jump && view.blockCount && view.chapterShown === chapter ? view.exactPlace() : undefined;
      firstShow.current = false;
      aloudRef.current?.stop();
      const target = jump ?? (first && first.chapter === chapter ? { block: first.block, offset: first.offset } : keep);
      view.show(html ?? '', chapter, { files, remoteImages: remote, block: target?.block, offset: target?.offset, anchor: jump?.anchor, atEnd: jump?.atEnd });
      view.setMarks(marksOf(readingRef.current ?? { marks: [] }));
      // Until the view tells where the reader is, the place being shown is where they are.
      setAtBlock(view.currentBlock);
      // The same for the progress: the remembered share, kept when only the pictures changed.
      if (!jump && !keep) setShare(first && first.chapter === chapter ? (first.share ?? 0) : 0);
    });
    return () => {
      alive = false;
    };
    // `reading` and `start` only matter the first time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chapter, doc?.id, files, remote, viewReady]);

  // W65 (READ-14): the translation added, removed or shown another way; the same words stay on screen.
  const [parallelRows, setParallelRows] = useState<{ chapter: number; rows: ParallelRow[] }>({ chapter: -1, rows: [] });
  const showParallel = useCallback(
    (next: ReaderDoc, rows: ParallelRow[], settings: Pick<ReaderSettings, 'parallel' | 'parallelClear'>) => {
      const view = viewRef.current;
      setParallelRows({ chapter: chapterRef.current, rows });
      if (!view) return;
      const place = view.exactPlace();
      view.setParallel(parallelOf(next, rows, settings));
      requestAnimationFrame(() => viewRef.current?.relayout(place));
    },
    [],
  );
  const changeParallel = (patch: Pick<ReaderSettings, 'parallel' | 'parallelClear'>) => {
    void saveReaderSettings(patch);
    if (doc) showParallel(doc, parallelRows.rows, { ...readerSettings, ...patch });
  };

  // Marks drawn as they change.
  useEffect(() => {
    viewRef.current?.setMarks(marksOf(reading ?? { marks: [] }));
  }, [reading?.marks]);

  // The bar over a selection in the text (READ-07).
  useEffect(() => {
    let timer = 0;
    const onSelection = () => {
      clearTimeout(timer);
      timer = window.setTimeout(() => {
        const sel = viewRef.current?.selection();
        const range = sel ? document.getSelection()?.getRangeAt(0) : undefined;
        if (!sel || !range) return setSelected(undefined);
        const r = typeof range.getBoundingClientRect === 'function' ? range.getBoundingClientRect() : { top: 50, left: 4 };
        setSelected({ sel, top: Math.max(4, r.top - 46), left: Math.min(Math.max(4, r.left), window.innerWidth - (aiOnRef.current ? 420 : 320)) });
      }, 120);
    };
    document.addEventListener('selectionchange', onSelection);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('selectionchange', onSelection);
    };
  }, []);

  // READ-07: reading time, counted while the page is in use (or reading aloud), never while idle.
  useEffect(() => {
    if (!doc) return;
    let last = Date.now();
    const tick = () => {
      const now = Date.now();
      const add = readingTimeToAdd(now - last, now - activity.current, document.visibilityState === 'visible', aloudRef.current?.status === 'playing');
      last = now;
      if (add > 0) void updateReading(doc.id, (s) => addReadingTime(s, add)).then(setReading);
      if (add > 0) void library.logTime('read', doc.lang, add, `reader:${doc.id}`).catch(() => {}); // W55 (DISC-13): the immersion time log
    };
    const timer = window.setInterval(tick, 15_000);
    const onHide = () => document.visibilityState === 'hidden' && tick();
    document.addEventListener('visibilitychange', onHide);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onHide);
      tick();
    };
  }, [doc?.id]);

  // READ-08: the whole text looked through in the background, a chapter at a time (kept, so it is done once).
  const refreshStates = useCallback(
    async (a: BookAnalysis) => {
      if (!doc) return;
      const found = await statesFor(a.lang, analysedKeys(a));
      setStates(found);
      const done = a.chapters.map((c, i) => (c ? i : -1)).filter((i) => i >= 0);
      if (a.done && done.length) {
        const known = estimate(a, (key) => found[key], done).ratio;
        void updateReading(doc.id, (s) => ({ ...s, known }));
      }
    },
    [doc],
  );
  useEffect(() => {
    if (!doc) return;
    let stopped = false;
    const openedAt = performance.now();
    setAnalysisProblem(undefined);
    void (async () => {
      const chars = doc.chapters.map((c) => c.chars);
      let a = await getAnalysis<BookAnalysis>(doc.id);
      if (!usable(a, doc.lang, doc.chapters.length)) a = emptyAnalysis(doc.id, doc.lang, doc.chapters.length);
      if (stopped) return;
      setAnalysis({ ...a });
      setAnalysisShare(analysedShare(a, chars));
      if (!a.done) {
        a = await analyseText(a, chars, {
          chapter: (i) => getChapter(doc.id, i),
          analyze: (lang, lines) => send({ type: 'analyze', lang, lines }),
          save: (x) => putAnalysis(x),
          onProgress: (x, part) => {
            if (stopped) return;
            setAnalysis({ ...x });
            setAnalysisShare(part);
          },
          stopped: () => stopped,
          // The words on screen first: the whole text waits a second after opening, and while the page
          // has words to analyse.
          ready: async () => {
            while (!stopped && (performance.now() - openedAt < 1000 || !viewRef.current?.blockCount || viewRef.current.busy)) await new Promise((r) => setTimeout(r, 120));
          },
        });
      }
      if (stopped) return;
      setAnalysis({ ...a });
      setAnalysisShare(1);
      await refreshStates(a);
    })().catch((error) => !stopped && setAnalysisProblem(error instanceof Error ? error.message : String(error)));
    return () => {
      stopped = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc?.id, doc?.lang]);

  // The learner's states again when the list is opened (words learned since).
  useEffect(() => {
    if (wordsOpen && analysis) void refreshStates(analysis).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wordsOpen]);

  // READ-09: a card from the word lists, with the sentence from the text.
  const mineWord = async (word: ListedWord) => {
    if (!doc) return;
    const { info } = word;
    const ex = info.example;
    const card: MineRequest = {
      lang: doc.lang,
      kind: 'word',
      itemKey: word.key,
      headword: info.headword,
      reading: info.reading,
      pos: info.pos,
      gloss: info.gloss,
      entryId: info.entryId,
      scene: {
        sentence: ex.sentence,
        marks: ex.marks,
        ...(ex.context && { context: ex.context }),
        source: { site: 'reader', id: doc.id, title: doc.title, url: placeUrl(doc.id, ex.chapter, ex.block), startMs: 0, endMs: 0 },
      },
    };
    try {
      const result = await send({ type: 'mine', card });
      const name = info.headword;
      if (result.outcome === 'duplicate') return showToast({ text: t('reader.card.duplicate', { name }) });
      setMined((m) => new Set([...m, word.key]));
      if (result.state) setStates((s) => ({ ...s, [word.key]: result.state! }));
      const undo = result.undo;
      showToast({
        text: result.outcome === 'sceneAdded' ? t('reader.card.sceneAdded', { name, n: result.card.scenes.length }) : t('reader.card.saved', { name }),
        detail: card.gloss,
        undo: undo
          ? () =>
              void send({ type: 'unmine', undo }).then(({ state }) => {
                setMined((m) => new Set([...m].filter((k) => k !== word.key)));
                if (state) setStates((s) => ({ ...s, [word.key]: state }));
                showToast({ text: t('reader.card.removed') });
              }, () => {})
          : undefined,
      });
    } catch (error) {
      showToast({ text: t('reader.card.failed'), detail: error instanceof Error ? error.message : String(error) });
    }
  };

  // ---------------------------------------------------------------- READ-11: reading aloud

  const startAloud = () => {
    const view = viewRef.current;
    const reader = aloudRef.current;
    if (!view || !reader) return;
    const place: Place = view.cursorPlace ?? view.exactPlace();
    void reader.start(place);
  };
  const changeSpeed = (speed: number) => {
    aloudRef.current?.setSpeed(speed);
    void saveReaderSettings({ aloudSpeed: speed });
  };

  // ---------------------------------------------------------------- look

  // A new look: kept for this text, and as the start for the next new one. Anything that moves the
  // text keeps the first character on screen first on screen (READ-05).
  const changeLook = (patch: Partial<Look>) => {
    if (!look || !doc) return;
    const place = viewRef.current?.exactPlace();
    const next = normalizeLook({ ...look, ...patch }, doc.lang, look);
    setLook(next);
    void updateReading(doc.id, (s) => ({ ...s, look: next }));
    const { remoteImages: _, ...rest } = next;
    void saveReaderSettings({ lastLook: rest });
    const moves = ['vertical', 'width', 'fontSize', 'lineHeight', 'font', 'paged'] as const;
    if (place && moves.some((k) => patch[k] !== undefined)) requestAnimationFrame(() => requestAnimationFrame(() => viewRef.current?.relayout(place)));
  };

  const changeLanguage = async (next: string) => {
    if (!doc || next === doc.lang) return;
    const updated = await updateDoc(doc.id, (d) => ({ ...d, lang: next }));
    if (updated) {
      firstShow.current = true;
      setLook((l) => (l ? normalizeLook(l, next, l) : l));
      setDoc(updated);
    }
  };

  const markRead = async () => {
    const view = viewRef.current;
    if (!view || !doc || chapter === undefined) return;
    try {
      const state = await loadReading(doc.id);
      const { blocks, words: count } = await view.markRead(new Set(state.marked[chapter] ?? []));
      if (!blocks.length) return showToast({ text: t('reader.markRead.already') });
      setReading(await updateReading(doc.id, (s) => markOnce(s, chapter, blocks, count).state));
      showToast({ text: count ? t('reader.markRead.done', { count }) : t('reader.markRead.none') });
    } catch (error) {
      showToast({ text: t('reader.markRead.failed'), detail: error instanceof Error ? error.message : String(error) });
    }
  };

  const style = useMemo(() => (look ? (lookVars(look, watching.colours) as CSSProperties) : undefined), [look, watching.colours]);

  if (doc === null) {
    return (
      <main className="reader-start">
        <p role="alert">{t('reader.missing')}</p>
        <Button onClick={onBack}>{t('reader.backName')}</Button>
      </main>
    );
  }

  const chapters = doc?.chapters ?? [];
  const chapterTitle = (i: number) => {
    const c = chapters[i];
    if (c?.title) return c.title;
    if (c?.pages) return c.pages[0] === c.pages[1] ? t('readerTools.pdf.page', { n: c.pages[0] }) : t('readerTools.pdf.pages', { first: c.pages[0], last: c.pages[1] });
    return t('reader.chapterUntitled', { n: i + 1 });
  };
  const done = doc && chapter !== undefined ? progressOf(chapters.map((c) => c.chars), chapter, share) : 0;
  const tocItems = doc?.toc.length ? doc.toc.map((e, i) => ({ value: `t${i}`, label: e.title, depth: e.depth, chapter: e.chapter, anchor: e.anchor })) : chapters.map((_, i) => ({ value: `c${i}`, label: chapterTitle(i), depth: 0, chapter: i, anchor: undefined as string | undefined }));
  const current = tocItems.find((e) => e.chapter === chapter && !e.anchor) ?? tocItems.find((e) => e.chapter === chapter);
  if (chapter !== undefined && !current) tocItems.push({ value: `c${chapter}`, label: chapterTitle(chapter), depth: 0, chapter, anchor: undefined });
  const languages = [...LANGUAGES.map((l) => l.code), ...(doc && !LANGUAGES.some((l) => l.code === doc.lang) ? [doc.lang] : [])];
  const vertical = Boolean(look?.vertical && doc && canBeVertical(doc.lang));
  const paged = Boolean(look?.paged);
  const marks = reading ? marksOf(reading) : [];
  const bookmarked = Boolean(reading && chapter !== undefined && bookmarkAt(reading, chapter, atBlock));
  const isCjk = /^(ja|zh)/.test(doc?.lang ?? '');
  const readStats = reading ? t('readerTools.stats', { time: formatReadingTime(reading.readingMs ?? 0, t), words: isCjk ? t('reader.progress.chars', { count: reading.readChars }) : t('reader.progress.words', { count: reading.readWords ?? 0 }) }) : '';
  // Pages run left to right in horizontal text; vertical text's next page is on the left.
  const edgeDirection = (side: 'left' | 'right'): 1 | -1 => ((side === 'right') !== vertical ? 1 : -1);

  return (
    <main className={`reader${look ? ` theme-${look.theme}` : ''}`} style={style}>
      <header className="reader-bar">
        <Button data-variant="ghost" aria-label={t('reader.backName')} onClick={onBack}>
          ← {t('reader.back')}
        </Button>
        <h1 className="reader-title" lang={doc?.lang} dir="auto" /* W56 (LANG-07): an Arabic or Hebrew title reads right to left */>
          {doc?.title || (doc ? t('reader.library.untitled') : t('reader.loading'))}
        </h1>
        {doc?.source && (
          <a className="source-link" href={doc.source.url} target="_blank" rel="noopener noreferrer" aria-label={t('readerTools.sourceName', { site: doc.source.site ?? doc.source.url })}>
            {t('readerTools.source', { site: doc.source.site ?? doc.source.url })}
          </a>
        )}
        {chapters.length > 1 && chapter !== undefined && (
          <div className="chapters">
            <Button data-variant="ghost" disabled={chapter <= 0} focusableWhenDisabled aria-label={t('reader.previous')} onClick={() => jumpTo({ chapter: chapter - 1 })}>
              ‹
            </Button>
            <Select
              value={(current ?? tocItems.find((e) => e.chapter === chapter))?.value ?? null}
              onValueChange={(value) => {
                const item = tocItems.find((e) => e.value === value);
                if (item) jumpTo({ chapter: item.chapter, anchor: item.anchor });
              }}
            >
              <SelectTrigger aria-label={t('reader.chapter')}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {tocItems.map((e) => (
                  <SelectItem key={e.value} value={e.value} lang={doc?.lang} style={{ paddingInlineStart: `${0.6 + e.depth}em` }}>
                    {e.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button data-variant="ghost" disabled={chapter >= chapters.length - 1} focusableWhenDisabled aria-label={t('reader.next')} onClick={() => jumpTo({ chapter: chapter + 1 })}>
              ›
            </Button>
          </div>
        )}
        {/* W65 (READ-17): a web novel goes on. */}
        {doc?.novel && chapter === chapters.length - 1 && (
          <NextChapter
            doc={doc}
            onAdded={(next, added) => {
              setDoc(next);
              jumpTo({ chapter: added });
            }}
            onNext={setDoc}
            onToast={showToast}
          />
        )}
        <Progress className="reader-progress" value={Math.round(done * 100)} max={100} getValueLabel={() => t('reader.progress.value', { percent: formatPercent(done) })}>
          <ProgressLabel className="visually-hidden">{t('reader.progress.label')}</ProgressLabel>
          <ProgressTrack>
            <ProgressIndicator />
          </ProgressTrack>
          <ProgressValue className="muted" />
        </Progress>
        <Button title={t('reader.markRead.hint')} onClick={() => void markRead()}>
          {t('reader.markRead')}
        </Button>
      </header>

      {look && doc && (
        <div className="reader-tools" role="group" aria-label={t('readerTools.tools')}>
          <Collapsible className="tool look">
            <CollapsibleTrigger>{t('reader.look.button')}</CollapsibleTrigger>
            <CollapsiblePanel>
              <div className="look-grid">
                <Range label={t('reader.look.size')} value={look.fontSize} {...LOOK_LIMITS.fontSize} onChange={(fontSize) => changeLook({ fontSize })} />
                <Range label={t('reader.look.lineHeight')} value={look.lineHeight} {...LOOK_LIMITS.lineHeight} format={{ maximumFractionDigits: 1, minimumFractionDigits: 1 }} onChange={(lineHeight) => changeLook({ lineHeight })} />
                <Range label={t('reader.look.width')} value={look.width} {...LOOK_LIMITS.width} onChange={(width) => changeLook({ width })} />
                <Field>
                  <FieldLabel>{t('reader.look.theme')}</FieldLabel>
                  <SegmentedControl value={look.theme} onValueChange={(v) => v && changeLook({ theme: v as Look['theme'] })} aria-label={t('reader.look.theme')}>
                    <SegmentedControlIndicator />
                    <SegmentedControlItem value="light">{t('reader.look.light')}</SegmentedControlItem>
                    <SegmentedControlItem value="sepia">{t('reader.look.sepia')}</SegmentedControlItem>
                    <SegmentedControlItem value="dark">{t('reader.look.dark')}</SegmentedControlItem>
                  </SegmentedControl>
                </Field>
                <Field>
                  <FieldLabel>{t('reader.look.font')}</FieldLabel>
                  <SegmentedControl value={look.font} onValueChange={(v) => v && changeLook({ font: v as Look['font'] })} aria-label={t('reader.look.font')}>
                    <SegmentedControlIndicator />
                    <SegmentedControlItem value="serif">{t('reader.look.serif')}</SegmentedControlItem>
                    <SegmentedControlItem value="sans">{t('reader.look.sans')}</SegmentedControlItem>
                  </SegmentedControl>
                </Field>
                <Field>
                  <FieldLabel>{t('reader.look.language')}</FieldLabel>
                  <Select value={doc.lang} onValueChange={(v) => v && void changeLanguage(String(v))}>
                    <SelectTrigger aria-label={t('reader.look.language')}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {languages.map((code) => (
                        <SelectItem key={code} value={code}>
                          {languageName(code)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
                <SettingSwitch label={t('readerTools.look.paged')} hint={t('readerTools.look.pagedHint')} checked={look.paged} onChange={(v) => changeLook({ paged: v })} />
                {canBeVertical(doc.lang) && <SettingSwitch label={t('reader.look.vertical')} hint={t('reader.look.verticalHint')} checked={look.vertical} onChange={(v) => changeLook({ vertical: v })} />}
                {canBeVertical(doc.lang) && <SettingSwitch label={t('reader.look.hideRuby')} hint={t('reader.look.hideRubyHint')} checked={readerSettings.hideKnownRuby} onChange={(v) => void saveReaderSettings({ hideKnownRuby: v })} />}
                {(doc.remoteImages ?? 0) > 0 && <SettingSwitch label={t('reader.look.remoteImages')} hint={t('reader.look.remoteImagesHint', { count: doc.remoteImages ?? 0 })} checked={look.remoteImages} onChange={(v) => changeLook({ remoteImages: v })} />}
              </div>
              <p className="muted">{t('reader.look.remembered')}</p>
            </CollapsiblePanel>
          </Collapsible>
          <Collapsible className="tool" open={marksOpen} onOpenChange={(open: boolean) => (setMarksOpen(open), open || setNoteFor(undefined))}>
            <CollapsibleTrigger>
              {t('readerTools.panel.marks')}
              {marks.length > 0 && <span className="muted"> ({marks.length})</span>}
            </CollapsibleTrigger>
            <CollapsiblePanel>
              <MarksPanel
                doc={doc}
                marks={marks}
                chapterTitle={chapterTitle}
                stats={readStats}
                noteFor={noteFor}
                onGo={(mark) => jumpTo({ chapter: mark.chapter, block: mark.block, offset: mark.start })}
                onRemove={(mark) => {
                  void changeReading((s) => removeMark(s, mark.id));
                  showToast({ text: mark.kind === 'bookmark' ? t('readerTools.bookmark.removed') : t('readerTools.highlight.removed'), undo: () => void changeReading((s) => addMark(s, mark)) });
                }}
                onChange={(mark, change) => void changeReading((s) => updateMark(s, mark.id, change))}
                onToast={showToast}
              />
            </CollapsiblePanel>
          </Collapsible>
          <Collapsible className="tool" open={wordsOpen} onOpenChange={(open: boolean) => setWordsOpen(open)}>
            <CollapsibleTrigger>{t('readerTools.panel.words')}</CollapsibleTrigger>
            <CollapsiblePanel>
              <PrepareText
                key={`${doc.id} ${chapter}`}
                label={t('readMore.ai.chapter')}
                intro={t('readMore.ai.intro')}
                jobs={(signal) => chapterJobs(prepared, doc.lang, doc.id, chapter ?? 0, signal)}
                onPrepared={() => prepared.forget()}
              />
              <WordsPanel doc={doc} analysis={analysis} share={analysisShare} problem={analysisProblem} states={states} chapter={chapter ?? 0} chapterTitle={chapterTitle} mined={mined} onMine={(word) => void mineWord(word)} />
            </CollapsiblePanel>
          </Collapsible>
          {/* W65 (READ-14) */}
          <Collapsible className="tool">
            <CollapsibleTrigger>{t('readMore.parallel.panel')}</CollapsibleTrigger>
            <CollapsiblePanel>
              <TranslationPanel
                doc={doc}
                chapter={chapter ?? 0}
                rows={parallelRows.chapter === chapter ? parallelRows.rows : []}
                settings={readerSettings}
                revealKey={resolveKeys(normalizeWatching(watching).shortcuts).get('revealTranslation') ?? 'W'}
                onSettings={changeParallel}
                onChanged={(next, rows) => {
                  setDoc(next);
                  if (chapterRef.current === (chapter ?? 0)) showParallel(next, rows, readerSettings);
                }}
                onToast={showToast}
              />
            </CollapsiblePanel>
          </Collapsible>
          <Button aria-label={bookmarked ? t('readerTools.bookmark.remove') : t('readerTools.bookmark.addName')} onClick={toggleBookmark}>
            {bookmarked ? t('readerTools.bookmark.remove') : t('readerTools.bookmark.add')}
          </Button>
          {aloud.status === 'idle' ? (
            <Button title={t('readerTools.aloud.startHint')} onClick={startAloud}>
              {t('readerTools.aloud.start')}
            </Button>
          ) : (
            <AloudBar
              lang={doc.lang}
              status={aloud.status}
              voice={aloud.voice}
              speed={aloudRef.current?.speed ?? readerSettings.aloudSpeed ?? 1}
              onPause={() => aloudRef.current?.pause()}
              onResume={() => aloudRef.current?.resume()}
              onSkip={(d) => aloudRef.current?.skip(d)}
              onStop={() => aloudRef.current?.stop()}
              onSpeed={changeSpeed}
            />
          )}
        </div>
      )}

      <p className="reader-keys muted">
        <span className="by-keys"><Rich text={t('reader.keys')} tags={KBD} /></span>
        <span className="by-touch">{t('comfortPages.touch.keys')}</span>
        {reading && reading.readChars > 0 && (
          <span className="read-count">
            {t('common.separator')}
            {isCjk ? t('reader.progress.chars', { count: reading.readChars }) : t('reader.progress.words', { count: reading.readWords ?? 0 })}
          </span>
        )}
        {paged && page && (
          <span className="page-count">
            {t('common.separator')}
            {t('readerTools.page.count', { page: page.page + 1, pages: page.pages })}
          </span>
        )}
      </p>

      {/* W65 (READ-24): a chapter that is only a picture. */}
      {doc?.kind === 'epub' && chapter !== undefined && chapters[chapter]?.chars === 0 && (files?.size ?? 0) > 0 && (
        <PictureChapter
          key={chapter}
          doc={doc}
          chapter={chapter}
          onRead={(next) => {
            setDoc(next);
            pending.current = { chapter };
            setViewReady((n) => n + 1);
            showToast({ text: t('readMore.picture.added') });
          }}
        />
      )}

      <div className="reader-stage">
        {paged && (
          <Button className="page-edge left" data-variant="ghost" aria-label={edgeDirection('left') > 0 ? t('readerTools.page.next') : t('readerTools.page.previous')} onClick={() => viewRef.current?.turn(edgeDirection('left'))}>
            ‹
          </Button>
        )}
        <div
          ref={scrollerRef}
          className={`reader-scroller${vertical ? ' vertical' : ''}${paged ? ' paged' : ''}${readerSettings.hideKnownRuby ? ' hide-known-ruby' : ''}${look?.font === 'sans' ? ' sans' : ''}`}
          role="region"
          aria-label={t('reader.text')}
          tabIndex={0}
        >
          <div ref={contentRef} className="reader-content" lang={doc?.lang} dir={doc ? textDirection(doc.lang) : undefined} />
        </div>
        {paged && (
          <Button className="page-edge right" data-variant="ghost" aria-label={edgeDirection('right') > 0 ? t('readerTools.page.next') : t('readerTools.page.previous')} onClick={() => viewRef.current?.turn(edgeDirection('right'))}>
            ›
          </Button>
        )}
      </div>

      {/* READ-19: the word under the cursor, for screen readers. */}
      <p className="visually-hidden" aria-live="polite">
        {cursorWord && <span lang={doc?.lang}>{cursorWord}</span>}
      </p>

      {selected && <SelectionBar top={selected.top} left={selected.left} onHighlight={highlight} onEasier={aiOn ? showEasier : undefined} />}
      {/* W72 (AI-12) */}
      {easier && doc && <EasierPanel lang={doc.lang} text={easier} onClose={() => setEasier(undefined)} />}

      {toast && (
        <div className="reader-toast" role="status" key={toast.at}>
          <span>
            <strong>{toast.text}</strong>
            {toast.detail && <span className="muted"> {toast.detail}</span>}
          </span>
          {toast.undo && (
            <Button
              onClick={() => {
                toast.undo?.();
                setToast(undefined);
              }}
            >
              {t('reader.undo')}
            </Button>
          )}
          <Button data-variant="ghost" aria-label={t('reader.dismiss')} onClick={() => setToast(undefined)}>
            ×
          </Button>
        </div>
      )}
    </main>
  );
}
