/**
 * Settings → Dictionaries → Computer voices: per language, its voices as one list. Each voice row
 * shows what it is like, its size and licence, its state (not downloaded, downloading, downloaded,
 * in use) and its actions in one place: Download, Use, Test (the voice in use), Remove. Every
 * downloaded voice stays until it is removed, so switching back needs no new download. Also the
 * switch for preferring the built-in voice, what the play buttons use per language, and the space
 * the downloaded voices take.
 */
import { Button } from '@ui-sdk/react/button';
import { formatFileSize } from '@ui-sdk/react/file-input';
import { Field, FieldDescription, FieldLabel } from '@ui-sdk/react/field';
import { Progress, ProgressIndicator, ProgressTrack } from '@ui-sdk/react/progress';
import { Switch, SwitchThumb } from '@ui-sdk/react/switch';
import { useCallback, useEffect, useRef, useState } from 'react';
import { pickVoice, speak, type PlayResult } from '../dictionaries/speak.ts';
import { getLocale } from '../i18n/core.ts';
import { formatPercent, languageName } from '../i18n/format.ts';
import { useT } from '../i18n/react.tsx';
import { callModule, type ModuleMessage } from '../modules/types.ts';
import { requestVoiceAccess } from './download.ts';
import type { TtsStatus, VoiceStatus } from './handler.ts';
import { updateTtsSettings } from './settings.ts';
import { setTermsAccepted } from './terms.ts';
import { VOICE_HINTS, VoiceAbout, VoiceTermsBox } from './VoiceChoice.tsx';

export interface VoicesSettingsDeps {
  call: (message: ModuleMessage) => Promise<unknown>;
  requestAccess: () => Promise<boolean>;
  speak: (lang: string, text: string) => Promise<PlayResult>;
  systemVoices: () => SpeechSynthesisVoice[];
  setPrefer: (on: boolean) => Promise<unknown>;
  /** Records the learner's "I accept" for a voice's terms (lib/tts/terms.ts). */
  acceptTerms: (voiceId: string, accepted: boolean) => Promise<unknown>;
}

const DEFAULT_DEPS: VoicesSettingsDeps = {
  call: (message) => callModule(message),
  requestAccess: requestVoiceAccess,
  speak: (lang, text) => speak(lang, text, { only: 'builtIn' }),
  systemVoices: () => globalThis.speechSynthesis?.getVoices() ?? [],
  setPrefer: (on) => updateTtsSettings({ preferBuiltIn: on }),
  acceptTerms: setTermsAccepted,
};

/** The device's voices, which some browsers list a moment after the page loads. */
function useSystemVoices(read: () => SpeechSynthesisVoice[]): SpeechSynthesisVoice[] {
  const [list, setList] = useState<SpeechSynthesisVoice[]>(() => read());
  useEffect(() => {
    const synth = globalThis.speechSynthesis;
    const update = () => setList(read());
    update();
    synth?.addEventListener?.('voiceschanged', update);
    return () => synth?.removeEventListener?.('voiceschanged', update);
  }, [read]);
  return list;
}

const SAMPLES = { de: 'tts.settings.sample.de', ja: 'tts.settings.sample.ja', zh: 'tts.settings.sample.zh' } as const;

type VoiceState = 'notDownloaded' | 'downloading' | 'downloaded' | 'inUse';

const stateOf = (voice: VoiceStatus): VoiceState => (voice.progress.state === 'downloading' ? 'downloading' : voice.inUse ? 'inUse' : voice.installed ? 'downloaded' : 'notDownloaded');

/** A note under a voice; `download` marks a failed download's, dropped once the voice is downloaded. */
interface Note {
  text: string;
  error?: boolean;
  download?: boolean;
}

/**
 * Settings → Computer voices. With `lang` (the welcome page's Downloads step), only that language's
 * voices, without the section's title, the "prefer" switch and the storage line.
 */
