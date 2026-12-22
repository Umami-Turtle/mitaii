/**
 * LISTEN-03 (W55): listening drills on lines already heard whose sound was kept (cards with sound,
 * lines saved while watching with their moment):
 *
 * - type what you hear (dictation), compared forgivingly like typed answers on cards (SRS-18);
 * - fill the gap: the least known word of the line blanked;
 * - the speed ladder: the same line at 0.75×, 1× and 1.25×, the text hidden until asked for.
 *
 * W64 (LISTEN-05): say the line after it and hear both in turn (Shadow.tsx).
 *
 * W64 (KNOW-27): the same drills on lines with the words the learner often misses by ear
 * (`#drills=missed`): the gap is that word, and a line whose sound is not kept is read by a computer voice.
 *
 * Words caught feed W54's listening knowledge (`heard`), words missed its `listenMiss` (as "Didn't catch
 * that"), through `library:drillResult`.
 */
import { Button } from '@ui-sdk/react/button';
import { Field, FieldLabel } from '@ui-sdk/react/field';
import { Input } from '@ui-sdk/react/input';
import { SegmentedControl, SegmentedControlIndicator, SegmentedControlItem } from '@ui-sdk/react/segmented-control';
import type { KnowledgeState, Token } from '@mitaii/engine/view';
import { useEffect, useRef, useState } from 'react';
import { formatNumber } from '../../lib/i18n/format.ts';
import { useT } from '../../lib/i18n/react.tsx';
import { library } from '../../lib/library/client.ts';
import { DictationResult } from '../../lib/library/DictationResult.tsx';
import { compareDictation, compareGap, gapWord, LADDER, type Dictation } from '../../lib/library/dictation.ts';
import { drillClip, lineSaid, playAt, sayLine, stopVoice, type Playing } from '../../lib/library/drill-audio.ts';
import type { DrillLine } from '../../lib/library/service.ts';
import { send } from '../../lib/protocol.ts';
import { Shadow } from './Shadow.tsx'; // W64 (LISTEN-05)

type Mode = 'dictation' | 'gap' | 'ladder' | 'shadow';
/** Lines in one round. */
export const ROUND = 10;

const speedText = (rate: number) => `${formatNumber(rate)}×`;

interface Analysed {
  tokens: Token[];
  states: Record<string, KnowledgeState>;
}

