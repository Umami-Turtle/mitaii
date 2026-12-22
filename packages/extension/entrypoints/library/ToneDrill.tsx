/**
 * Hearing Chinese tones and Japanese pitch (LANG-58, LISTEN-06, W61): a word is said by one of many
 * people, the learner says which tones it had, or where its pitch fell. A wrong answer can be heard
 * beside the right one, in the same voice where there is one. Recordings play from Wikimedia Commons
 * when the learner allows recordings to be looked up online; otherwise an installed voice speaks, and
 * the page says so.
 */
import { pinyinMarks } from '@mitaii/engine/view';
import { Button } from '@ui-sdk/react/button';
import { Field, FieldLabel } from '@ui-sdk/react/field';
import { SegmentedControl, SegmentedControlIndicator, SegmentedControlItem } from '@ui-sdk/react/segmented-control';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { browser } from 'wxt/browser';
import { loadWordAudio, updateWordAudio, watchWordAudio } from '../../lib/dictionaries/audio-settings.ts';
import { speak } from '../../lib/dictionaries/speak.ts';
import { useT } from '../../lib/i18n/react.tsx';
import { contrast, count, drillItems, hardest, kindsOf, moraeOf, nextItem, pitchChoices, pitchShape, statsKey, type DrillKind, type DrillStats, type ToneItem } from '../../lib/library/tone-drill.ts';
import { send } from '../../lib/protocol.ts';

type Heard = { by: 'person'; item: ToneItem } | { by: 'voice'; label: string } | { by: 'none' } | { by: 'blocked' };

const TONES = ['1', '2', '3', '4', '5'] as const;
/** The shape of each tone, in a box 24 wide and 20 high; the neutral one is a dot. */
const TONE_LINES: Record<string, string> = { 1: 'M3,5H21', 2: 'M3,13L21,4', 3: 'M3,12Q10,20 14,17T21,12', 4: 'M3,4L21,17', 5: 'M11.5,12H12.5' };

function ToneShape({ tones }: { tones: string }) {
  return (
    <svg className="tone-shape" viewBox={`0 0 ${24 * tones.length} 20`} width={24 * tones.length} height={20} aria-hidden="true">
      {[...tones].map((n, i) => (
        <path key={i} d={TONE_LINES[n]} transform={`translate(${24 * i} 0)`} />
      ))}
    </svg>
  );
}

/** High and low morae as dots on a line, as accent dictionaries draw them. */
function PitchShape({ pattern }: { pattern: string }) {
  const at = pitchShape(pattern).map((high, i) => [10 + i * 18, high ? 5 : 15] as const);
  return (
    <svg className="tone-shape" viewBox={`0 0 ${at.length * 18 + 2} 20`} width={at.length * 18 + 2} height={20} aria-hidden="true">
      <polyline points={at.map((p) => p.join()).join(' ')} />
      {at.map(([x, y]) => (
        <circle key={x} cx={x} cy={y} r={3} />
      ))}
    </svg>
  );
}

function useStats(lang: string): [DrillStats, (pattern: string, right: boolean) => void] {
  const [all, setAll] = useState<Record<string, DrillStats>>({});
  useEffect(() => {
    void browser.storage.local.get(statsKey).then((got) => setAll((got[statsKey] as Record<string, DrillStats> | undefined) ?? {}), () => {});
  }, []);
  const add = (pattern: string, right: boolean) => {
    const next = { ...all, [lang]: count(all[lang] ?? {}, pattern, right) };
    setAll(next);
    void browser.storage.local.set({ [statsKey]: next }).catch(() => {});
  };
  return [all[lang] ?? {}, add];
}

