/**
 * W65 (READ-14): the reader's "Translation" panel: a translation from a file, or by machine a chapter at
 * a time (the browser's own translator where it has one, else AI help with its estimate and limit), and
 * how it is shown.
 */
import { Button } from '@ui-sdk/react/button';
import { Field, FieldLabel } from '@ui-sdk/react/field';
import { FileInput, FileInputTrigger } from '@ui-sdk/react/file-input';
import { Progress, ProgressIndicator, ProgressLabel, ProgressTrack } from '@ui-sdk/react/progress';
import { SegmentedControl, SegmentedControlIndicator, SegmentedControlItem } from '@ui-sdk/react/segmented-control';
import { useEffect, useRef, useState } from 'react';
import { buildJobs } from '../../lib/ai/batch.ts';
import { BrowserTranslator, type TranslatorState } from '../../lib/ai/browser-translator.ts';
import { PrepareText, useAiOn } from '../../lib/ai/PrepareText.tsx';
import { formatPercent, languageName } from '../../lib/i18n/format.ts';
import { useT } from '../../lib/i18n/react.tsx';
import { loadSettings } from '../../lib/protocol.ts';
import { fromFile, READER_ACCEPT } from '../../lib/reader/import.ts';
import { allParallel, machineRows, matchTexts, paragraphsOfChapter, removeParallel, saveParallel, sentencesOf, translateParagraphs, type ParallelRow } from '../../lib/reader/parallel.ts';
import type { ReaderSettings } from '../../lib/reader/settings.ts';
import { getChapter } from '../../lib/reader/store.ts';
import type { ReaderDoc } from '../../lib/reader/types.ts';
import type { ReaderToast } from '../../lib/reader/view.ts';
import { SettingSwitch } from './tools.tsx';

const translator = new BrowserTranslator();

interface Props {
  doc: ReaderDoc;
  chapter: number;
  /** The chapter's translation, when it has one. */
  rows: ParallelRow[];
  settings: Pick<ReaderSettings, 'parallel' | 'parallelClear'>;
  /** The key that shows the paragraph's translation. */
  revealKey: string;
  onSettings: (patch: Pick<ReaderSettings, 'parallel' | 'parallelClear'>) => void;
  onChanged: (doc: ReaderDoc, rows: ParallelRow[]) => void;
  onToast: (toast: ReaderToast) => void;
}