function Drill({ line, mode, lang, onNext }: { line: DrillLine; mode: Mode; lang: string; onNext: () => void }) {
  const t = useT();
  const [analysed, setAnalysed] = useState<Analysed>();
  const [typed, setTyped] = useState('');
  const [result, setResult] = useState<Dictation>();
  const [gapVerdict, setGapVerdict] = useState<'right' | 'close' | 'wrong'>();
  const [step, setStep] = useState(0);
  const [ladder, setLadder] = useState<'caught' | 'shown'>();
  const [problem, setProblem] = useState('');
  const [voice, setVoice] = useState('');
  const playing = useRef<Playing | undefined>(undefined);
  const clip = useRef<Awaited<ReturnType<typeof drillClip>> | null | undefined>(undefined);
  const input = useRef<HTMLInputElement>(null);
  /** Counts what was asked to play or stop: a sound still loading then never starts late, over a recording. */
  const asked = useRef(0);
  const stop = () => {
    asked.current++;
    playing.current?.stop();
    stopVoice();
  };

  useEffect(() => {
    void send({ type: 'analyze', lang, lines: [line.text] }).then(
      (r) => setAnalysed({ tokens: r.lines[0] ?? [], states: r.states }),
      () => setAnalysed({ tokens: [], states: {} }),
    );
    return stop;
  }, [line, lang]);

  const play = async (rate = 1) => {
    const mine = ++asked.current;
    playing.current?.stop();
    if (line.kind === 'voice') {
      const read = await sayLine(lang, line.text, rate).catch(() => undefined);
      setVoice(read ?? '');
      return setProblem(read ? '' : t('practice.ear.noVoice'));
    }
    if (clip.current === undefined) clip.current = (await drillClip(line).catch(() => undefined)) ?? null;
    if (mine !== asked.current) return;
    if (!clip.current) return setProblem(t('library.drills.noSound'));
    setProblem('');
    playing.current = playAt(clip.current, rate);
  };
  // The line plays as it comes up.
  useEffect(() => {
    void play(mode === 'ladder' ? LADDER[0] : 1);
    input.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [line, mode]);

  const missedAt = analysed && line.focus ? analysed.tokens.findIndex((x) => x.isWord && x.itemKey === line.focus) : -1;
  const gapAt = missedAt >= 0 ? missedAt : analysed ? gapWord(line.text, analysed.tokens, (k) => analysed.states[k]) : undefined;
  const gapToken = gapAt !== undefined ? analysed!.tokens[gapAt] : undefined;
  const answered = Boolean(result || gapVerdict || ladder);

  const check = () => {
    if (!analysed) return;
    if (mode === 'dictation') {
      const r = compareDictation(typed, line.text, lang, analysed.tokens);
      setResult(r);
      const caught = r.words.filter((w) => w.verdict !== 'missed' && w.key).map((w) => w.key!);
      const missed = r.words.filter((w) => w.verdict === 'missed' && w.key).map((w) => w.key!);
      void library.drillResult(lang, caught, missed).catch(() => {});
    } else if (mode === 'gap' && gapToken) {
      const v = compareGap(typed, { text: line.text.slice(gapToken.start, gapToken.end), reading: gapToken.reading, lemma: gapToken.lemma }, lang);
      setGapVerdict(v);
      if (gapToken.itemKey) void library.drillResult(lang, v === 'wrong' ? [] : [gapToken.itemKey], v === 'wrong' ? [gapToken.itemKey] : []).catch(() => {});
    }
  };
  const ladderCaught = () => {
    setLadder('caught');
    if (step >= 1) void library.drillResult(lang, analysed?.tokens.filter((t) => t.isWord && t.itemKey).map((t) => t.itemKey!) ?? [], []).catch(() => {});
  };

  const gapLine = gapToken ? (
    <p className="drill-line" lang={lang}>
      {line.text.slice(0, gapToken.start)}
      <span className="drill-gap">{gapVerdict ? line.text.slice(gapToken.start, gapToken.end) : '＿'.repeat(Math.max(2, Math.min(6, gapToken.end - gapToken.start)))}</span>
      {line.text.slice(gapToken.end)}
    </p>
  ) : null;

  return (
    <div className="drill">
      <p className="muted">
        {t('library.drills.from', { title: line.title })}
        {voice && ` · ${t('practice.ear.voice', { voice })}`}
      </p>
      <div className="drill-play">
        {mode === 'ladder' ? (
          <>
            <p>{t('library.drills.speed', { speed: speedText(LADDER[step]!) })}</p>
            <Button data-variant="solid" onClick={() => void play(LADDER[step])}>
              {t('library.drills.playAgain')}
            </Button>
          </>
        ) : (
          <>
            <Button data-variant="solid" onClick={() => void play(1)}>
              {t('library.drills.playAgain')}
            </Button>
            <Button onClick={() => void play(LADDER[0])}>{t('library.drills.slower')}</Button>
          </>
        )}
      </div>
      {problem && <p role="alert">{problem}</p>}

      {mode === 'gap' && gapLine}
      {mode === 'shadow' && (
        <Shadow
          text={line.text}
          lang={lang}
          lineMs={clip.current ? clip.current.clipEndMs - clip.current.clipStartMs : line.text.length * 70}
          playLine={async () => {
            await play(1);
            await (line.kind === 'voice' ? lineSaid() : playing.current?.done);
          }}
          stopLine={stop}
          onNext={onNext}
        />
      )}
      {(mode === 'dictation' || mode === 'gap') && !answered && (
        <form
          className="drill-form"
          onSubmit={(e) => {
            e.preventDefault();
            check();
          }}
        >
          <Field>
            <FieldLabel>{mode === 'gap' ? t('library.drills.gapTyped') : t('library.drills.typed')}</FieldLabel>
            <Input ref={input} value={typed} onValueChange={(v: string) => setTyped(v)} lang={lang} autoComplete="off" spellCheck={false} />
          </Field>
          <Button type="submit" data-variant="solid" disabled={!analysed}>
            {t('library.drills.check')}
          </Button>
        </form>
      )}
      {mode === 'dictation' && result && <DictationResult line={line.text} result={result} lang={lang} />}
      {mode === 'gap' && gapVerdict && gapToken && (
        <p>{gapVerdict === 'right' ? t('library.drills.right') : gapVerdict === 'close' ? t('library.drills.close', { answer: line.text.slice(gapToken.start, gapToken.end) }) : t('library.drills.wrong', { answer: line.text.slice(gapToken.start, gapToken.end) })}</p>
      )}
      {mode === 'ladder' && !ladder && (
        <div className="drill-actions">
          <Button data-variant="solid" onClick={ladderCaught}>
            {t('library.drills.gotIt')}
          </Button>
          {step < LADDER.length - 1 ? (
            <Button
              onClick={() => {
                const next = step + 1;
                setStep(next);
                void play(LADDER[next]);
              }}
            >
              {t('library.drills.notYet')}
            </Button>
          ) : null}
          <Button data-variant="ghost" onClick={() => setLadder('shown')}>
            {t('library.drills.show')}
          </Button>
        </div>
      )}
      {mode === 'ladder' && ladder && (
        <div className="drill-result">
          <p className="drill-line" lang={lang}>
            {line.text}
          </p>
          <p>{ladder === 'caught' ? t('library.drills.ladderDone', { speed: speedText(LADDER[step]!) }) : t('library.drills.ladderShown')}</p>
        </div>
      )}
      {(answered || (mode === 'gap' && analysed && !gapToken)) && (
        <Button data-variant="solid" onClick={onNext} autoFocus>
          {t('library.drills.next')}
        </Button>
      )}
    </div>
  );
}

export function Drills({ lang, missed = false, onMissed }: { lang: string; missed?: boolean; onMissed?: (missed: boolean) => void }) {
  const t = useT();
  const [all, setAll] = useState<DrillLine[]>();
  const [missedLines, setMissedLines] = useState<DrillLine[]>();
  const [mode, setMode] = useState<Mode>(missed ? 'gap' : 'dictation');
  const [at, setAt] = useState(0);
  const [round, setRound] = useState(0);
  useEffect(() => {
    setAll(undefined);
    setMissedLines(undefined);
    void library.drillLines(lang).then(setAll, () => setAll([]));
    void library.missedLines(lang).then((l) => setMissedLines(l ?? []), () => setMissedLines([]));
  }, [lang]);
  useEffect(() => {
    setAt(0);
    setRound(0);
  }, [missed, lang]);
  const lines = missed ? missedLines : all;
  const choice = Boolean(missedLines?.length) && (
    <Field>
      <FieldLabel>{t('practice.ear.lines')}</FieldLabel>
      <SegmentedControl value={missed ? 'missed' : 'all'} onValueChange={(v) => v && onMissed?.(v === 'missed')} aria-label={t('practice.ear.lines')}>
        <SegmentedControlIndicator />
        <SegmentedControlItem value="all">{t('practice.ear.lines.all')}</SegmentedControlItem>
        <SegmentedControlItem value="missed">{t('practice.ear.lines.missed')}</SegmentedControlItem>
      </SegmentedControl>
    </Field>
  );
  if (!lines) return <p className="muted" role="status">{t('library.loading')}</p>;
  if (!lines.length)
    return (
      <section className="lib-drills" aria-label={t('library.tab.drills')}>
        <p className="muted">{missed ? t('practice.ear.noLines') : t('library.drills.none')}</p>
        {choice}
      </section>
    );
  const set = lines.slice(round * ROUND, round * ROUND + ROUND);
  const line = set[at];
  return (
    <section className="lib-drills" aria-label={t('library.tab.drills')}>
      <p className="muted">{missed ? t('practice.ear.drillIntro') : t('library.drills.intro')}</p>
      {choice}
      <Field>
        <FieldLabel>{t('library.drills.mode')}</FieldLabel>
        <SegmentedControl value={mode} onValueChange={(v) => v && setMode(v as Mode)} aria-label={t('library.drills.mode')}>
          <SegmentedControlIndicator />
          <SegmentedControlItem value="dictation">{t('library.drills.mode.dictation')}</SegmentedControlItem>
          <SegmentedControlItem value="gap">{t('library.drills.mode.gap')}</SegmentedControlItem>
          <SegmentedControlItem value="ladder">{t('library.drills.mode.ladder')}</SegmentedControlItem>
          <SegmentedControlItem value="shadow">{t('practice.shadow.mode')}</SegmentedControlItem>
        </SegmentedControl>
      </Field>
      {line ? (
        <>
          <p className="muted">{t('library.drills.progress', { at: at + 1, count: set.length })}</p>
          <Drill key={`${line.id}|${mode}`} line={line} mode={mode} lang={lang} onNext={() => setAt(at + 1)} />
        </>
      ) : (
        <div className="drill-done">
          <p>{t('library.drills.finished')}</p>
          <Button
            data-variant="solid"
            onClick={() => {
              setRound((r) => ((r + 1) * ROUND < lines.length ? r + 1 : 0));
              setAt(0);
            }}
          >
            {t('library.drills.again')}
          </Button>
        </div>
      )}
    </section>
  );
}
