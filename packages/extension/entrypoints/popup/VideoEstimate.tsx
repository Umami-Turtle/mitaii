/**
 * DISC-01 in the toolbar popup: how much of the current video's subtitles the learner knows, with
 * what that means for watching, and the change since the video started. Also the way back to the
 * vocabulary check (ONB-01): the first time as an invitation, later as a plain button.
 *
 * The lines come from the content script's session (`track:lines`, see `lib/session.ts`); the
 * count from the background (`onboarding:videoComprehension`), which analyses a track once and
 * then only reads knowledge records, so opening the popup again is cheap.
 */
import { Button } from '@ui-sdk/react/button';
import type { Comprehension } from '@mitaii/engine/view';
import { useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import { comprehensionOfVideo } from '../../lib/onboarding/messages.ts';
import { openOnboarding } from '../../lib/onboarding/open.ts';
import { loadOnboarding } from '../../lib/onboarding/settings.ts';
import { formatPercent } from '../../lib/i18n/format.ts';
import { t } from '../../lib/i18n/index.ts';
import { useT } from '../../lib/i18n/react.tsx';
import { comprehensionAdvice, percentOf } from '../../lib/onboarding/strings.ts';
import { sessionsKey, type FrameSession } from '../../lib/session-registry.ts';
import type { TrackLines } from '../../lib/session.ts';
import { labelFor } from '../../lib/library/difficulty.ts'; // W55 (DISC-02)

export type Estimate =
  | { state: 'none' }
  | { state: 'loading' }
  | { state: 'otherLanguage' }
  | { state: 'failed' }
  | { state: 'ready'; now: Comprehension; before: Comprehension };

const primary = (tag: string | undefined) => tag?.toLowerCase().split(/[-_]/)[0];

/** The shown subtitle track of the first frame with a session that has one; undefined when none. */
export async function trackOfTab(tabId: number): Promise<TrackLines | undefined> {
  const key = sessionsKey(tabId);
  const frames = ((await browser.storage.session.get(key))[key] as FrameSession[] | undefined) ?? [];
  for (const frame of frames.filter((f) => f.state.subtitles)) {
    try {
      const reply = (await browser.tabs.sendMessage(tabId, { type: 'track:lines' }, { frameId: frame.frameId })) as { ok: boolean; value: TrackLines | null } | undefined;
      if (reply?.ok && reply.value?.lines.length) return reply.value;
    } catch {
      // The frame went away or has no session any more.
    }
  }
  return undefined;
}

export async function estimateForTab(tabId: number, lang: string): Promise<Estimate> {
  const track = await trackOfTab(tabId);
  if (!track) return { state: 'none' };
  if (track.lang && primary(track.lang) !== primary(lang)) return { state: 'otherLanguage' };
  try {
    const { now, before } = await comprehensionOfVideo(lang, track.lines, track.startedAt);
    return { state: 'ready', now, before };
  } catch {
    return { state: 'failed' };
  }
}

const percent = (p: number) => formatPercent(p / 100);

export function VideoEstimateView({ estimate }: { estimate: Estimate }) {
  useT();
  if (estimate.state === 'none') return null;
  let body;
  if (estimate.state === 'loading') body = <span className="muted">{t('popup.estimate.checking')}</span>;
  else if (estimate.state === 'otherLanguage') body = <span className="muted">{t('popup.estimate.otherLanguage')}</span>;
  else if (estimate.state === 'failed') body = <span className="muted">{t('popup.estimate.failed')}</span>;
  else if (!estimate.now.total) body = <span className="muted">{t('popup.estimate.noWords')}</span>;
  else {
    const now = percentOf(estimate.now.ratio);
    const before = estimate.before.total ? percentOf(estimate.before.ratio) : now;
    body = (
      <>
        <strong>{t('popup.estimate.known', { percent: percent(now) })}</strong>
        {before !== now && <span className="estimate-change">{t('popup.estimate.change', { from: percent(before), to: percent(now) })}</span>}
        {/* W55 (DISC-02): the advice names the same label as the library's chip, with the same thresholds. */}
        <span className="muted" data-difficulty={labelFor(estimate.now, 1)}>{comprehensionAdvice(estimate.now.ratio)}</span>
      </>
    );
  }
  return (
    <section className="estimate" aria-label={t('popup.estimate.title')} aria-live="polite">
      {body}
    </section>
  );
}

/** The estimate for the video in this tab, computed once when the popup opens. */
export function VideoEstimate({ tabId, lang, hasVideo }: { tabId: number; lang: string; hasVideo: boolean }) {
  const [estimate, setEstimate] = useState<Estimate>({ state: hasVideo ? 'loading' : 'none' });
  useEffect(() => {
    if (!hasVideo) return setEstimate({ state: 'none' });
    let live = true;
    setEstimate({ state: 'loading' });
    void estimateForTab(tabId, lang).then((e) => live && setEstimate(e), () => live && setEstimate({ state: 'none' }));
    return () => {
      live = false;
    };
  }, [tabId, lang, hasVideo]);
  return <VideoEstimateView estimate={estimate} />;
}

/** The vocabulary check: invited until taken for this language, then offered again quietly. */
export function VocabularyCheck({ lang }: { lang: string }) {
  useT();
  const [taken, setTaken] = useState<boolean>();
  useEffect(() => {
    let live = true;
    loadOnboarding().then((s) => live && setTaken(Boolean(s.results[lang])), () => live && setTaken(false));
    return () => {
      live = false;
    };
  }, [lang]);
  if (taken === undefined) return null;
  const open = () => void openOnboarding('check').then(() => window.close(), () => {});
  if (taken)
    return (
      <Button data-variant="ghost" onClick={open}>
        {t('popup.vocabCheckAgain')}
      </Button>
    );
  return (
    <section className="vocab-check" aria-label={t('popup.vocabCheck')}>
      <span className="muted">{t('popup.vocabCheckHint')}</span>
      <Button onClick={open}>{t('popup.vocabCheck')}</Button>
    </section>
  );
}
