/**
 * SRS-20 (W73): today's reviews by ear, without touching the page. Each card's line is played, there is time to
 * think, then it is played again with its meaning, shown and (with a voice for it) read aloud; then time to answer.
 * Answers come from the page's buttons, keys, or the next and previous keys of a headset or keyboard. A card
 * without an answer is passed over and stays due. The pace is in lib/review/hands-free.ts. Spoken answers are
 * not built: they need speech recognition.
 */
import type { Rating } from '@mitaii/engine';
import { Button } from '@ui-sdk/react/button';
import { Field, FieldLabel } from '@ui-sdk/react/field';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@ui-sdk/react/select';
import { Switch, SwitchThumb } from '@ui-sdk/react/switch';
import { useEffect, useRef, useState } from 'react';
import type { AudioClip } from '../../lib/capture/clip.ts';
import { audioFor } from '../../lib/capture/store.ts';
import type { CardView, Scene } from '../../lib/cards.ts';
import { loadGlossSettings, ownLanguage } from '../../lib/gloss-language.ts';
import { useT } from '../../lib/i18n/react.tsx';
import type { Playing } from '../../lib/library/drill-audio.ts';
import { send } from '../../lib/protocol.ts';
import { meaningVoice, playLine, sayMeaning, wait } from '../../lib/review/hands-free-audio.ts';
import { advance, DEFAULT_WAIT, KEYS, nextCard, spokenMeaning, START, WAITS, type HandsFreeState } from '../../lib/review/hands-free.ts';
import { canHear, type KindOptions } from '../../lib/review/kinds.ts';
import { takeMediaKeys, type HeadsetKeys } from '../../lib/review/media-keys.ts';
import { callReviews } from '../../lib/review/messages.ts';
import { primeAudio } from '../../lib/tts/play.ts';
import { Headword, Sentence } from './CardAnswer.tsx';

interface Heard {
  view: CardView;
  scene: Scene;
  clip?: AudioClip;
}

/** The card with a scene that can be heard: its recording, else one the downloaded voice reads. */
async function heard(id: string, kinds: Pick<KindOptions, 'voice'>): Promise<Heard | undefined> {
  const view = await send({ type: 'cardView', id }).catch(() => undefined);
  if (!view || view.card.kind === 'writing') return undefined;
  const clips = await audioFor(view.card).catch(() => ({}) as Record<string, AudioClip>);
  const scene = view.card.scenes.find((s) => clips[s.id]) ?? view.card.scenes.find((s) => !s.hasAudio && canHear(s, kinds));
  return scene && { view, scene, ...(clips[scene.id] && { clip: clips[scene.id] }) };
}