function Drill({ lang, onClose }: { lang: string; onClose: () => void }) {
  const t = useT();
  const kinds = kindsOf(lang);
  const [kind, setKind] = useState<DrillKind>(kinds[0]!);
  const items = useMemo(() => drillItems(kind), [kind]);
  const [stats, addStat] = useStats(lang);
  const [item, setItem] = useState<ToneItem>();
  const [first, setFirst] = useState('');
  const [chosen, setChosen] = useState<string>();
  const [heard, setHeard] = useState<Heard>();
  const [score, setScore] = useState({ right: 0, count: 0 });
  const [online, setOnline] = useState<boolean>();
  const [gloss, setGloss] = useState('');
  const recent = useRef<string[]>([]);
  const audio = useRef<HTMLAudioElement>(undefined);
  const turn = useRef(0);

  useEffect(() => {
    void loadWordAudio().then((s) => setOnline(s.online), () => setOnline(false));
    return watchWordAudio((s) => setOnline(s.online));
  }, []);
  useEffect(
    () => () => {
      turn.current++;
      audio.current?.pause();
      globalThis.speechSynthesis?.cancel();
    },
    [],
  );

  const play = useCallback(
    async (what: ToneItem) => {
      const mine = ++turn.current;
      audio.current?.pause();
      if (online) {
        const sound = new Audio(what.url);
        audio.current = sound;
        try {
          await sound.play();
          if (mine === turn.current) setHeard({ by: 'person', item: what });
          return;
        } catch (e) {
          if (mine !== turn.current) return;
          // The browser wants a click before a page may play sound.
          if (e instanceof DOMException && e.name === 'NotAllowedError') return setHeard({ by: 'blocked' });
        }
      }
      const said = await speak(lang, what.word, { reading: what.reading }).catch(() => undefined);
      if (mine === turn.current) setHeard(said && said.kind === 'voice' ? { by: 'voice', label: said.label } : { by: 'none' });
    },
    [lang, online],
  );

  const ask = useCallback(() => {
    const next = nextItem(items, stats, recent.current);
    if (!next) return;
    recent.current = [next.word, ...recent.current].slice(0, 8);
    setItem(next);
    setFirst('');
    setChosen(undefined);
    setGloss('');
    void play(next);
  }, [items, stats, play]);

  // The first word comes up by itself, and a new one when the kind of question changes.
  const started = useRef<DrillKind>(undefined);
  useEffect(() => {
    if (online === undefined || started.current === kind) return;
    started.current = kind;
    ask();
  }, [kind, online, ask]);

  const answer = (pattern: string) => {
    if (!item || chosen) return;
    const right = pattern === item.pattern;
    setChosen(pattern);
    setScore((s) => ({ right: s.right + (right ? 1 : 0), count: s.count + 1 }));
    addStat(item.pattern, right);
    void send({ type: 'analyze', lang, lines: [item.word] }).then(
      (r) => setGloss(r.lines[0]?.length === 1 ? (r.lines[0][0]?.gloss ?? '') : ''),
      () => {},
    );
  };
  const pick = (tone: string) => {
    if (chosen) return;
    if (kind === 'tone') answer(tone);
    else if (!first) setFirst(tone);
    else answer(first + tone);
  };

  const choices = kind === 'pitch' && item ? pitchChoices(moraeOf(item.reading).length) : [];
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || !/^[0-9]$/.test(e.key) || (e.target instanceof HTMLElement && e.target.closest('input, textarea, [contenteditable]'))) return;
      if (e.key === '0') {
        if (item) void play(item);
      } else if (kind === 'pitch') {
        const c = choices[Number(e.key) - 1];
        if (c) answer(c);
      } else if ((kind === 'pair' && first ? TONES : TONES.slice(0, 4)).includes(e.key as '1')) pick(e.key);
      else return;
      e.preventDefault();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });

  const patternName = (pattern: string, reading?: string): string => {
    if (!pattern.includes(':')) return [...pattern].join('–');
    const after = Number(pattern.split(':')[1]);
    const morae = reading ? moraeOf(reading) : [];
    return after ? t('cjk.drill.fallAfter', { mora: morae[after - 1] ?? `${after}.` }) : t('cjk.drill.fall0');
  };
  const other = chosen && item && chosen !== item.pattern ? contrast(items, chosen, item) : undefined;
  const hard = hardest(stats);
  const toneButtons = (from: readonly string[], pressed: string | undefined, onPick: (tone: string) => void, disabled: boolean) => (
    <div className="tone-choices">
      {from.map((n) => (
        <Button key={n} data-variant="outline" aria-pressed={pressed === n} disabled={disabled} focusableWhenDisabled onClick={() => onPick(n)}>
          <ToneShape tones={n} />
          {t(`cjk.drill.tone${n as '1'}`)}
        </Button>
      ))}
    </div>
  );

  return (
    <div className="drill tone-drill" data-kind={kind} data-pattern={chosen ? item?.pattern : undefined} data-state={chosen ? 'answered' : 'asking'}>
      {kinds.length > 1 && (
        <Field>
          <FieldLabel>{t('cjk.drill.kind')}</FieldLabel>
          <SegmentedControl value={kind} onValueChange={(v) => v && setKind(v as DrillKind)} aria-label={t('cjk.drill.kind')}>
            <SegmentedControlIndicator />
            <SegmentedControlItem value="tone">{t('cjk.drill.kind.tone')}</SegmentedControlItem>
            <SegmentedControlItem value="pair">{t('cjk.drill.kind.pair')}</SegmentedControlItem>
          </SegmentedControl>
        </Field>
      )}
      <div className="drill-play">
        <Button data-variant="solid" onClick={() => item && void play(item)}>
          {t('cjk.drill.play')}
        </Button>
        <Button data-variant="ghost" onClick={onClose}>
          {t('cjk.drill.close')}
        </Button>
        {score.count > 0 && <span className="muted tone-score">{t('cjk.drill.progress', score)}</span>}
      </div>
      <p className="muted tone-voice" role="status" data-by={heard?.by}>
        {heard?.by === 'person' && t('cjk.drill.byPerson', { name: heard.item.speaker, license: heard.item.license })}
        {heard?.by === 'voice' && `${t('cjk.drill.byVoice', { voice: heard.label })}. ${t('cjk.drill.voiceNote')}`}
        {heard?.by === 'none' && t('cjk.drill.noSound')}
        {heard?.by === 'blocked' && t('cjk.drill.blocked')}
      </p>
      {online === false && (
        <div className="tone-online">
          <Button data-variant="outline" onClick={() => void updateWordAudio(() => ({ online: true }))}>
            {t('cjk.drill.useRecordings')}
          </Button>
          <small className="muted">{t('cjk.drill.useRecordingsHint')}</small>
        </div>
      )}

      {kind === 'pitch' && item && (
        <>
          <p className="drill-line" lang="ja">
            {chosen ? `${item.word}${item.word === item.reading ? '' : ` ${item.reading}`}` : item.reading}
          </p>
          <div className="tone-choices" role="group" aria-label={t('cjk.drill.whichPitch')}>
            {choices.map((c) => (
              <Button key={c} data-variant="outline" aria-pressed={chosen === c} data-right={(chosen && c === item.pattern) || undefined} disabled={Boolean(chosen)} focusableWhenDisabled onClick={() => answer(c)}>
                <PitchShape pattern={c} />
                {patternName(c, item.reading)}
              </Button>
            ))}
          </div>
        </>
      )}
      {kind === 'tone' && (
        <div role="group" aria-label={t('cjk.drill.which')}>
          {toneButtons(TONES.slice(0, 4), chosen, answer, Boolean(chosen))}
        </div>
      )}
      {kind === 'pair' && (
        <>
          <div role="group" aria-label={t('cjk.drill.first')}>
            <p className="muted">{t('cjk.drill.first')}</p>
            {toneButtons(TONES.slice(0, 4), first, setFirst, Boolean(chosen))}
          </div>
          <div role="group" aria-label={t('cjk.drill.second')}>
            <p className="muted">{t('cjk.drill.second')}</p>
            {toneButtons(TONES, chosen?.[1], (n) => first && answer(first + n), Boolean(chosen) || !first)}
          </div>
        </>
      )}
      <p className="muted">{t(kind === 'pitch' ? 'cjk.drill.keysJa' : 'cjk.drill.keys')}</p>

      {chosen && item && (
        <div className="drill-result" data-verdict={chosen === item.pattern ? 'right' : 'wrong'}>
          <p role="status">{chosen === item.pattern ? t('cjk.drill.right') : t('cjk.drill.wrong', { answer: patternName(item.pattern, item.reading), chosen: patternName(chosen, item.reading) })}</p>
          <p className="tone-answer">
            <span className="drill-line" lang={lang}>
              {item.word}
            </span>{' '}
            {lang === 'zh' ? <span>{pinyinMarks(item.reading)}</span> : <span lang="ja">{item.reading}</span>}{' '}
            {kind === 'pitch' ? <PitchShape pattern={item.pattern} /> : <ToneShape tones={item.pattern} />}
            {gloss && <span className="muted"> {gloss}</span>}
          </p>
          <div className="drill-actions">
            <Button data-variant="solid" onClick={ask} autoFocus>
              {t('cjk.drill.next')}
            </Button>
            {other && (
              <>
                <Button data-variant="outline" onClick={() => void play(item)}>
                  {t('cjk.drill.hearThis', { pattern: patternName(item.pattern, item.reading), word: item.word })}
                </Button>
                <Button data-variant="outline" onClick={() => void play(other)}>
                  {t('cjk.drill.hearOther', { pattern: patternName(other.pattern, other.reading), word: other.word })}
                </Button>
              </>
            )}
            {heard?.by === 'person' && (
              <a href={heard.item.page} target="_blank" rel="noreferrer">
                Wikimedia Commons
              </a>
            )}
          </div>
        </div>
      )}
      {hard.length > 0 && kind !== 'pitch' && <p className="muted tone-hard">{t('cjk.drill.hardest', { patterns: hard.map((p) => patternName(p)).join(', ') })}</p>}
    </div>
  );
}

/** The drills' entry on the listening page: Chinese tones, Japanese pitch, nothing for other languages. */
export function ToneDrill({ lang }: { lang: string }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  if (!kindsOf(lang).length) return null;
  const which = lang === 'zh' ? 'zh' : 'ja';
  return (
    <section className="lib-drills tone-section" aria-labelledby="tone-drill-title">
      <h2 id="tone-drill-title">{t(`cjk.drill.title.${which}`)}</h2>
      <p className="muted">{t(`cjk.drill.intro.${which}`)}</p>
      {open ? (
        <Drill key={lang} lang={lang} onClose={() => setOpen(false)} />
      ) : (
        <Button data-variant="solid" onClick={() => setOpen(true)}>
          {t('cjk.drill.open')}
        </Button>
      )}
    </section>
  );
}
