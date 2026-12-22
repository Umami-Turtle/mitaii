/**
 * LISTEN-05 (W64): say the line after it, then hear the line and yourself in turn. No score: the learner
 * compares by ear, as shadowing is practised. The recording stays in this page (lib/library/recorder.ts).
 */
import { Button } from '@ui-sdk/react/button';
import { useEffect, useRef, useState } from 'react';
import { useT } from '../../lib/i18n/react.tsx';
import { dropRecording, record, RecordError, recordFor, type Recorder, type Recording } from '../../lib/library/recorder.ts';

type Step = 'ready' | 'recording' | 'line' | 'own' | 'heard';

export interface ShadowProps {
  text: string;
  lang: string;
  /** The line's length, for how long to record. */
  lineMs: number;
  /** Plays the line and resolves when it has ended or was stopped. */
  playLine: () => Promise<void>;
  stopLine: () => void;
  onNext: () => void;
}

export function Shadow({ text, lang, lineMs, playLine, stopLine, onNext }: ShadowProps) {
  const t = useT();
  const [step, setStep] = useState<Step>('ready');
  const [shown, setShown] = useState(false);
  const [problem, setProblem] = useState('');
  const [own, setOwn] = useState<Recording>();
  const recorder = useRef<Recorder>(undefined);
  const audio = useRef<HTMLAudioElement>(undefined);
  const latest = useRef<Recording>(undefined);
  /** Counts what was started, so an older turn never goes on over a newer one. */
  const turn = useRef(0);

  const quiet = () => {
    turn.current++;
    stopLine();
    audio.current?.pause();
  };
  useEffect(
    () => () => {
      quiet();
      recorder.current?.stop();
      dropRecording(latest.current);
      latest.current = undefined;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const playOwn = (recording: Recording) =>
    new Promise<void>((resolve) => {
      const el = (audio.current ??= new Audio());
      el.onended = el.onpause = el.onerror = () => resolve();
      el.src = recording.url;
      void el.play().catch(() => resolve());
    });

  const both = async (recording: Recording) => {
    quiet();
    const mine = turn.current;
    setStep('line');
    await playLine();
    if (mine !== turn.current) return;
    setStep('own');
    await playOwn(recording);
    if (mine === turn.current) setStep('heard');
  };

  const start = async () => {
    quiet();
    const mine = turn.current;
    setProblem('');
    try {
      const r = await record(recordFor(lineMs));
      if (mine !== turn.current) {
        void r.done.then(dropRecording, () => {});
        return r.stop();
      }
      recorder.current = r;
      setStep('recording');
      const made = await r.done;
      recorder.current = undefined;
      if (mine !== turn.current) return dropRecording(made);
      dropRecording(latest.current);
      latest.current = made;
      setOwn(made);
      await both(made);
    } catch (error) {
      recorder.current = undefined;
      if (mine !== turn.current) return;
      setStep(latest.current ? 'heard' : 'ready');
      setProblem(t(`practice.shadow.problem.${error instanceof RecordError ? error.problem : 'failed'}`));
    }
  };

  const status = step === 'recording' ? t('practice.shadow.recording') : step === 'line' ? t('practice.shadow.line') : step === 'own' ? t('practice.shadow.own') : '';
  return (
    <div className="drill-shadow">
      {shown ? (
        <p className="drill-line" lang={lang}>
          {text}
        </p>
      ) : (
        <Button data-variant="ghost" onClick={() => setShown(true)}>
          {t('library.drills.show')}
        </Button>
      )}
      <div className="drill-actions">
        {step === 'recording' ? (
          <Button data-variant="solid" onClick={() => recorder.current?.stop()}>
            {t('practice.shadow.stop')}
          </Button>
        ) : (
          <Button data-variant={own ? undefined : 'solid'} onClick={() => void start()}>
            {own ? t('practice.shadow.again') : t('practice.shadow.record')}
          </Button>
        )}
        {own && step !== 'recording' && (
          <>
            <Button onClick={() => void both(own)}>{t('practice.shadow.both')}</Button>
            <Button data-variant="ghost" render={<a href={own.url} download={`${t('practice.shadow.fileName')}.${own.extension}`} />}>
              {t('practice.shadow.keep')}
            </Button>
          </>
        )}
      </div>
      <p role="status" className="drill-status">
        {status}
      </p>
      {problem && <p role="alert">{problem}</p>}
      <p className="muted lib-note">{t('practice.shadow.private')}</p>
      <Button data-variant={own ? 'solid' : 'ghost'} onClick={onNext}>
        {t('library.drills.next')}
      </Button>
    </div>
  );
}
