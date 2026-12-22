/**
 * OCR-06, OCR-07: a picture of the screen as it was when the key was pressed, with the text in it
 * readable: what is near the pointer at once, and any place the learner clicks or draws a frame around.
 * Read with the extension's own page reader on this computer. The picture is never kept.
 */
import { invoke } from '@tauri-apps/api/core';
import { Button } from '@ui-sdk/react/button';
import { useCallback, useEffect, useRef, useState, type PointerEvent as Pointer } from 'react';
import { browser } from 'wxt/browser';
import { downloadModels } from '../../../extension/entrypoints/manga/Models.tsx';
import { formatBytes } from '../../../extension/entrypoints/manga/shared.tsx';
import { PageLookup } from '../../../extension/lib/dictionaries/page-lookup.ts';
import { languageName } from '../../../extension/lib/i18n/format.ts';
import { getLocale } from '../../../extension/lib/i18n/index.ts';
import { useT } from '../../../extension/lib/i18n/react.tsx';
import type { MangaBlock } from '../../../extension/lib/manga/types.ts';
import { ocrAvailability, type OcrAvailability } from '../../../extension/lib/manga/reading.ts';
import { mangaOcr } from '../../../extension/lib/ocr/manga/index.ts';
import { loadSettings } from '../../../extension/lib/protocol.ts';
import { around, between, joined, placed, type Area } from './area.ts';
import { BlockText } from './BlockText.tsx';

const close = () => void browser.tabs.getCurrent().then((tab) => browser.tabs.remove(tab!.id!));
/** Moved less than this, a press is a click. */
const STILL = 6;

export function Screen() {
  const t = useT();
  const [lang, setLang] = useState<string>();
  const [picture, setPicture] = useState<ImageBitmap | null>();
  useEffect(() => {
    void loadSettings().then((s) => setLang(s.targetLang));
    void invoke<ArrayBuffer>('screen_picture')
      .then((bytes) => createImageBitmap(new Blob([bytes], { type: 'image/png' })))
      .then(setPicture, () => setPicture(null));
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) close();
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);
  if (picture === null)
    return (
      <main className="screen-note">
        <p role="alert">{t('desktop.screen.noPicture')}</p>
        <Button onClick={close}>{t('desktop.screen.close')}</Button>
      </main>
    );
  if (!picture || !lang) return <main className="screen" aria-busy="true" />;
  return <Reading picture={picture} lang={lang} />;
}

