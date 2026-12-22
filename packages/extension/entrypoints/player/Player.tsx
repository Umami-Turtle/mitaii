/**
 * The player page (MINE-07): watch a video file from the learner's computer with mitaii's overlay.
 * The file plays from an object URL in a plain `<video>`; nothing is uploaded or copied into
 * storage beyond what cards already keep (a frame and a sound clip per card).
 *
 * The page's own controls are ui-sdk parts; the overlay on the video is the same framework-free
 * overlay as on sites, started directly here (lib/local-video/player.ts).
 */
import { Button } from '@ui-sdk/react/button';
import { FileInput, FileInputTrigger } from '@ui-sdk/react/file-input';
import { Radio, RadioGroup, RadioIndicator } from '@ui-sdk/react/radio';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@ui-sdk/react/select';
import { useCallback, useEffect, useReducer, useRef, useState, type ReactNode } from 'react';
import { browser } from 'wxt/browser';
import { languageName as nameOf } from '../../lib/i18n/format.ts';
import { KBD, Rich, useT } from '../../lib/i18n/react.tsx';
import { t as translate } from '../../lib/i18n/index.ts';
import { LocalPlayer } from '../../lib/local-video/player.ts';
import { sortFiles, subtitlesFor, unmatchedSubtitles } from '../../lib/local-video/names.ts';
import { parseMoment, type Moment } from '../../lib/local-video/source.ts';
import { initialState, isMomentFile, partialPlayback, playerReducer, problemFromError, type PlaybackFacts, type Problem } from '../../lib/local-video/state.ts';
import { DEFAULT_SETTINGS, loadSettings, type SessionState, type Settings, type SourceInfo, type SubtitleRole } from '../../lib/protocol.ts';
import { displayKey, resolveKeys, SHORTCUT_INFO } from '../../lib/shortcuts.ts'; // W64
import { loadWatching } from '../../lib/watching.ts';
import { Listening } from './Listening.tsx'; // W64 (LISTEN-04, LISTEN-08)
import { OnlineSearch } from '../subtitles/OnlineSearch.tsx';

const NONE = 'none';
const NO_FILES: File[] = [];
const SUBTITLE_ACCEPT = ['.srt', '.vtt', '.ass', '.ssa', '.ttml', '.dfxp', '.xml', '.sbv', '.sub', '.txt', '.zip', '.gz'];

/** 83 s → "1:23"; an hour or more → "1:02:03". */
export function formatClock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const pad = (n: number) => String(n).padStart(2, '0');
  return s >= 3600 ? `${Math.floor(s / 3600)}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}` : `${Math.floor(s / 60)}:${pad(s % 60)}`;
}

const languageName = (code?: string) => (code ? nameOf(code) : translate('subtitles.unknownLanguage'));
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Settings whose change needs a new session (as the site adapters restart for them). */
const restartKey = (s: Settings) => [s.enabled, s.targetLang, s.nativeLang, s.showTranslation].join('|');

function problemText(problem: Problem, name: string): string {
  return translate(`player.problem.${problem}`, { name });
}

interface Loaded {
  videos: File[];
  subtitles: File[];
}

function TrackList({ role, state, onSelect, onFile }: { role: SubtitleRole; state: SessionState; onSelect: (id: string | null) => void; onFile: (file: File) => void }) {
  const t = useT();
  const selected = (role === 'subtitles' ? state.subtitles : state.translation) ?? NONE;
  // Shown at once; the session's own state follows a moment later and then wins again.
  const [choice, setChoice] = useState<string>();
  useEffect(() => setChoice(undefined), [selected]);
  const detail = (s: SourceInfo) => [languageName(s.lang), t(`subtitles.origin.${s.origin}`), s.lines != null && t('subtitles.lines', { count: s.lines })].filter(Boolean).join(t('common.separator'));
  return (
    <>
      <RadioGroup className="tracks" aria-label={role === 'subtitles' ? t('subtitles.subtitleTrack') : t('subtitles.translationTrack')} value={choice ?? selected}
        onValueChange={(value) => {
          if (!value) return;
          setChoice(String(value));
          onSelect(value === NONE ? null : String(value));
        }}
      >
        {state.sources.map((s) => (
          <label key={s.id} className="track">
            <Radio value={s.id}>
              <RadioIndicator />
            </Radio>
            <span className="track-text">
              <span>{s.label}</span>
              <span className="muted">
                {detail(s)}
                {s.error && <span className="error">{t('common.separator')}{s.error}</span>}
              </span>
            </span>
          </label>
        ))}
        <label className="track">
          <Radio value={NONE}>
            <RadioIndicator />
          </Radio>
          <span className="track-text">{t('common.none')}</span>
        </label>
      </RadioGroup>
      <FileInput accept={SUBTITLE_ACCEPT} value={NO_FILES} onValueChange={(_, details) => details.added[0] && onFile(details.added[0] as File)}>
        <FileInputTrigger>{role === 'subtitles' ? t('player.chooseSubtitles') : t('player.chooseTranslation')}</FileInputTrigger>
      </FileInput>
    </>
  );
}

