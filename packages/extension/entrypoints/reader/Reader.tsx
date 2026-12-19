/**
 * The reader page (wave 9, W46): read pasted text, text, Markdown and HTML files and EPUB books with
 * the same word colouring, popup and cards as subtitles (READ-01, READ-03, READ-05, READ-06, READ-07,
 * READ-16, READ-18).
 *
 * The start screen opens a text and lists the books and texts kept (removable). The reading screen's
 * controls are ui-sdk parts; the text itself is plain DOM drawn by `ReaderView` (lib/reader/view.ts),
 * for speed on long texts. Everything is stored in the browser (lib/reader/store.ts).
 *
 * `?doc=<id>&ch=<chapter>&b=<paragraph>` opens a text at a place (a card's "where it was read").
 */
import { Button } from '@ui-sdk/react/button';
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from '@ui-sdk/react/collapsible';
import { Field, FieldDescription, FieldLabel } from '@ui-sdk/react/field';
import { FileInput, FileInputDropzone, FileInputTrigger } from '@ui-sdk/react/file-input';
import { Progress, ProgressIndicator, ProgressLabel, ProgressTrack, ProgressValue } from '@ui-sdk/react/progress';
import { SegmentedControl, SegmentedControlIndicator, SegmentedControlItem } from '@ui-sdk/react/segmented-control';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@ui-sdk/react/select';
import { Slider, SliderControl, SliderIndicator, SliderThumb, SliderTrack, SliderValue } from '@ui-sdk/react/slider';
import { Switch, SwitchThumb } from '@ui-sdk/react/switch';
import { Textarea } from '@ui-sdk/react/textarea';
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { browser } from 'wxt/browser';
import { formatPercent, languageName } from '../../lib/i18n/format.ts';
import { getLocale } from '../../lib/i18n/index.ts';
import { KBD, Rich, useT } from '../../lib/i18n/react.tsx';
import { loadOverlayWords, OVERLAY_WORDS_DEFAULTS, type OverlayWordSettings } from '../../lib/overlay/settings.ts';
import { DEFAULT_SETTINGS, LANGUAGES, loadSettings, type Settings } from '../../lib/protocol.ts';
import { fromFile, fromText, READER_ACCEPT, ReaderImportError, type Opened } from '../../lib/reader/import.ts';
import { canBeVertical, LOOK_LIMITS, lookVars, normalizeLook, startingLook } from '../../lib/reader/look.ts';
import { addRead, markOnce, progressOf, startPosition } from '../../lib/reader/progress.ts';
import { DEFAULT_READER_SETTINGS, loadReaderSettings, saveReaderSettings, type ReaderSettings } from '../../lib/reader/settings.ts';
import { getChapter, getDoc, getFiles, listDocs, loadReading, removeDoc, saveDoc, updateDoc, updateReading } from '../../lib/reader/store.ts';
import type { Look, Position, ReaderDoc, ReadingState } from '../../lib/reader/types.ts';
import { ReaderView, type ReaderToast } from '../../lib/reader/view.ts';
import { DEFAULT_WATCHING, loadWatching, modeSettings, normalizeWatching, type WatchSettings } from '../../lib/watching.ts';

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
  const settings = useStored<Settings>('settings', loadSettings, DEFAULT_SETTINGS);

  useEffect(() => {
    const onPop = () => setPlace(parsePlace(location.search));
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const open = useCallback((id: string) => {
    history.pushState(null, '', `?doc=${encodeURIComponent(id)}`);
    setPlace({ id });
  }, []);
  const back = useCallback(() => {
    history.pushState(null, '', location.pathname);
    setPlace({});
  }, []);

  return place.id ? <ReadingScreen key={place.id} id={place.id} start={place.start} onBack={back} /> : <StartScreen learning={settings.targetLang} onOpen={open} />;
}

// ------------------------------------------------------------------ the start screen

function StartScreen({ learning, onOpen }: { learning: string; onOpen: (id: string) => void }) {
  const t = useT();
  const [docs, setDocs] = useState<{ doc: ReaderDoc; reading: ReadingState }[]>();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [confirming, setConfirming] = useState<string>();

  const refresh = useCallback(async () => {
    const list = await listDocs();
    setDocs(await Promise.all(list.map(async (doc) => ({ doc, reading: await loadReading(doc.id) }))));
  }, []);
  useEffect(() => {
    document.title = t('reader.documentTitle');
    void refresh().catch(() => setDocs([]));
  }, [refresh, t]);

  const keep = async (make: () => Opened | Promise<Opened>) => {
    setBusy(true);
    setProblem('');
    try {
      const opened = await make();
      const last = (await loadReaderSettings()).lastLook;
      await saveDoc(opened.doc, opened.chapters, opened.files);
      await updateReading(opened.doc.id, (s) => ({ ...s, look: startingLook(last, opened.doc.lang, opened.doc.direction) }));
      onOpen(opened.doc.id);
    } catch (error) {
      setProblem(problemText(error, t));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: string) => {
    setConfirming(undefined);
    await removeDoc(id);
    await refresh();
  };

  return (
    <main className="reader-start">
      <header>
        <h1>{t('reader.heading')}</h1>
        <p className="muted">{t('reader.intro')}</p>
      </header>

      <section className="open" aria-labelledby="open-heading">
        <h2 id="open-heading" className="visually-hidden">
          {t('reader.open')}
        </h2>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (text.trim()) void keep(() => fromText(text, learning));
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
              onValueChange={(_, details) => details.added[0] && void keep(() => fromFile(details.added[0] as File, learning))}
              onReject={() => setProblem(t('reader.problem.unsupported'))}
            >
              <FileInputTrigger>{t('reader.file.choose')}</FileInputTrigger>
              <FileInputDropzone target="document" data-variant="overlay">
                <p>{t('reader.file.drop')}</p>
              </FileInputDropzone>
            </FileInput>
          </div>
          <p className="muted">{t('reader.file.hint')}</p>
          {busy && (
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
      </section>

      <section className="library" aria-labelledby="library-heading">
        <h2 id="library-heading">{t('reader.library.heading')}</h2>
        {docs && !docs.length && <p className="muted">{t('reader.library.empty')}</p>}
        <ul>
          {docs?.map(({ doc, reading }) => {
            const title = doc.title || t('reader.library.untitled');
            const position = startPosition(reading.position, doc.chapters.length);
            const done = reading.position ? progressOf(doc.chapters.map((c) => c.chars), position.chapter, reading.position.share ?? 0) : 0;
            const facts = [t(`reader.kind.${doc.kind}`), languageName(doc.lang), doc.author, doc.chapters.length > 1 && t('reader.library.chapters', { count: doc.chapters.length }), reading.readChars > 0 && t('reader.progress.chars', { count: reading.readChars }), done > 0 && t('reader.progress.value', { percent: formatPercent(done) })].filter(Boolean);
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
    </main>
  );
}

// ------------------------------------------------------------------ the reading screen

function Range({ label, value, min, max, step, format, onChange }: { label: string; value: number; min: number; max: number; step: number; format?: Intl.NumberFormatOptions; onChange: (v: number) => void }) {
  return (
    <Field className="look-slider">
      <Slider value={value} min={min} max={max} step={step} format={format} locale={getLocale()} onValueChange={(v) => onChange(v as number)}>
        <div className="row">
          <FieldLabel>{label}</FieldLabel>
          <SliderValue />
        </div>
        <SliderControl>
          <SliderTrack>
            <SliderIndicator />
            <SliderThumb />
          </SliderTrack>
        </SliderControl>
      </Slider>
    </Field>
  );
}

function Toggle({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <Field className="setting">
      <div>
        <FieldLabel>{label}</FieldLabel>
        {hint && <FieldDescription>{hint}</FieldDescription>}
      </div>
      <Switch checked={checked} onCheckedChange={onChange}>
        <SwitchThumb />
      </Switch>
    </Field>
  );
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
  const [toast, setToast] = useState<ReaderToast & { at: number }>();
  const [files, setFiles] = useState<Map<string, string>>();
  const scrollerRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<ReaderView | undefined>(undefined);
  const chapterRef = useRef(0);
  const firstShow = useRef(true);
  const [viewReady, setViewReady] = useState(0);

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
      const map = new Map([...blobs].map(([path, blob]) => [path, URL.createObjectURL(blob)]));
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

  // The text area: one view per text and language.
  const lang = doc?.lang;
  useEffect(() => {
    const scroller = scrollerRef.current;
    const content = contentRef.current;
    if (!doc || !lang || !scroller || !content) return;
    let positionTimer = 0;
    // The position is written 400 ms after scrolling stops, and at once when the page is left or
    // hidden, so closing the tab right after scrolling still keeps it.
    let pendingPosition: Position | undefined;
    const savePosition = (show: boolean) => {
      clearTimeout(positionTimer);
      const position = pendingPosition;
      pendingPosition = undefined;
      if (!position) return;
      const saved = updateReading(doc.id, (s) => ({ ...s, position }));
      if (show) void saved.then(setReading);
    };
    const onHide = () => {
      if (document.visibilityState === 'hidden') savePosition(true);
    };
    const onLeave = () => savePosition(false);
    window.addEventListener('pagehide', onLeave);
    document.addEventListener('visibilitychange', onHide);
    const view = new ReaderView({
      scroller,
      content,
      lang,
      docId: doc.id,
      title: doc.title,
      hoverDelayMs: watching.hoverDelayMs,
      readings: modeSettings(watching).readings,
      chineseReading: words.chineseReading,
      popupTheme: look?.theme === 'dark' ? 'dark' : 'light',
      onToast: showToast,
      placeUrl: (c, b) => placeUrl(doc.id, c, b),
      onPosition: (block, part) => {
        setShare(part);
        clearTimeout(positionTimer);
        pendingPosition = { chapter: chapterRef.current, block, share: part };
        positionTimer = window.setTimeout(() => savePosition(true), 400);
      },
      onRead: (blocks) => {
        const chapterNow = chapterRef.current;
        void updateReading(doc.id, (s) => addRead(s, chapterNow, blocks).state).then(setReading);
      },
    });
    viewRef.current = view;
    setViewReady((n) => n + 1);
    return () => {
      savePosition(false);
      window.removeEventListener('pagehide', onLeave);
      document.removeEventListener('visibilitychange', onHide);
      view.destroy();
      viewRef.current = undefined;
    };
    // The view is made again only for another text or language; settings reach it through `update`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc?.id, lang]);

  useEffect(() => {
    viewRef.current?.update({
      hoverDelayMs: watching.hoverDelayMs,
      readings: modeSettings(normalizeWatching(watching)).readings,
      chineseReading: words.chineseReading,
      popupTheme: look?.theme === 'dark' ? 'dark' : 'light',
    });
  }, [watching, words, look?.theme, viewReady]);

  // Draw the chapter: at the remembered paragraph the first time, at its start afterwards.
  // A boolean, so the look arriving (undefined → false) does not draw the chapter again.
  const remote = look?.remoteImages === true;
  useEffect(() => {
    const view = viewRef.current;
    if (!view || chapter === undefined || !doc) return;
    let alive = true;
    chapterRef.current = chapter;
    void getChapter(doc.id, chapter).then((html) => {
      if (!alive) return;
      const at = firstShow.current ? startPosition(start ?? reading?.position, doc.chapters.length) : undefined;
      const keepBlock = !firstShow.current && view.blockCount && chapterRef.current === chapter ? view.currentBlock : undefined;
      firstShow.current = false;
      view.show(html ?? '', chapter, { files, remoteImages: remote, block: at && at.chapter === chapter ? at.block : keepBlock });
      setShare(0);
    });
    return () => {
      alive = false;
    };
    // `reading` and `start` only matter the first time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chapter, doc?.id, files, remote, viewReady]);

  // A new look: kept for this text, and as the start for the next new one.
  const changeLook = (patch: Partial<Look>) => {
    if (!look || !doc) return;
    const block = viewRef.current?.currentBlock ?? 0;
    const next = normalizeLook({ ...look, ...patch }, doc.lang, look);
    setLook(next);
    void updateReading(doc.id, (s) => ({ ...s, look: next }));
    const { remoteImages: _, ...rest } = next;
    void saveReaderSettings({ lastLook: rest });
    if (patch.vertical !== undefined || patch.width !== undefined || patch.fontSize !== undefined) requestAnimationFrame(() => viewRef.current?.goTo(block));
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
  const chapterTitle = (i: number) => chapters[i]?.title || t('reader.chapterUntitled', { n: i + 1 });
  const done = doc && chapter !== undefined ? progressOf(chapters.map((c) => c.chars), chapter, share) : 0;
  const tocItems = doc?.toc.length ? doc.toc.map((e, i) => ({ value: `t${i}`, label: e.title, depth: e.depth, chapter: e.chapter, anchor: e.anchor })) : chapters.map((_, i) => ({ value: `c${i}`, label: chapterTitle(i), depth: 0, chapter: i, anchor: undefined as string | undefined }));
  const current = tocItems.find((e) => e.chapter === chapter && !e.anchor) ?? tocItems.find((e) => e.chapter === chapter);
  if (chapter !== undefined && !current) tocItems.push({ value: `c${chapter}`, label: chapterTitle(chapter), depth: 0, chapter, anchor: undefined });
  const languages = [...LANGUAGES.map((l) => l.code), ...(doc && !LANGUAGES.some((l) => l.code === doc.lang) ? [doc.lang] : [])];
  const vertical = Boolean(look?.vertical && doc && canBeVertical(doc.lang));

  return (
    <main className={`reader${look ? ` theme-${look.theme}` : ''}`} style={style}>
      <header className="reader-bar">
        <Button data-variant="ghost" aria-label={t('reader.backName')} onClick={onBack}>
          ← {t('reader.back')}
        </Button>
        <h1 className="reader-title" lang={doc?.lang}>
          {doc?.title || (doc ? t('reader.library.untitled') : t('reader.loading'))}
        </h1>
        {chapters.length > 1 && chapter !== undefined && (
          <div className="chapters">
            <Button data-variant="ghost" disabled={chapter <= 0} focusableWhenDisabled aria-label={t('reader.previous')} onClick={() => setChapter(chapter - 1)}>
              ‹
            </Button>
            <Select
              value={(current ?? tocItems.find((e) => e.chapter === chapter))?.value ?? null}
              onValueChange={(value) => {
                const item = tocItems.find((e) => e.value === value);
                if (!item) return;
                firstShow.current = false;
                if (item.chapter !== chapter) setChapter(item.chapter);
                if (item.anchor) {
                  const anchor = item.anchor;
                  const go = () => contentRef.current?.querySelector(`[data-anchor="${CSS.escape(anchor)}"]`)?.scrollIntoView({ block: 'start', inline: 'start' });
                  window.setTimeout(go, item.chapter === chapter ? 0 : 250);
                }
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
            <Button data-variant="ghost" disabled={chapter >= chapters.length - 1} focusableWhenDisabled aria-label={t('reader.next')} onClick={() => setChapter(chapter + 1)}>
              ›
            </Button>
          </div>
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
        <Collapsible className="look">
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
              {canBeVertical(doc.lang) && <Toggle label={t('reader.look.vertical')} hint={t('reader.look.verticalHint')} checked={look.vertical} onChange={(v) => changeLook({ vertical: v })} />}
              {canBeVertical(doc.lang) && <Toggle label={t('reader.look.hideRuby')} hint={t('reader.look.hideRubyHint')} checked={readerSettings.hideKnownRuby} onChange={(v) => void saveReaderSettings({ hideKnownRuby: v })} />}
              {(doc.remoteImages ?? 0) > 0 && <Toggle label={t('reader.look.remoteImages')} hint={t('reader.look.remoteImagesHint', { count: doc.remoteImages ?? 0 })} checked={look.remoteImages} onChange={(v) => changeLook({ remoteImages: v })} />}
            </div>
            <p className="muted">{t('reader.look.remembered')}</p>
          </CollapsiblePanel>
        </Collapsible>
      )}

      <p className="reader-keys muted">
        <Rich text={t('reader.keys')} tags={KBD} />
        {reading && reading.readChars > 0 && (
          <span className="read-count">
            {t('common.separator')}
            {/^(ja|zh)/.test(doc?.lang ?? '') ? t('reader.progress.chars', { count: reading.readChars }) : t('reader.progress.words', { count: reading.readWords ?? 0 })}
          </span>
        )}
      </p>

      <div
        ref={scrollerRef}
        className={`reader-scroller${vertical ? ' vertical' : ''}${readerSettings.hideKnownRuby ? ' hide-known-ruby' : ''}${look?.font === 'sans' ? ' sans' : ''}`}
        role="region"
        aria-label={t('reader.text')}
        tabIndex={0}
      >
        <div ref={contentRef} className="reader-content" lang={doc?.lang} />
      </div>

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
