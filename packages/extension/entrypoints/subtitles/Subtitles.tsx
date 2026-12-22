import { Button } from '@ui-sdk/react/button';
import { Field, FieldDescription, FieldLabel } from '@ui-sdk/react/field';
import { FileInput, FileInputDropzone, FileInputTrigger } from '@ui-sdk/react/file-input';
import { NumberInput, NumberInputControl, NumberInputDecrement, NumberInputGroup, NumberInputIncrement } from '@ui-sdk/react/number-input';
import { Radio, RadioGroup, RadioIndicator } from '@ui-sdk/react/radio';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@ui-sdk/react/select';
import { Slider, SliderControl, SliderIndicator, SliderThumb, SliderTrack, SliderValue } from '@ui-sdk/react/slider';
import { useEffect, useId, useState } from 'react';
import { browser } from 'wxt/browser';
import { DEFAULT_APPEARANCE, formatOffset, type Appearance } from '../../lib/overlay-appearance.ts';
import { DEFAULT_SETTINGS, loadSettings, saveSettings, send, type SessionCommand, type SessionState, type Settings, type SourceInfo, type SubtitleRole } from '../../lib/protocol.ts';
import { sessionsKey, type FrameSession } from '../../lib/session-registry.ts';
import { toBase64 } from '../../lib/session.ts';
import { t } from '../../lib/i18n/index.ts';
import { languageName as nameOf } from '../../lib/i18n/format.ts';
import { KBD, Rich, useLocale, useT } from '../../lib/i18n/react.tsx';
import { OnlineSearch } from './OnlineSearch.tsx';
import { ChoiceNote, Cleanup, Remembered, SiteLookSwitch, trackDetails, useSiteLook } from './Memory.tsx'; // W34
import { MachineBadge, Toolbox } from './Toolbox.tsx'; // W53
import { ShareSite } from './ShareSite.tsx'; // W71 (SUB-65)

const tabId = Number(new URLSearchParams(location.search).get('tab'));
const NONE = 'none';
const SUBTITLE_FILES = ['.srt', '.vtt', '.ass', '.ssa', '.ttml', '.dfxp', '.xml', '.sbv', '.sub', '.txt', '.zip', '.gz'];

const languageName = (code?: string) => (code ? nameOf(code) : t('subtitles.unknownLanguage'));
const originLabel = (origin: SourceInfo['origin']) => t(`subtitles.origin.${origin}`);

async function command(frameId: number, cmd: SessionCommand): Promise<SessionState> {
  const reply = (await browser.tabs.sendMessage(tabId, cmd, { frameId })) as { ok: true; value: SessionState } | { ok: false; error: string } | undefined;
  if (!reply?.ok) throw new Error(reply?.error ?? t('subtitles.noAnswer'));
  return reply.value;
}

function useSessions(): FrameSession[] {
  const [sessions, setSessions] = useState<FrameSession[]>([]);
  useEffect(() => {
    const key = sessionsKey(tabId);
    void browser.storage.session.get(key).then((r) => setSessions((r[key] as FrameSession[] | undefined) ?? []));
    const onChange = (changes: Record<string, { newValue?: unknown }>, area: string) => {
      if (area === 'session' && key in changes) setSessions((changes[key]!.newValue as FrameSession[] | undefined) ?? []);
    };
    browser.storage.onChanged.addListener(onChange);
    return () => browser.storage.onChanged.removeListener(onChange);
  }, []);
  return sessions;
}