export function VoicesSettings({ deps: given, lang: only }: { deps?: Partial<VoicesSettingsDeps>; lang?: string }) {
  const t = useT();
  const [deps] = useState(() => ({ ...DEFAULT_DEPS, ...given }));
  const [status, setStatus] = useState<TtsStatus | undefined>();
  const [notes, setNotes] = useState<Record<string, Note>>({});
  const [busy, setBusy] = useState<string | undefined>();
  /** Terms accepted on this page, before the next status says so. */
  const [accepted, setAccepted] = useState<Record<string, boolean>>({});
  const system = useSystemVoices(deps.systemVoices);
  const list = useRef<HTMLDivElement>(null);
  /** The row to give focus back to once an action redrew it (its button may have been replaced). */
  const refocus = useRef<string | undefined>(undefined);

  const refresh = useCallback(async () => {
    try {
      const next = (await deps.call({ type: 'tts:status' })) as TtsStatus;
      setStatus(next);
      // A download that failed earlier and succeeded since (here or from another page) leaves no error behind.
      const installed = new Set(next.voices.filter((v) => v.installed).map((v) => v.id));
      setNotes((n) => (Object.entries(n).some(([id, note]) => note.download && installed.has(id)) ? Object.fromEntries(Object.entries(n).filter(([id, note]) => !(note.download && installed.has(id)))) : n));
    } catch {
      // The background is starting: the next poll gets it.
    }
  }, [deps]);

  const downloading = status?.voices.some((v) => v.progress.state === 'downloading') ?? false;
  useEffect(() => {
    void refresh();
  }, [refresh]);
  useEffect(() => {
    if (!downloading) return;
    const timer = setInterval(() => void refresh(), 500);
    return () => clearInterval(timer);
  }, [downloading, refresh]);

  useEffect(() => {
    const id = refocus.current;
    if (!id) return;
    const row = list.current?.querySelector<HTMLElement>(`[data-voice-row="${CSS.escape(id)}"]`);
    if (!row) return;
    // Only when focus was lost with the button the click replaced, not taken elsewhere meanwhile.
    const active = document.activeElement;
    if (active && active !== document.body && !row.contains(active)) {
      refocus.current = undefined;
      return;
    }
    const target = row.querySelector<HTMLElement>('.voice-actions [data-slot="button"]:not([aria-disabled="true"]):not(:disabled)') ?? row;
    target.focus();
    refocus.current = undefined;
  });

  const note = (id: string, value: Note) => setNotes((n) => ({ ...n, [id]: value }));
  /** A voice became its language's: what other voices of the language said before is out of date. */
  const inUseNote = (voice: VoiceStatus) => {
    const others = new Set((status?.voices ?? []).filter((v) => v.lang === voice.lang && v.id !== voice.id).map((v) => v.id));
    setNotes((n) => ({ ...Object.fromEntries(Object.entries(n).filter(([id]) => !others.has(id))), [voice.id]: { text: t('voiceRow.nowInUse', { name: voice.name, language: language(voice) }) } }));
  };
  const language = (voice: VoiceStatus) => languageName(voice.lang);

  const download = async (voice: VoiceStatus) => {
    // The permission prompt must come straight from the click.
    const allowed = await deps.requestAccess().catch(() => false);
    if (!allowed) return note(voice.id, { text: t('tts.settings.denied'), error: true, download: true });
    note(voice.id, { text: '' });
    refocus.current = voice.id;
    const work = deps.call({ type: 'tts:install', lang: voice.lang, voiceId: voice.id });
    void refresh();
    try {
      await work;
      inUseNote(voice);
    } catch (error) {
      note(voice.id, { text: error instanceof Error ? error.message : String(error), error: true, download: true });
    }
    refocus.current = voice.id;
    await refresh();
  };

  const use = async (voice: VoiceStatus) => {
    setBusy(voice.id);
    try {
      await deps.call({ type: 'tts:use', voiceId: voice.id });
      inUseNote(voice);
    } catch (error) {
      note(voice.id, { text: error instanceof Error ? error.message : String(error), error: true });
    }
    setBusy(undefined);
    refocus.current = voice.id;
    await refresh();
  };

  const remove = async (voice: VoiceStatus) => {
    setBusy(voice.id);
    try {
      await deps.call({ type: 'tts:remove', lang: voice.lang, voiceId: voice.id });
      note(voice.id, { text: t('voiceRow.removed', { name: voice.name }) });
    } catch (error) {
      note(voice.id, { text: error instanceof Error ? error.message : String(error), error: true });
    }
    setBusy(undefined);
    refocus.current = voice.id;
    await refresh();
  };

  const test = async (voice: VoiceStatus) => {
    setBusy(voice.id);
    note(voice.id, { text: t('tts.settings.testing') });
    const sample = voice.lang in SAMPLES ? t(SAMPLES[voice.lang as keyof typeof SAMPLES]) : voice.name;
    const result = await deps.speak(voice.lang, sample).catch((error: unknown): PlayResult => ({ kind: 'none', label: String(error) }));
    note(voice.id, { text: result.label, error: result.kind === 'none' });
    setBusy(undefined);
  };

  const prefer = status?.settings.preferBuiltIn ?? false;
  const setPrefer = async (on: boolean) => {
    setStatus((s) => s && { ...s, settings: { ...s.settings, preferBuiltIn: on } });
    await deps.setPrefer(on);
  };

  const accept = async (voice: VoiceStatus, on: boolean) => {
    setAccepted((a) => ({ ...a, [voice.id]: on }));
    await deps.acceptTerms(voice.id, on);
  };

  /** The language's voices, in catalog order of languages; the recommended one first. */
  const languages = new Map<string, VoiceStatus[]>();
  for (const v of status?.voices ?? []) if (!only || v.lang === only) languages.set(v.lang, [...(languages.get(v.lang) ?? []), v]);
  for (const group of languages.values()) group.sort((a, b) => Number(Boolean(b.preferred)) - Number(Boolean(a.preferred)));

  /** What the play buttons use for this language now. */
  const plays = (lang: string, inUse: VoiceStatus | undefined): string => {
    const own = pickVoice(system, lang);
    if (inUse && (prefer || !own)) return t('tts.settings.playsBuiltIn', { name: inUse.name });
    if (own) return t('tts.settings.playsSystem', { name: own.name });
    return t('tts.settings.playsNothing');
  };

  const storage = status?.storage ?? 0;

  const row = (voice: VoiceStatus) => {
    const lang = language(voice);
    const size = formatFileSize(voice.size, getLocale());
    const state = stateOf(voice);
    const progress = voice.progress;
    const percent = formatPercent(progress.received / Math.max(1, progress.total));
    const isAccepted = !voice.terms || (accepted[voice.id] ?? voice.accepted ?? false);
    const shown: Note | undefined = notes[voice.id] ?? (progress.state === 'error' && progress.error ? { text: progress.error, error: true } : undefined);
    const nameId = `voice-name-${voice.id}`;
    const off = busy === voice.id;
    const stateText = state === 'downloading' ? t('voiceRow.state.downloading', { percent }) : t(`voiceRow.state.${state}` as const);
    return (
      <li key={voice.id} className="voice-item" data-voice-row={voice.id} data-state={state} tabIndex={-1} aria-labelledby={nameId}>
        <div className="voice-head">
          <div className="voice-text">
            <div className="voice-title">
              <span id={nameId} className="voice-name">
                {voice.name}
              </span>
              {voice.preferred && <span className="voice-tag">{t('voiceRow.recommended')}</span>}
              <span className="voice-state" data-state={state}>
                {stateText}
              </span>
            </div>
            <div className="voice-meta">
              {voice.engine ? `${t(VOICE_HINTS[voice.engine])} · ` : ''}
              {size} ·{' '}
              <a href={voice.licence.url} target="_blank" rel="noreferrer">
                {t('voiceRow.licence', { licence: voice.licence.name })}
              </a>
            </div>
          </div>
          <div className="voice-actions">
            {state === 'notDownloaded' || state === 'downloading' ? (
              <Button aria-label={t('voiceRow.downloadLabel', { language: lang, name: voice.name, size })} disabled={state === 'downloading' || !isAccepted} focusableWhenDisabled onClick={() => void download(voice)}>
                {t('voiceRow.download')}
              </Button>
            ) : (
              <>
                {state === 'downloaded' && (
                  <Button aria-label={t('voiceRow.useLabel', { name: voice.name, language: lang })} disabled={off || !isAccepted} focusableWhenDisabled onClick={() => void use(voice)}>
                    {t('voiceRow.use')}
                  </Button>
                )}
                {state === 'inUse' && (
                  <Button aria-label={t('voiceRow.testLabel', { language: lang, name: voice.name })} disabled={off} focusableWhenDisabled onClick={() => void test(voice)}>
                    {t('voiceRow.test')}
                  </Button>
                )}
                <Button data-variant="ghost" aria-label={t('voiceRow.removeLabel', { language: lang, name: voice.name })} disabled={off} focusableWhenDisabled onClick={() => void remove(voice)}>
                  {t('voiceRow.remove')}
                </Button>
              </>
            )}
          </div>
        </div>
        {state === 'downloading' && (
          <Progress value={progress.received} max={Math.max(1, progress.total)} aria-label={t('voiceRow.downloadLabel', { language: lang, name: voice.name, size })} getValueLabel={() => t('voiceRow.state.downloading', { percent })}>
            <ProgressTrack>
              <ProgressIndicator />
            </ProgressTrack>
          </Progress>
        )}
        {!isAccepted && <p className="voice-note">{t(voice.installed ? 'voiceRow.termsNeededUse' : 'voiceRow.termsNeeded')}</p>}
        {voice.terms && (!voice.installed || !isAccepted) && <VoiceTermsBox voice={voice} language={lang} accepted={isAccepted} onAccept={(on) => void accept(voice, on)} />}
        <VoiceAbout voice={voice} language={lang} />
        {/* Always in the page, so screen readers announce what appears in it. */}
        <p className="voice-note" role="status">
          {shown && !shown.error ? shown.text : ''}
        </p>
        {shown?.error && shown.text && (
          <p className="voice-note error" role="alert">
            {shown.text}
          </p>
        )}
      </li>
    );
  };

  const groups = (
    <div className="voice-languages" ref={list}>
      {[...languages].map(([lang, group]) => {
        const name = languageName(lang);
        const inUse = group.find((v) => v.inUse);
        return (
          <section key={lang} className="voice-language" aria-labelledby={`voice-${lang}`}>
            <h4 id={`voice-${lang}`}>{name}</h4>
            <p className="section-note">{t('tts.settings.plays', { what: plays(lang, inUse) })}</p>
            <ul className="voice-items" aria-label={t('voiceRow.list', { language: name })}>
              {group.map(row)}
            </ul>
          </section>
        );
      })}
    </div>
  );

  if (only) return <div className="voices-settings voices-one">{groups}</div>;
  return (
    <section className="voices-settings" aria-labelledby="voices-title">
      <h3 id="voices-title">{t('tts.settings.title')}</h3>
      <p className="section-note">{t('tts.settings.note')}</p>
      <Field>
        <div className="setting-row">
          <FieldLabel>{t('tts.settings.prefer')}</FieldLabel>
          <Switch checked={prefer} onCheckedChange={(on) => void setPrefer(Boolean(on))}>
            <SwitchThumb />
          </Switch>
        </div>
        <FieldDescription className="section-note">{t('tts.settings.preferNote')}</FieldDescription>
      </Field>
      {status && <p className="section-note voice-storage">{storage > 0 ? t('voiceRow.storage', { size: formatFileSize(storage, getLocale()) }) : t('voiceRow.storageNone')}</p>}
      {groups}
    </section>
  );
}
