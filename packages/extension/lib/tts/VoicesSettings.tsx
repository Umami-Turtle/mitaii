/**
 * Settings → Dictionaries → Computer voices: download or remove each language's built-in voice (size
 * and licence shown), test it, and choose whether it speaks even when the device has a voice.
 * Shows, per language, which voice the play buttons will use.
 */
import { Button } from '@ui-sdk/react/button';
import { formatFileSize } from '@ui-sdk/react/file-input';
import { Field, FieldDescription, FieldLabel } from '@ui-sdk/react/field';
import { Progress, ProgressIndicator, ProgressTrack } from '@ui-sdk/react/progress';
import { Switch, SwitchThumb } from '@ui-sdk/react/switch';
import { useCallback, useEffect, useState } from 'react';
import { pickVoice, speak, type PlayResult } from '../dictionaries/speak.ts';
import { getLocale } from '../i18n/core.ts';
import { formatPercent, languageName } from '../i18n/format.ts';
import { useT } from '../i18n/react.tsx';
import { callModule, type ModuleMessage } from '../modules/types.ts';
import { requestVoiceAccess } from './download.ts';
import type { TtsStatus, VoiceStatus } from './handler.ts';
import { updateTtsSettings } from './settings.ts';
import { setTermsAccepted } from './terms.ts';
import { VoiceChoice, VoiceCredit, VoiceTermsBox } from './VoiceChoice.tsx';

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