function TrackChoice({ role, state, frameId, onError }: { role: SubtitleRole; state: SessionState; frameId: number; onError: (e: string) => void }) {
  const tr = useT();
  const selected = (role === 'subtitles' ? state.subtitles : state.translation) ?? NONE;
  const run = (p: Promise<unknown>) => p.catch((e: unknown) => onError(e instanceof Error ? e.message : String(e)));

  async function loadFile(file: File) {
    const parsed = await send({ type: 'readSubtitleFile', base64: await toBase64(file), name: file.name });
    await command(frameId, { type: 'session:load', role, label: file.name, origin: 'file', parsed });
  }

  return (
    <>
      <RadioGroup
        className="tracks"
        aria-label={role === 'subtitles' ? t('subtitles.subtitleTrack') : t('subtitles.translationTrack')}
        value={selected}
        onValueChange={(value) => value && run(command(frameId, { type: 'session:select', role, id: value === NONE ? null : value }))}
      >
        {state.sources.map((s) => (
          <label key={s.id} className="track">
            <Radio value={s.id}>
              <RadioIndicator />
            </Radio>
            <span className="track-text">
              <span>
                {s.label} <MachineBadge source={s} />
              </span>
              <span className="muted">
                {[languageName(s.lang), originLabel(s.origin), s.lines != null && t('subtitles.lines', { count: s.lines }), ...trackDetails(tr, s)].filter(Boolean).join(t('common.separator'))}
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
      <ChoiceNote role={role} state={state} />
      <FileInput accept={SUBTITLE_FILES} onValueChange={(files) => files[0] && run(loadFile(files[0]))}>
        <FileInputDropzone className="drop">
          <span className="muted">{t('subtitles.drop')}</span>
          <FileInputTrigger>{t('subtitles.choose')}</FileInputTrigger>
        </FileInputDropzone>
      </FileInput>
    </>
  );
}

function Offset({ label, resetLabel, value, onChange }: { label: string; resetLabel: string; value: number; onChange: (ms: number) => void }) {
  const locale = useLocale();
  const id = useId();
  return (
    <div className="offset">
      <span id={id}>{label}</span>
      <NumberInput locale={locale} value={value / 1000} step={0.1} largeStep={1} smallStep={0.01} format={{ minimumFractionDigits: 1, maximumFractionDigits: 2 }} onValueChange={(v) => v != null && onChange(Math.round(v * 1000))}>
        <NumberInputGroup>
          <NumberInputDecrement aria-label={t('subtitles.offset.earlier', { label })} />
          <NumberInputControl aria-labelledby={id} />
          <NumberInputIncrement aria-label={t('subtitles.offset.later', { label })} />
        </NumberInputGroup>
      </NumberInput>
      <span className="muted">{t('subtitles.seconds')}</span>
      <Button data-variant="ghost" disabled={!value} onClick={() => onChange(0)} aria-label={resetLabel}>
        {t('common.reset')}
      </Button>
    </div>
  );
}

function AppearanceSlider({ label, value, min, max, step, format, onChange }: { label: string; value: number; min: number; max: number; step: number; format: Intl.NumberFormatOptions; onChange: (v: number) => void }) {
  const locale = useLocale();
  return (
    <Field className="appearance">
      <Slider locale={locale} value={value} min={min} max={max} step={step} format={format} onValueChange={(v) => onChange(v as number)}>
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

export function Subtitles() {
  const t = useT();
  const locale = useLocale();
  const sessions = useSessions();
  const [frameId, setFrameId] = useState<number>();
  const [error, setError] = useState('');
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const siteLook = useSiteLook(sessions.find((s) => s.frameId === 0)?.state.host ?? sessions[0]?.state.host); // W34 (SUB-68)

  useEffect(() => void loadSettings().then(setSettings), []);

  const current = sessions.find((s) => s.frameId === frameId) ?? sessions.find((s) => s.state.subtitles) ?? sessions[0];
  const state = current?.state;
  useEffect(() => {
    document.title = state ? t('subtitles.documentTitle', { title: state.title }) : t('subtitles.documentTitleEmpty');
  }, [state?.title, locale]);

  const setAppearance = (patch: Partial<Appearance>) => {
    // W34 (SUB-68): this site's own look, when it has one.
    if (siteLook.look) return siteLook.change(patch);
    const appearance = { ...DEFAULT_APPEARANCE, ...settings.appearance, ...patch };
    setSettings((s) => ({ ...s, appearance }));
    void saveSettings({ appearance });
  };
  const offset = (role: SubtitleRole, ms: number) => {
    if (!current) return;
    command(current.frameId, { type: 'session:offset', role, ms }).catch((e: unknown) => setError(String(e)));
  };

  if (!tabId) return <main className="subtitles"><p>{t('subtitles.openFromButton')}</p></main>;
  if (!current || !state) {
    return (
      <main className="subtitles">
        <h1>{t('subtitles.heading')}</h1>
        <p className="muted">{t('subtitles.noVideo')}</p>
      </main>
    );
  }

  const target = languageName(settings.targetLang);
  const look = { ...DEFAULT_APPEARANCE, ...settings.appearance, ...siteLook.look }; // W34 (SUB-68)
  return (
    <main className="subtitles">
      <header>
        <h1>{state.title || t('subtitles.heading')}</h1>
        {sessions.length > 1 && (
          <Select value={String(current.frameId)} onValueChange={(v) => v && setFrameId(Number(v))}>
            <SelectTrigger aria-label={t('subtitles.videoLabel')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {sessions.map((s, i) => (
                <SelectItem key={s.frameId} value={String(s.frameId)}>
                  {t('subtitles.videoN', { n: i + 1, title: s.state.title })}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        {state.otherVideos ? (
          <p className="muted">
            {t('subtitles.otherVideos', { count: state.otherVideos })}{' '}
            <Button data-variant="ghost" onClick={() => void command(current.frameId, { type: 'session:nextVideo' }).catch((e: unknown) => setError(String(e)))}>
              {t('subtitles.nextVideo')}
            </Button>
          </p>
        ) : null}
        {state.message && <p className="muted">{state.message.replace(/^mitaii: /, '')}</p>}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </header>

      <section aria-labelledby="subs-heading">
        <h2 id="subs-heading">{t('subtitles.subsHeading', { language: target })}</h2>
        <TrackChoice role="subtitles" state={state} frameId={current.frameId} onError={setError} />
      </section>

      <section aria-labelledby="translation-heading">
        <h2 id="translation-heading">{t('subtitles.translationHeading', { language: languageName(settings.nativeLang) })}</h2>
        <TrackChoice role="translation" state={state} frameId={current.frameId} onError={setError} />
      </section>

      <section aria-labelledby="online-heading">
        <h2 id="online-heading">{t('subtitles.onlineHeading')}</h2>
        <OnlineSearch
          tabId={tabId}
          state={state}
          isTopFrame={current.frameId === 0}
          settings={settings}
          languageName={languageName}
          load={async (role, label, parsed, from) => {
            await command(current.frameId, { type: 'session:load', role, label, origin: 'online', parsed, ...from });
          }}
        />
      </section>

      <section aria-labelledby="cleanup-heading">
        <h2 id="cleanup-heading">{t('subs.cleanup.heading')}</h2>
        <Cleanup />
      </section>

      <section aria-labelledby="tools-heading">
        <h2 id="tools-heading">{t('subToolsPages.heading')}</h2>
        <Toolbox state={state} lang={settings.targetLang} run={(cmd) => command(current.frameId, cmd)} onError={setError} />
      </section>

      <section aria-labelledby="memory-heading">
        <h2 id="memory-heading">{t('subs.memory.heading')}</h2>
        <Remembered state={state} />
      </section>

      <section aria-labelledby="timing-heading">
        <h2 id="timing-heading">{t('subtitles.timingHeading')}</h2>
        <Offset label={t('subtitles.offset.subtitles')} resetLabel={t('subtitles.offset.resetSubtitles')} value={state.offsetMs} onChange={(ms) => offset('subtitles', ms)} />
        <Offset label={t('subtitles.offset.translation')} resetLabel={t('subtitles.offset.resetTranslation')} value={state.translationOffsetMs} onChange={(ms) => offset('translation', ms)} />
        <FieldDescription className="muted">
          <Rich text={t('subtitles.timingHelp', { offset: formatOffset(state.offsetMs) })} tags={KBD} />
        </FieldDescription>
      </section>

      <section aria-labelledby="site-heading">
        <h2 id="site-heading">{t('subtitles.siteHeading')}</h2>
        <FieldDescription className="muted">
          {state.hidesSiteCaptions ? t('subtitles.siteHidden') : t('subtitles.siteShown')}
        </FieldDescription>
        <div className="row-buttons">
          <Button onClick={() => void command(current.frameId, { type: 'session:hideSiteCaptions' }).then(() => window.blur()).catch((e: unknown) => setError(String(e)))}>
            {state.hidesSiteCaptions ? t('subtitles.sitePickAgain') : t('subtitles.siteHide')}
          </Button>
          {state.hidesSiteCaptions && (
            <Button data-variant="ghost" onClick={() => void command(current.frameId, { type: 'session:hideSiteCaptions', clear: true }).catch((e: unknown) => setError(String(e)))}>
              {t('subtitles.siteShowAgain')}
            </Button>
          )}
        </div>
        {state.hidesSiteCaptions && state.host && <ShareSite host={state.host} />}
      </section>

      <section aria-labelledby="look-heading">
        <h2 id="look-heading">{t('subtitles.lookHeading')}</h2>
        {state.host && <SiteLookSwitch host={(sessions.find((s) => s.frameId === 0) ?? current).state.host ?? state.host} on={Boolean(siteLook.look)} onChange={(on) => siteLook.setOnlyHere(on, look)} />}
        <AppearanceSlider label={t('subtitles.textSize')} value={look.scale} min={0.6} max={2} step={0.05} format={{ style: 'percent' }} onChange={(scale) => setAppearance({ scale })} />
        <AppearanceSlider label={t('subtitles.height')} value={look.bottom / 100} min={0} max={0.6} step={0.01} format={{ style: 'percent' }} onChange={(v) => setAppearance({ bottom: Math.round(v * 100) })} />
        <AppearanceSlider label={t('subtitles.background')} value={look.background} min={0} max={1} step={0.05} format={{ style: 'percent' }} onChange={(background) => setAppearance({ background })} />
      </section>
    </main>
  );
}
