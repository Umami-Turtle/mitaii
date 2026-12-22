/**
 * W64, in the player's panel behind "Just listen":
 *
 * - LISTEN-08: the picture off; the subtitle line is hidden and the show key brings back the one being said.
 * - LISTEN-04: the lines' sound without the silences, saved as a file, with the lines listed. The file is
 *   made in this page from the learner's own file; nothing is uploaded.
 */
import { Button } from '@ui-sdk/react/button';
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from '@ui-sdk/react/collapsible';
import { Field, FieldDescription, FieldLabel } from '@ui-sdk/react/field';
import { Progress, ProgressIndicator, ProgressTrack } from '@ui-sdk/react/progress';
import { Switch, SwitchThumb } from '@ui-sdk/react/switch';
import type { Cue } from '@mitaii/engine/view';
import { useEffect, useRef, useState } from 'react';
import { KBD, Rich, useT } from '../../lib/i18n/react.tsx';
import { clock, formatTime } from '../../lib/library/ui.tsx';
import { condense, condensedSrt, type Condensed } from '../../lib/local-video/condense.ts';
import { CondenseError, condensedSound, readSound } from '../../lib/local-video/condense-audio.ts';
import { stem } from '../../lib/local-video/names.ts';

export interface ListeningProps {
  file: File;
  video: () => HTMLVideoElement | null;
  /** The subtitle lines on the video's clock. */
  lines: () => Cue[];
  lang?: string;
  soundOnly: boolean;
  onSoundOnly: (on: boolean) => void;
  /** The key that shows the hidden line. */
  showKey: string;
  open?: boolean;
}

type Work = { step: 'idle' } | { step: 'busy'; share?: number } | { step: 'done'; made: Condensed; url: string; name: string; srt: string } | { step: 'failed'; text: string };

export function Listening({ file, video, lines, lang, soundOnly, onSoundOnly, showKey, open }: ListeningProps) {
  const t = useT();
  const [work, setWork] = useState<Work>({ step: 'idle' });
  const abort = useRef<AbortController>(undefined);
  // Another file, or the page closing: what was being made is dropped, and its addresses are let go.
  const urls = useRef<string[]>([]);
  const drop = () => {
    abort.current?.abort();
    for (const url of urls.current) URL.revokeObjectURL(url);
    urls.current = [];
  };
  useEffect(() => {
    setWork({ step: 'idle' });
    return drop;
  }, [file]);

  const make = async (upToHere: boolean) => {
    const el = video();
    if (!el) return;
    drop();
    const control = (abort.current = new AbortController());
    const seconds = Number.isFinite(el.duration) ? el.duration : 0;
    const made = condense(lines(), (upToHere ? el.currentTime : seconds) * 1000);
    if (!made.lines.length) return setWork({ step: 'failed', text: t('practice.condense.noLines') });
    setWork({ step: 'busy' });
    try {
      const sound = await readSound(file, seconds);
      if (control.signal.aborted) return;
      let shown = 0;
      const { blob, extension } = await condensedSound(sound, made.pieces, (share) => {
        if (share - shown < 0.02 && share < 1) return;
        shown = share;
        if (!control.signal.aborted) setWork({ step: 'busy', share });
      }, control.signal);
      if (control.signal.aborted) return;
      const url = URL.createObjectURL(blob);
      const srt = URL.createObjectURL(new Blob([condensedSrt(made.lines)], { type: 'application/x-subrip' }));
      urls.current = [url, srt];
      setWork({ step: 'done', made, url, srt, name: `${stem(file.name)} - ${t('practice.condense.fileName')}.${extension}` });
    } catch (error) {
      if (control.signal.aborted) return;
      setWork({ step: 'failed', text: t(error instanceof CondenseError ? `practice.condense.problem.${error.problem}` : 'practice.condense.problem.sound') });
    }
  };

  return (
    <Collapsible className="listening" defaultOpen={open}>
      <CollapsibleTrigger data-variant="ghost">{t('practice.listen.title')}</CollapsibleTrigger>
      <CollapsiblePanel>
        <div className="listening-body">
          <Field className="setting">
            <FieldLabel>{t('practice.listen.pictureOff')}</FieldLabel>
            <Switch checked={soundOnly} onCheckedChange={(on: boolean) => onSoundOnly(on)}>
              <SwitchThumb />
            </Switch>
            <FieldDescription>
              <Rich text={t('practice.listen.pictureOffHint', { key: showKey })} tags={KBD} />
            </FieldDescription>
          </Field>
          <section aria-labelledby="condense-heading">
            <h3 id="condense-heading">{t('practice.condense.title')}</h3>
            <p className="muted">{t('practice.condense.hint')}</p>
            {work.step === 'busy' ? (
              <div role="status" className="condense-busy">
                <Progress value={work.share === undefined ? null : Math.round(work.share * 100)} max={100} aria-label={t('practice.condense.making')}>
                  <ProgressTrack>
                    <ProgressIndicator />
                  </ProgressTrack>
                </Progress>
                <Button
                  data-variant="ghost"
                  onClick={() => {
                    drop();
                    setWork({ step: 'idle' });
                  }}
                >
                  {t('common.cancel')}
                </Button>
              </div>
            ) : (
              <div className="row-buttons">
                <Button onClick={() => void make(false)}>{t('practice.condense.all')}</Button>
                <Button data-variant="ghost" onClick={() => void make(true)}>
                  {t('practice.condense.soFar')}
                </Button>
              </div>
            )}
            {work.step === 'failed' && (
              <p className="error" role="alert">
                {work.text}
              </p>
            )}
            {work.step === 'done' && (
              <div className="condense-done">
                <p role="status">{t('practice.condense.done', { count: work.made.lines.length, time: formatTime(work.made.durationMs) })}</p>
                <div className="row-buttons">
                  <Button data-variant="solid" render={<a href={work.url} download={work.name} />}>
                    {t('practice.condense.save')}
                  </Button>
                  <Button data-variant="ghost" render={<a href={work.srt} download={work.name.replace(/\.\w+$/, '.srt')} />}>
                    {t('practice.condense.saveLines')}
                  </Button>
                </div>
                <Collapsible>
                  <CollapsibleTrigger data-variant="ghost">{t('practice.condense.lines')}</CollapsibleTrigger>
                  <CollapsiblePanel>
                    <ol className="condense-lines">
                      {work.made.lines.map((l) => (
                        <li key={`${l.startMs}|${l.videoMs}`}>
                          <span className="muted">{clock(l.startMs)}</span> <span lang={lang}>{l.text}</span>
                        </li>
                      ))}
                    </ol>
                  </CollapsiblePanel>
                </Collapsible>
              </div>
            )}
          </section>
        </div>
      </CollapsiblePanel>
    </Collapsible>
  );
}