export function VoicesSettings({ deps: given }: { deps?: Partial<VoicesSettingsDeps> }) {
  const t = useT();
  const [deps] = useState(() => ({ ...DEFAULT_DEPS, ...given }));
  const [status, setStatus] = useState<TtsStatus | undefined>();
  const [notes, setNotes] = useState<Record<string, { text: string; error?: boolean }>>({});
  const [busy, setBusy] = useState<string | undefined>();
  /** The voice picked per language, before it is downloaded; and terms accepted on this page. */
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const [accepted, setAccepted] = useState<Record<string, boolean>>({});
  const system = useSystemVoices(deps.systemVoices);

  const refresh = useCallback(async () => {
    try {
      setStatus((await deps.call({ type: 'tts:status' })) as TtsStatus);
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

  const note = (lang: string, text: string, error = false) => setNotes((n) => ({ ...n, [lang]: { text, error } }));

  const download = async (voice: VoiceStatus) => {
    // The permission prompt must come straight from the click.
    const allowed = await deps.requestAccess().catch(() => false);
    if (!allowed) return note(voice.lang, t('tts.settings.denied'), true);
    note(voice.lang, '');
    const work = deps.call({ type: 'tts:install', lang: voice.lang, voiceId: voice.id });
    void refresh();
    try {
      await work;
    } catch (error) {
      note(voice.lang, error instanceof Error ? error.message : String(error), true);
    }
    await refresh();
  };

  const remove = async (voice: VoiceStatus) => {
    setBusy(voice.lang);
    try {
      await deps.call({ type: 'tts:remove', lang: voice.lang });
      note(voice.lang, t('tts.settings.removed'));
    } catch (error) {
      note(voice.lang, error instanceof Error ? error.message : String(error), true);
    }
    setBusy(undefined);
    await refresh();
  };

  const test = async (voice: VoiceStatus) => {
    setBusy(voice.lang);
    note(voice.lang, t('tts.settings.testing'));
    const sample = voice.lang in SAMPLES ? t(SAMPLES[voice.lang as keyof typeof SAMPLES]) : voice.name;
    const result = await deps.speak(voice.lang, sample).catch((error: unknown): PlayResult => ({ kind: 'none', label: String(error) }));
    note(voice.lang, result.label, result.kind === 'none');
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

  /** The language's voices, in catalog order of languages. */
  const languages = new Map<string, VoiceStatus[]>();
  for (const v of status?.voices ?? []) languages.set(v.lang, [...(languages.get(v.lang) ?? []), v]);
  // The recommended voice first, the others in catalog order (like `voicesFor`).
  for (const group of languages.values()) group.sort((a, b) => Number(Boolean(b.preferred)) - Number(Boolean(a.preferred)));

  /** What the play buttons use for this language now. */
  const plays = (lang: string, installed: VoiceStatus | undefined): string => {
    const own = pickVoice(system, lang);
    if (installed && (prefer || !own)) return t('tts.settings.playsBuiltIn', { name: installed.name });
    if (own) return t('tts.settings.playsSystem', { name: own.name });
    return t('tts.settings.playsNothing');
  };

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
      <ul className="setting-list voice-list">
        {[...languages].map(([lang, group]) => {
          const installed = group.find((v) => v.installed);
          const preferred = group.find((v) => v.preferred) ?? group[0]!;
          const voice = group.find((v) => v.id === (chosen[lang] ?? installed?.id)) ?? preferred;
          const language = languageName(voice.lang);
          const size = formatFileSize(voice.size, getLocale());
          const progress = voice.progress;
          const running = progress.state === 'downloading';
          const isAccepted = !voice.terms || (accepted[voice.id] ?? voice.accepted ?? false);
          const shown = notes[voice.lang] ?? (progress.state === 'error' && progress.error ? { text: progress.error, error: true } : undefined);
          return (
            <li key={lang} className="voice-row" aria-labelledby={`voice-${lang}`}>
              <div className="setting-row">
                <div>
                  <b id={`voice-${lang}`}>{t('tts.settings.language', { language, name: voice.name })}</b>
                  <div className="section-note">
                    {t('tts.settings.details', { size, source: voice.source.name })} ·{' '}
                    <a href={voice.licence.url} target="_blank" rel="noreferrer">
                      {t('tts.settings.licence', { licence: voice.licence.name })}
                    </a>
                  </div>
                  <VoiceCredit voice={voice} />
                  <div className="section-note">{t('tts.settings.plays', { what: plays(lang, installed) })}</div>
                </div>
                <div className="voice-controls">
                  {voice.installed ? (
                    <>
                      <span className="section-note">{t('tts.settings.installed')}</span>
                      <Button aria-label={t('tts.settings.testLabel', { language })} disabled={busy === voice.lang} focusableWhenDisabled onClick={() => void test(voice)}>
                        {t('tts.settings.test')}
                      </Button>
                      <Button data-variant="ghost" aria-label={t('tts.settings.removeLabel', { language })} disabled={busy === voice.lang} focusableWhenDisabled onClick={() => void remove(voice)}>
                        {t('tts.settings.remove')}
                      </Button>
                    </>
                  ) : (
                    <Button aria-label={t('tts.settings.downloadLabel', { language, size })} disabled={running || !isAccepted} focusableWhenDisabled onClick={() => void download(voice)}>
                      {running ? t('tts.settings.downloading', { percent: formatPercent(progress.received / Math.max(1, progress.total)) }) : t('tts.settings.download', { size })}
                    </Button>
                  )}
                </div>
              </div>
              {group.length > 1 && <VoiceChoice language={language} voices={group} value={voice.id} onChange={(id) => setChosen((c) => ({ ...c, [lang]: id }))} />}
              {voice.terms && !voice.installed && <VoiceTermsBox voice={voice} accepted={isAccepted} onAccept={(on) => void accept(voice, on)} />}
              {!voice.installed && !isAccepted && <p className="section-note">{t('voiceTerms.needed')}</p>}
              {!voice.installed && installed && <p className="section-note">{t('voiceChoice.replaces', { language })}</p>}
              {running && (
                <Progress value={progress.received} max={Math.max(1, progress.total)} aria-label={t('tts.settings.downloadLabel', { language, size })} getValueLabel={() => t('tts.settings.downloading', { percent: formatPercent(progress.received / Math.max(1, progress.total)) })}>
                  <ProgressTrack>
                    <ProgressIndicator />
                  </ProgressTrack>
                </Progress>
              )}
              {shown?.text && (
                <p className={`section-note ${shown.error ? 'error' : ''}`} role={shown.error ? 'alert' : 'status'}>
                  {shown.text}
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