export function HandsFree({ lang, ids, kinds, onClose }: { lang: string; ids: string[]; kinds: Pick<KindOptions, 'voice'>; onClose: () => void }) {
  const t = useT();
  const [cards, setCards] = useState<Heard[]>();
  const [state, setState] = useState<HandsFreeState>(START);
  const [seconds, setSeconds] = useState<number>(DEFAULT_WAIT);
  const [voice, setVoice] = useState<SpeechSynthesisVoice | null>();
  const [aloud, setAloud] = useState(true);
  const [problem, setProblem] = useState('');
  const [said, setSaid] = useState('');
  const [answered, setAnswered] = useState<{ logId: number; at: number }[]>([]);
  const busy = useRef(false);
  const shownAt = useRef(Date.now());

  useEffect(() => {
    let live = true;
    // The cards as they were when it began: answers must not change the list under way.
    void Promise.all(ids.map((id) => heard(id, kinds))).then((list) => live && setCards(list.filter((c) => c !== undefined)));
    void loadGlossSettings()
      .then((s) => meaningVoice(ownLanguage(s, lang)))
      .then((v) => live && setVoice(v ?? null), () => live && setVoice(null));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const card = cards?.[state.at];
  const running = Boolean(card);
  const over = Boolean(cards) && !card;

  // One step at a time: its sound or its wait, then the next one.
  useEffect(() => {
    if (!card || state.paused || voice === undefined) return;
    let live = true;
    let playing: Playing | undefined;
    const run = async (next: Playing) => {
      if (!live) return next.stop();
      playing = next;
      await next.done;
    };
    void (async () => {
      if (state.step === 'listen') shownAt.current = Date.now();
      if (state.step === 'listen' || state.step === 'answer') await run(playLine(lang, card.clip, card.scene.sentence));
      const meaning = spokenMeaning(card.view.card.gloss ?? card.scene.translation ?? '');
      if (live && state.step === 'answer' && aloud && voice && meaning) await run(sayMeaning(meaning, voice));
      if (live && (state.step === 'think' || state.step === 'decide')) await run(wait(seconds * 1000));
      if (live) setState(advance);
    })();
    return () => {
      live = false;
      playing?.stop();
    };
    // The waits and the voice chosen count from the next step on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [card, state.step, state.paused, voice === undefined]);

  const guarded = async (action: () => Promise<void>) => {
    if (busy.current) return;
    busy.current = true;
    setSaid('');
    try {
      await action();
      setProblem('');
    } catch (e) {
      setProblem(t('handsFree.failed', { error: e instanceof Error ? e.message : String(e) }));
    } finally {
      busy.current = false;
    }
  };
  const answer = (rating: Rating) =>
    guarded(async () => {
      if (!card) return;
      const { logId } = await callReviews({ type: 'reviews:answer', id: card.view.card.id, rating, ms: Date.now() - shownAt.current });
      setAnswered((a) => [...a, { logId, at: state.at }]);
      setState(nextCard);
    });
  const undo = () =>
    guarded(async () => {
      const last = answered.at(-1);
      if (!last) return;
      await send({ type: 'undoAnswer', logId: last.logId });
      setAnswered((a) => a.slice(0, -1));
      setState({ ...START, at: last.at });
      setSaid(t('handsFree.undone'));
    });
  const toggle = () => {
    primeAudio();
    setState((s) => ({ ...s, paused: !s.paused }));
  };

  const act = useRef({ pause: toggle, knew: () => void answer('good'), forgot: () => void answer('again'), undo: () => void undo(), stop: onClose });
  act.current = { pause: toggle, knew: () => void answer('good'), forgot: () => void answer('again'), undo: () => void undo(), stop: onClose };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      const on = e.target instanceof Element ? e.target : null;
      // Space and Enter press the control that has focus; an open list has its own keys.
      if (on?.closest('[role="listbox"], [role="combobox"]') || (e.key === ' ' && on?.closest('button, [role="switch"], a'))) return;
      const action = KEYS[e.key];
      if (!action) return;
      e.preventDefault();
      act.current[action]();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  // The menu this was opened from is gone, and would leave focus on the first button it finds, Stop: Space
  // would stop instead of pause. The heading has it instead, once more after the menu has let go.
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const take = () => title.current?.focus({ preventScroll: true });
    take();
    const later = setTimeout(take, 150);
    return () => clearTimeout(later);
  }, []);
  const keys = useRef<HeadsetKeys>(undefined);
  useEffect(() => {
    if (!running) return;
    keys.current = takeMediaKeys({ toggle: () => act.current.pause(), next: () => act.current.knew(), previous: () => act.current.forgot() });
    return () => keys.current?.release();
  }, [running]);
  useEffect(() => {
    // The word itself would give the answer away on a lock screen.
    if (card && cards) keys.current?.show(t('handsFree.position', { n: state.at + 1, count: cards.length }), !state.paused);
  }, [card, cards, state.at, state.paused, t]);

  const revealed = state.step === 'answer' || state.step === 'decide';
  const status = state.paused ? t('handsFree.paused') : state.step === 'listen' ? t('handsFree.listening') : state.step === 'think' ? t('handsFree.thinking') : t('handsFree.answer');
  return (
    <section className="hands-free" aria-labelledby="hands-free-title" data-step={over ? 'over' : state.step} data-at={state.at} data-paused={state.paused || undefined}>
      <h2 id="hands-free-title" ref={title} tabIndex={-1}>{t('handsFree.title')}</h2>
      {!cards && <p className="muted">{t('common.loading')}</p>}
      {cards && !cards.length && <p>{t('handsFree.none')}</p>}
      {card && cards && (
        <>
          {state.at === 0 && <p className="muted">{t('handsFree.intro')}</p>}
          <p className="muted">{t('handsFree.position', { n: state.at + 1, count: cards.length })}</p>
          <p className="hands-free-status" role="status">
            {status}
          </p>
          <div className="hands-free-card">
            {revealed && (
              <>
                <Sentence scene={card.scene} lang={lang} />
                {card.view.card.kind === 'word' && <Headword card={card.view.card} withReading />}
                <p className="gloss">{card.view.card.gloss ?? card.scene.translation ?? t('review.noGloss')}</p>
              </>
            )}
          </div>
          <div className="actions">
            <Button aria-keyshortcuts="ArrowLeft" onClick={() => void answer('again')}>
              <span>{t('handsFree.forgot')}</span> <kbd aria-hidden="true">←</kbd>
            </Button>
            <Button data-variant="solid" aria-keyshortcuts="Space" onClick={toggle}>
              <span>{state.paused ? t('handsFree.resume') : t('handsFree.pause')}</span> <kbd aria-hidden="true">{t('review.spaceKey')}</kbd>
            </Button>
            <Button aria-keyshortcuts="ArrowRight" onClick={() => void answer('good')}>
              <span>{t('handsFree.knew')}</span> <kbd aria-hidden="true">→</kbd>
            </Button>
          </div>
          <div className="hands-free-options">
            <Field>
              <FieldLabel>{t('handsFree.wait')}</FieldLabel>
              <Select value={String(seconds)} onValueChange={(v) => v && setSeconds(Number(v))}>
                <SelectTrigger aria-label={t('handsFree.wait')}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {WAITS.map((n) => (
                    <SelectItem key={n} value={String(n)}>
                      {t('handsFree.seconds', { n })}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            {voice ? (
              <Field className="hands-free-voice">
                <Switch checked={aloud} onCheckedChange={setAloud}>
                  <SwitchThumb />
                </Switch>
                <FieldLabel>{t('handsFree.voice')}</FieldLabel>
              </Field>
            ) : (
              voice === null && <p className="muted">{t('handsFree.noVoice')}</p>
            )}
          </div>
        </>
      )}
      {over && cards!.length > 0 && (
        <p role="status">
          {t('handsFree.done', { count: answered.length })} {cards!.length > answered.length && t('handsFree.left', { count: cards!.length - answered.length })}
        </p>
      )}
      <p role="status" className="muted">
        {said}
      </p>
      {problem && <p role="alert">{problem}</p>}
      <div className="actions">
        {answered.length > 0 && (
          <Button data-variant="ghost" aria-keyshortcuts="Z" onClick={() => void undo()}>
            <span>{t('review.undo')}</span> <kbd aria-hidden="true">Z</kbd>
          </Button>
        )}
        <Button data-variant={over ? 'solid' : 'ghost'} aria-keyshortcuts="Escape" onClick={onClose}>
          {running ? t('handsFree.stop') : t('handsFree.close')}
        </Button>
      </div>
    </section>
  );
}