export function TranslationPanel({ doc, chapter, rows, settings, revealKey, onSettings, onChanged, onToast }: Props) {
  const t = useT();
  const ai = useAiOn();
  const [native, setNative] = useState('en');
  const [machine, setMachine] = useState<TranslatorState>('none');
  const [work, setWork] = useState<{ text: string; done?: number; total?: number }>();
  const [problem, setProblem] = useState('');
  const stop = useRef<AbortController>(undefined);
  const answers = useRef<Map<number, string>>(new Map());
  useEffect(() => {
    let alive = true;
    void loadSettings().then(async ({ nativeLang }) => {
      const own = nativeLang || 'en';
      const state = await translator.state(doc.lang, own);
      if (!alive) return;
      setNative(own);
      setMachine(state);
    }, () => {});
    return () => {
      alive = false;
    };
  }, [doc.lang]);
  useEffect(() => () => stop.current?.abort(), [doc.id, chapter]);

  const paragraphs = async (index: number) => paragraphsOfChapter((await getChapter(doc.id, index)) ?? '');
  const keep = async (chapters: { chapter: number; rows: ParallelRow[] }[], facts: NonNullable<ReaderDoc['parallel']>, replace: boolean) => {
    const next = await saveParallel(doc.id, facts, chapters, replace);
    if (next) onChanged(next, chapters.find((c) => c.chapter === chapter)?.rows ?? []);
  };

  const fromChosen = async (file: File) => {
    setProblem('');
    setWork({ text: t('readMore.parallel.matching') });
    try {
      const other = await fromFile(file, native);
      const source = await Promise.all(doc.chapters.map((_, i) => paragraphs(i)));
      const found = matchTexts(source, other.chapters.map(paragraphsOfChapter));
      const all = source.flat().filter((p) => p.text).length;
      const matched = found.reduce((n, chapterRows, c) => n + chapterRows.reduce((m, r) => m + source[c]!.slice(r.first, r.last + 1).filter((p) => p.text).length, 0), 0);
      if (!all || matched / all < 0.2) return setProblem(t('readMore.parallel.noMatch'));
      await keep(found.map((r, i) => ({ chapter: i, rows: r })), { lang: other.doc.lang, from: 'file', title: other.doc.title || file.name }, true);
      onToast({ text: t('readMore.parallel.matched', { percent: formatPercent(matched / all) }) });
    } catch (error) {
      setProblem(t('readMore.parallel.failed', { error: error instanceof Error ? error.message : String(error) }));
    } finally {
      setWork(undefined);
    }
  };

  const inBrowser = () => {
    // (made in this very click: the browser asks for one before it downloads a model)
    const ready = translator.translator(doc.lang, native, (loaded) => setWork({ text: t('readMore.parallel.downloading', { percent: formatPercent(loaded) }) }));
    const controller = (stop.current = new AbortController());
    setProblem('');
    setWork({ text: t('readMore.parallel.translating'), done: 0, total: 1 });
    void (async () => {
      await ready;
      const got = await translateParagraphs(await paragraphs(chapter), (s) => translator.translate(doc.lang, native, s), native, (done, total) => !controller.signal.aborted && setWork({ text: t('readMore.parallel.translating'), done, total }), controller.signal);
      if (got.length) await keep([{ chapter, rows: got }], { lang: native, from: 'machine' }, doc.parallel?.from === 'file');
      else if (!controller.signal.aborted) setMachine('unavailable');
    })()
      .catch((error) => setProblem(t('readMore.parallel.failed', { error: error instanceof Error ? error.message : String(error) })))
      .finally(() => setWork(undefined));
  };

  const remove = async () => {
    const before = await allParallel(doc.id);
    const facts = doc.parallel!;
    const next = await removeParallel(doc.id);
    if (next) onChanged(next, []);
    onToast({ text: t('readMore.parallel.removed'), undo: () => void keep(before, facts, true).catch(() => {}) });
  };

  const canBrowser = machine !== 'none' && machine !== 'unavailable';
  const wanted = !doc.parallel || (doc.parallel.from === 'machine' && !rows.length);
  return (
    <section className="tool-panel" aria-label={t('readMore.parallel.panel')}>
      {!doc.parallel && <p>{t('readMore.parallel.intro')}</p>}
      {doc.parallel && (
        <>
          <p className="muted">{doc.parallel.from === 'file' ? t('readMore.parallel.fromFile', { title: doc.parallel.title ?? '' }) : t('readMore.parallel.byMachine')}</p>
          <div className="parallel-look">
            <Field>
              <FieldLabel>{t('readMore.parallel.where')}</FieldLabel>
              <SegmentedControl value={settings.parallel ?? 'beside'} onValueChange={(v) => v && onSettings({ parallel: v as 'beside' | 'under' | 'off' })} aria-label={t('readMore.parallel.where')}>
                <SegmentedControlIndicator />
                <SegmentedControlItem value="beside">{t('readMore.parallel.beside')}</SegmentedControlItem>
                <SegmentedControlItem value="under">{t('readMore.parallel.under')}</SegmentedControlItem>
                <SegmentedControlItem value="off">{t('readMore.parallel.off')}</SegmentedControlItem>
              </SegmentedControl>
            </Field>
            <SettingSwitch label={t('readMore.parallel.clear')} hint={t('readMore.parallel.clearHint', { key: revealKey })} checked={settings.parallelClear === true} onChange={(v) => onSettings({ parallelClear: v })} />
          </div>
          {!rows.length && <p>{t('readMore.parallel.missing')}</p>}
        </>
      )}
      {work && (
        <div role="status">
          {work.total ? (
            <Progress value={work.done ?? 0} max={work.total}>
              <ProgressLabel>{work.text}</ProgressLabel>
              <ProgressTrack>
                <ProgressIndicator />
              </ProgressTrack>
            </Progress>
          ) : (
            <p className="muted">{work.text}</p>
          )}
        </div>
      )}
      {problem && (
        <p role="alert" className="error">
          {problem}
        </p>
      )}
      <div className="row-buttons">
        {!doc.parallel && !work && (
          <FileInput accept={READER_ACCEPT} value={[]} onValueChange={(_, details) => details.added[0] && void fromChosen(details.added[0] as File)}>
            <FileInputTrigger data-variant="solid">{t('readMore.parallel.choose')}</FileInputTrigger>
          </FileInput>
        )}
        {wanted && canBrowser && !work && (
          <Button title={t('readMore.parallel.browserHint')} onClick={inBrowser}>
            {t('readMore.parallel.browser')}
          </Button>
        )}
        {work?.total && <Button onClick={() => stop.current?.abort()}>{t('readMore.parallel.stop')}</Button>}
        {doc.parallel && !work && (
          <Button data-variant="ghost" onClick={() => void remove()}>
            {t('readMore.parallel.remove')}
          </Button>
        )}
      </div>
      {!doc.parallel && !work && <p className="muted">{t('readMore.parallel.chooseHint', { language: languageName(native) })}</p>}
      {wanted && !work && !canBrowser && (
        <PrepareText
          key={`${doc.id} ${chapter}`}
          label={t('readMore.parallel.ai')}
          intro={t('readMore.parallel.aiIntro')}
          jobs={async () => {
            answers.current = new Map();
            const texts = (await paragraphs(chapter)).flatMap((p) => sentencesOf(p.text));
            return (await buildJobs({ lang: doc.lang, texts, translate: { title: doc.title }, learnerLang: native })).map((job) => (job.type === 'ai:translateLines' ? { ...job, asked: true } : job));
          }}
          onAnswer={(answer) => {
            if (answer.state === 'ok' && 'lines' in answer) for (const line of answer.lines) if ('text' in line && typeof line.text === 'string') answers.current.set(line.line, line.text);
          }}
          onPrepared={() =>
            void (async () => {
              const got = machineRows(await paragraphs(chapter), (i) => answers.current.get(i), native);
              if (got.length) await keep([{ chapter, rows: got }], { lang: native, from: 'machine' }, doc.parallel?.from === 'file');
            })().catch((error) => setProblem(t('readMore.parallel.failed', { error: error instanceof Error ? error.message : String(error) })))
          }
        />
      )}
      {!doc.parallel && !work && !canBrowser && !ai && <p className="muted">{t('readMore.parallel.none')}</p>}
    </section>
  );
}