function Reading({ picture, lang }: { picture: ImageBitmap; lang: string }) {
  const t = useT();
  const { width, height } = picture;
  const [reader, setReader] = useState<OcrAvailability>();
  const refresh = useCallback(() => void ocrAvailability(lang).then(setReader), [lang]);
  useEffect(refresh, [refresh]);
  const [blocks, setBlocks] = useState<MangaBlock[]>([]);
  const [state, setState] = useState<'idle' | 'reading' | 'none' | 'failed'>('idle');
  const [frame, setFrame] = useState<Area>();
  const [scale, setScale] = useState(1);
  const canvas = useRef<HTMLCanvasElement>(null);
  const lookup = useRef<PageLookup | null>(null);
  const down = useRef<{ x: number; y: number } | null>(null);
  const pointer = useRef<[number, number] | undefined>(undefined);
  const running = useRef<AbortController | undefined>(undefined);
  const ready = reader?.kind === 'ready';

  useEffect(() => {
    const fit = () => setScale(Math.min(innerWidth / width, innerHeight / height));
    fit();
    addEventListener('resize', fit);
    canvas.current?.getContext('2d')?.drawImage(picture, 0, 0);
    return () => removeEventListener('resize', fit);
  }, [picture, width, height]);

  useEffect(() => {
    const made = new PageLookup({ lang, modifier: 'Shift', alwaysOn: true });
    lookup.current = made;
    // (Esc closes an open word: the page's own listener does not hear that one.)
    return () => made.destroy();
  }, [lang]);

  const read = useCallback(
    async (area: Area, whole: boolean) => {
      running.current?.abort();
      const mine = new AbortController();
      running.current = mine;
      setState('reading');
      try {
        const part = await createImageBitmap(picture, area[0], area[1], area[2] - area[0], area[3] - area[1]);
        const text = await mangaOcr().readPage(part, { lang, document: true, signal: mine.signal });
        const found = placed(text.blocks, area, { width, height }, whole);
        if (mine.signal.aborted) return;
        setBlocks((before) => joined(before, found));
        setState(found.length ? 'idle' : 'none');
      } catch (error) {
        if (mine.signal.aborted) return;
        console.warn('reading the screen', error);
        setState('failed');
      }
    },
    [picture, lang, width, height],
  );

  const at = (e: { clientX: number; clientY: number }): [number, number] => [e.clientX / scale, e.clientY / scale];
  const everything = useCallback(() => void read([0, 0, width, height], false), [read, width, height]);

  // What is under the pointer first: where it rests, else once it moves.
  const begun = useRef(false);
  const begin = useCallback(() => {
    if (begun.current || !ready || !pointer.current) return;
    begun.current = true;
    void read(around(...pointer.current, width, height), true);
  }, [ready, read, width, height]);
  useEffect(() => {
    if (!ready || begun.current) return;
    void invoke<[number, number] | null>('pointer').then((there) => {
      if (there) pointer.current ??= [there[0] / scale, there[1] / scale];
      begin();
    }, begin);
  }, [ready, begin, scale]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || e.defaultPrevented || !ready || (e.target instanceof Element && e.target.closest('button'))) return;
      begun.current = true;
      everything();
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [ready, everything]);

  const onDown = (e: Pointer) => {
    // A click beside an open word only puts the word away.
    if (e.button !== 0 || !ready || lookup.current?.isOpen) return;
    down.current = { x: e.clientX, y: e.clientY };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onMove = (e: Pointer) => {
    pointer.current = at(e);
    begin();
    const from = down.current;
    if (from && Math.hypot(e.clientX - from.x, e.clientY - from.y) >= STILL) setFrame(between([from.x / scale, from.y / scale], at(e), width, height));
  };
  const onUp = (e: Pointer) => {
    const from = down.current;
    down.current = null;
    setFrame(undefined);
    if (!from || e.type === 'pointercancel') return;
    begun.current = true;
    if (Math.hypot(e.clientX - from.x, e.clientY - from.y) < STILL) {
      // On text that can be read already, a click is the word's.
      if (!document.elementsFromPoint(e.clientX, e.clientY).some((el) => el.closest('.block'))) void read(around(...at(e), width, height), true);
      return;
    }
    const area = between([from.x / scale, from.y / scale], at(e), width, height);
    if (area[2] - area[0] >= 8 && area[3] - area[1] >= 8) void read(area, false);
  };

  const say = !reader ? '' : reader.kind === 'unavailable' ? t('desktop.screen.unavailable', { language: languageName(lang) }) : state === 'reading' ? t('desktop.screen.reading') : state === 'none' ? t('desktop.screen.none') : state === 'failed' ? t('desktop.screen.failed') : ready ? t('desktop.screen.hint') : '';
  return (
    <main className="screen">
      <div className="stage" style={{ width: width * scale, height: height * scale }} onPointerDown={onDown} onPointerMove={onMove} onPointerEnter={onMove} onPointerUp={onUp} onPointerCancel={onUp} onMouseDown={(e) => e.preventDefault()}>
        <canvas ref={canvas} width={width} height={height} role="img" aria-label={t('desktop.screen.picture')} />
        {blocks.map((block) => (
          <BlockText key={block.box.join()} block={block} lang={lang} scale={scale} />
        ))}
        {frame && <div className="frame" style={{ left: frame[0] * scale, top: frame[1] * scale, width: (frame[2] - frame[0]) * scale, height: (frame[3] - frame[1]) * scale }} />}
      </div>
      <div className="bar" data-reader={reader?.kind} data-busy={state === 'reading' || undefined}>
        {reader?.kind === 'download' ? <Download lang={lang} size={reader.status.downloadBytes} licence={reader.status.licence} onDone={refresh} /> : <span role="status">{say}</span>}
        {ready && <Button onClick={() => ((begun.current = true), everything())}>{t('desktop.screen.all')}</Button>}
        <Button data-variant="ghost" onClick={close}>
          {t('desktop.screen.close')}
        </Button>
      </div>
    </main>
  );
}

function Download({ lang, size, licence, onDone }: { lang: string; size: number; licence: string; onDone: () => void }) {
  const t = useT();
  const locale = getLocale();
  const [progress, setProgress] = useState<{ done: number; total: number }>();
  const [failed, setFailed] = useState(false);
  const start = async () => {
    setFailed(false);
    setProgress({ done: 0, total: size });
    try {
      await downloadModels('reader', lang, (done, total) => setProgress({ done, total }));
      onDone();
    } catch {
      setFailed(true);
    }
    setProgress(undefined);
  };
  return (
    <>
      <span role="status">
        {progress
          ? t('manga.ocr.downloading', { done: formatBytes(progress.done, locale), total: formatBytes(progress.total, locale) })
          : failed
            ? t('manga.ocr.downloadFailed')
            : t('desktop.screen.needsDownload', { size: formatBytes(size, locale), licence })}
      </span>
      {!progress && <Button onClick={() => void start()}>{t('desktop.screen.download')}</Button>}
    </>
  );
}