function Banner({ children, actions }: { children: ReactNode; actions?: ReactNode }) {
  return (
    <div className="banner" role="status">
      <p>{children}</p>
      {actions && <div className="row-buttons">{actions}</div>}
    </div>
  );
}

export function Player({ search = location.search }: { search?: string }) {
  const t = useT();
  const [state, dispatch] = useReducer(playerReducer, parseMoment(search), initialState);
  const [settings, setSettings] = useState<Settings>();
  const [loaded, setLoaded] = useState<Loaded>({ videos: [], subtitles: [] });
  const [index, setIndex] = useState(0);
  const [session, setSession] = useState<SessionState>();
  const [status, setStatus] = useState('');
  const [dragging, setDragging] = useState(false);
  /** A moment whose file name did not match the file picked: offered "anyway". */
  const [otherMoment, setOtherMoment] = useState<Moment>();
  /** W64 (LISTEN-08): the picture off (`?sound=1` from the library), the line on request. */
  const [soundOnly, setSoundOnly] = useState(() => new URLSearchParams(search).get('sound') === '1');
  const [showKey, setShowKey] = useState(displayKey(SHORTCUT_INFO.revealLine.key));
  useEffect(() => void loadWatching().then((w) => setShowKey(displayKey(resolveKeys(w.shortcuts).get('revealLine') ?? SHORTCUT_INFO.revealLine.key)), () => {}), []);
  const videoRef = useRef<HTMLVideoElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLHeadingElement>(null);
  const playerRef = useRef<LocalPlayer | undefined>(undefined);
  const soundOnlyRef = useRef(soundOnly);

  const video = loaded.videos[index];

  // Settings, and changes to them from the popup or the settings page.
  useEffect(() => {
    void loadSettings().then(setSettings, () => setSettings(DEFAULT_SETTINGS));
    const onChange = (changes: Record<string, unknown>, area: string) => {
      if (area === 'local' && 'settings' in changes) void loadSettings().then(setSettings);
    };
    browser.storage.onChanged.addListener(onChange);
    return () => browser.storage.onChanged.removeListener(onChange);
  }, []);

  useEffect(() => {
    document.title = video ? t('player.documentTitleFile', { name: video.name }) : t('player.documentTitle');
  }, [video, t]);

  /** Files from the picker or a drop: videos start playing, subtitles go with them or to the video playing. */
  const openFiles = useCallback(
    (files: File[]) => {
      const sorted = sortFiles(files);
      if (sorted.other.length) dispatch({ type: 'note', text: translate('player.notVideo', { count: sorted.other.length, names: sorted.other.map((f) => f.name).join(', ') }) });
      if (sorted.videos.length) {
        setStatus('');
        setOtherMoment(undefined);
        setLoaded({ videos: sorted.videos, subtitles: sorted.subtitles });
        setIndex(0);
        dispatch({ type: 'open', name: sorted.videos[0]!.name });
        return;
      }
      const player = playerRef.current;
      if (sorted.subtitles.length && player?.isAlive) {
        // Subtitles for the video already playing: the session decides by language, as a drop on a site does.
        for (const file of sorted.subtitles) {
          player.addFile(file).then(
            () => setStatus(file.name),
            (error: unknown) => setStatus(translate('player.fileFailed', { name: file.name, detail: message(error) })),
          );
        }
        return;
      }
      if (!sorted.other.length || sorted.subtitles.length) dispatch({ type: 'note', text: translate('player.noVideo') });
    },
    [],
  );

  // Dropping anywhere on the page. In the capture phase on the window, ahead of the session's own
  // drop handler (which would read a video file as subtitles), registered before any session exists.
  useEffect(() => {
    const hasFiles = (event: DragEvent) => Boolean(event.dataTransfer?.types.includes('Files'));
    const over = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
      setDragging(true);
    };
    const leave = (event: DragEvent) => {
      if (!event.relatedTarget) setDragging(false);
    };
    const drop = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      setDragging(false);
      openFiles([...(event.dataTransfer?.files ?? [])]);
    };
    window.addEventListener('dragover', over, true);
    window.addEventListener('dragleave', leave, true);
    window.addEventListener('drop', drop, true);
    return () => {
      window.removeEventListener('dragover', over, true);
      window.removeEventListener('dragleave', leave, true);
      window.removeEventListener('drop', drop, true);
    };
  }, [openFiles]);

  // The video file plays from an object URL, revoked when another file replaces it.
  useEffect(() => {
    const el = videoRef.current;
    if (!el || !video) return;
    const url = URL.createObjectURL(video);
    let checked = false;
    const onReady = () => dispatch({ type: 'ready' });
    const onError = () => dispatch({ type: 'fail', problem: problemFromError(el.error?.code) });
    const onTime = () => {
      if (checked) return;
      const problem = partialPlayback(el as HTMLVideoElement & PlaybackFacts);
      if (el.currentTime >= 1.5) checked = true;
      if (problem) dispatch({ type: 'warn', problem });
    };
    el.addEventListener('loadedmetadata', onReady);
    el.addEventListener('error', onError);
    el.addEventListener('timeupdate', onTime);
    el.src = url;
    return () => {
      el.removeEventListener('loadedmetadata', onReady);
      el.removeEventListener('error', onError);
      el.removeEventListener('timeupdate', onTime);
      el.removeAttribute('src');
      el.load();
      URL.revokeObjectURL(url);
    };
  }, [video]);

  // The overlay and session, once the video is ready; again when settings that shape them change.
  const ready = state.kind === 'ready';
  const restart = settings ? restartKey(settings) : '';
  useEffect(() => {
    const el = videoRef.current;
    const stage = stageRef.current;
    if (!ready || !el || !stage || !video || !settings?.enabled) return;
    const mount = document.createElement('div');
    mount.className = 'overlay-mount';
    stage.append(mount);
    const player = new LocalPlayer({
      video: el,
      mount,
      fileName: video.name,
      subtitles: subtitlesFor(video, loaded.videos, loaded.subtitles),
      settings,
      onState: setSession,
      onOpenManager: () => panelRef.current?.focus(),
      trackLabel: (n) => translate('player.embeddedTrack', { n }),
    });
    playerRef.current = player;
    player.session.overlay.setSoundOnly?.(soundOnlyRef.current);
    setSession(player.session.state());
    return () => {
      player.destroy();
      if (playerRef.current === player) playerRef.current = undefined;
      mount.remove();
      setSession(undefined);
    };
    // `settings` is read when the session starts; only `restart` decides when to start again.
  }, [ready, video, loaded, restart]);

  useEffect(() => {
    soundOnlyRef.current = soundOnly;
    playerRef.current?.session.overlay.setSoundOnly?.(soundOnly);
  }, [soundOnly]);

  // Size and height of the line change live, as on sites.
  useEffect(() => {
    if (settings) playerRef.current?.session.overlay.setAppearance(settings.appearance);
  }, [settings?.appearance]);

  // "Replay the moment": the file the card came from jumps to the line; another file asks first.
  useEffect(() => {
    if (state.kind !== 'ready' || !state.moment || !videoRef.current) return;
    if (isMomentFile(state.moment, state.name)) videoRef.current.currentTime = state.moment.seconds;
    else setOtherMoment(state.moment);
    dispatch({ type: 'momentDone' });
  }, [state]);

  const fullscreen = useCallback(() => {
    const stage = stageRef.current;
    if (!stage) return;
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    else void stage.requestFullscreen?.().catch(() => {});
  }, []);

  // Full screen holds the box with the overlay, never the bare video (over which nothing can be drawn).
  // Firefox has no way to hide the video's own full-screen button, so its full screen is moved to the box.
  useEffect(() => {
    const onChange = () => {
      const stage = stageRef.current;
      if (stage && document.fullscreenElement === videoRef.current) void document.exitFullscreen().then(() => stage.requestFullscreen?.()).catch(() => {});
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.key.toLowerCase() !== 'f') return;
      const target = event.target as HTMLElement | null;
      if (target?.closest('input, textarea, [contenteditable="true"]')) return;
      if (!videoRef.current?.src) return;
      event.preventDefault();
      fullscreen();
    };
    document.addEventListener('fullscreenchange', onChange);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('fullscreenchange', onChange);
      window.removeEventListener('keydown', onKey);
    };
  }, [fullscreen]);

  const run = (work: Promise<unknown>) => void work.catch((error: unknown) => setStatus(message(error)));
  const loadInto = (role: SubtitleRole, file: File) => {
    const player = playerRef.current;
    if (!player) return;
    player.loadFile(role, file).then(
      (count) => setStatus(translate('player.loaded', { name: file.name, count })),
      (error: unknown) => setStatus(translate('player.fileFailed', { name: file.name, detail: message(error) })),
    );
  };

  const playing = state.kind === 'ready' || state.kind === 'loading' || (state.kind === 'error' && Boolean(video));
  const unmatched = unmatchedSubtitles(loaded.videos, loaded.subtitles);

  const chooser = (label: string, solid = false) => (
    <FileInput multiple value={NO_FILES} onValueChange={(_, details) => details.added.length && openFiles([...details.added] as File[])}>
      <FileInputTrigger data-variant={solid ? 'solid' : undefined}>{label}</FileInputTrigger>
    </FileInput>
  );

  return (
    <main className={`player${dragging ? ' dragging' : ''}`}>
      <header className="player-header">
        <h1>{video ? video.name : t('player.heading')}</h1>
        {playing && (
          <div className="row-buttons">
            {chooser(t('player.chooseOther'))}
            <Button onClick={fullscreen} disabled={state.kind !== 'ready'}>
              {t('player.fullscreen')}
              <kbd aria-hidden="true">F</kbd>
            </Button>
          </div>
        )}
      </header>

      {state.kind === 'empty' && (
        <section className="dropzone" aria-label={t('player.heading')}>
          {state.moment && <Banner>{t('player.moment', { name: state.moment.name, time: formatClock(state.moment.seconds) })}</Banner>}
          <p className="drop-hint">{t('player.drop')}</p>
          {chooser(t('player.choose'), true)}
          <p className="muted">{t('player.private')}</p>
          <p className="muted">{t('player.formats')}</p>
          {state.notes.map((note) => (
            <p key={note} className="error" role="alert">
              {note}
            </p>
          ))}
        </section>
      )}

      <div className="player-body" hidden={!playing}>
        <div className="stage" ref={stageRef} data-sound-only={soundOnly || undefined}>
          {/* Captions in the file are drawn by mitaii's line, not the browser. */}
          <video ref={videoRef} controls controlsList="nofullscreen" playsInline />
          {soundOnly && state.kind === 'ready' && (
            <p className="sound-only-note">
              <Rich text={t('practice.listen.stage', { key: showKey })} tags={KBD} />
            </p>
          )}
          {state.kind === 'loading' && <p className="stage-note">{t('player.loading', { name: state.name })}</p>}
          {state.kind === 'error' && (
            <div className="stage-note" role="alert">
              <p>{problemText(state.problem, state.name)}</p>
              {chooser(t('player.chooseOther'), true)}
            </div>
          )}
        </div>

        {(otherMoment || (state.kind === 'ready' && state.warning)) && (
          <div className="notes">
            {otherMoment && (
              <Banner
                actions={
                  <>
                    <Button
                      onClick={() => {
                        if (videoRef.current) videoRef.current.currentTime = otherMoment.seconds;
                        setOtherMoment(undefined);
                      }}
                    >
                      {t('player.momentJump', { time: formatClock(otherMoment.seconds) })}
                    </Button>
                    <Button data-variant="ghost" onClick={() => setOtherMoment(undefined)}>
                      {t('player.dismiss')}
                    </Button>
                  </>
                }
              >
                {t('player.momentOther', { name: video?.name ?? '', expected: otherMoment.name })}
              </Banner>
            )}
            {state.kind === 'ready' && state.warning && <Banner>{problemText(state.warning, state.name)}</Banner>}
          </div>
        )}

        {session && (
          <aside className="panel" aria-labelledby="panel-heading">
            <h2 id="panel-heading" ref={panelRef} tabIndex={-1}>
              {t('player.panel')}
            </h2>
            {loaded.videos.length > 1 && (
              <Select value={String(index)} onValueChange={(v) => v != null && (setIndex(Number(v)), dispatch({ type: 'open', name: loaded.videos[Number(v)]!.name }))}>
                <SelectTrigger aria-label={t('player.video')}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {loaded.videos.map((v, i) => (
                    <SelectItem key={`${v.name}:${i}`} value={String(i)}>
                      {v.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            {session.message && <p className="muted">{session.message.replace(/^mitaii: /, '')}</p>}
            {status && (
              <p className="muted" role="status">
                {status}
              </p>
            )}

            <section aria-labelledby="subs-heading">
              <h3 id="subs-heading">{t('subtitles.subsHeading', { language: languageName(settings?.targetLang) })}</h3>
              <TrackList role="subtitles" state={session} onSelect={(id) => run(playerRef.current!.select('subtitles', id))} onFile={(file) => loadInto('subtitles', file)} />
            </section>

            <section aria-labelledby="translation-heading">
              <h3 id="translation-heading">{t('subtitles.translationHeading', { language: languageName(settings?.nativeLang) })}</h3>
              <TrackList role="translation" state={session} onSelect={(id) => run(playerRef.current!.select('translation', id))} onFile={(file) => loadInto('translation', file)} />
            </section>

            {video && state.kind === 'ready' && (
              <Listening
                file={video}
                video={() => videoRef.current}
                lines={() => {
                  const overlay = playerRef.current?.session.overlay;
                  if (!overlay || !session.subtitles) return [];
                  const { offsetMs, ratio } = overlay.currentTiming;
                  return overlay.currentCues.map((c) => ({ ...c, startMs: c.startMs * ratio + offsetMs, endMs: c.endMs * ratio + offsetMs }));
                }}
                lang={settings?.targetLang}
                soundOnly={soundOnly}
                onSoundOnly={setSoundOnly}
                showKey={showKey}
                open={soundOnly}
              />
            )}

            {unmatched.length > 0 && (
              <section aria-label={t('player.unmatched')}>
                <p className="muted">{t('player.unmatched')}</p>
                <div className="row-buttons">
                  {unmatched.map((file) => (
                    <Button key={file.name} data-variant="ghost" onClick={() => loadInto('subtitles', file)}>
                      {t('player.useAsSubtitles', { name: file.name })}
                    </Button>
                  ))}
                </div>
              </section>
            )}

            <section className="hints">
              <p className="muted">
                <Rich text={t('player.keys')} tags={KBD} />
              </p>
              <p className="muted">
                <Rich text={t('player.timing')} tags={KBD} />
              </p>
            </section>

            {settings && (
              <section aria-labelledby="online-heading">
                <h3 id="online-heading">{t('player.searchHeading')}</h3>
                <OnlineSearch
                  tabId={0}
                  state={session}
                  isTopFrame
                  settings={settings}
                  languageName={languageName}
                  load={async (role, label, parsed) => {
                    await playerRef.current?.loadParsed(role, label, 'online', parsed);
                  }}
                />
              </section>
            )}
          </aside>
        )}
      </div>
    </main>
  );
}
