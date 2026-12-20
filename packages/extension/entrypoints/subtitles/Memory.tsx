/**
 * W34: the subtitle manager's parts for subtitles that just work.
 *
 * - `trackDetails` / `ChoiceNote` (ACQ-13, SUB-76, ACQ-29): a track's kind, the other routes it was
 *   found by, and why each line shows what it shows.
 * - `Cleanup` (SUB-72): what each line leaves out.
 * - `Remembered` (ACQ-21, SUB-68): what is remembered for this title, the advance fetch of the next
 *   episode, and forgetting it.
 * - `SiteLookSwitch` (SUB-68): keep the look for this site only.
 */
import { Button } from '@ui-sdk/react/button';
import { Field, FieldDescription, FieldLabel } from '@ui-sdk/react/field';
import { Switch, SwitchThumb } from '@ui-sdk/react/switch';
import { useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import { languageName } from '../../lib/i18n/format.ts';
import { useT } from '../../lib/i18n/react.tsx';
import { callModule } from '../../lib/modules/types.ts';
import type { Appearance } from '../../lib/overlay-appearance.ts';
import type { SessionState, SourceInfo, SubtitleRole } from '../../lib/protocol.ts';
import { CLEANUP_KEY, DEFAULT_CLEANUP, loadCleanup, normalizeCleanup, saveCleanup, type CleanupSettings } from '../../lib/sources/cleanup-settings.ts';
import type { RankReason } from '../../lib/sources/rank.ts';
import { kindOf, type ChoiceReason } from '../../lib/sources/track-choice.ts';
import { lookHost, loadSiteLook, setSiteLook, SITE_LOOK_KEY, type SiteLooks } from '../../lib/subtitle-memory/site-look.ts';
import { DEFAULT_MEMORY, loadMemorySettings, MEMORY_KEY, normalizeMemory, saveMemorySettings, type MemorySettings } from '../../lib/subtitle-memory/settings.ts';
import type { PrefetchOutcome, RememberedFile, RememberedTitle } from '../../lib/subtitle-memory/store.ts';

type T = ReturnType<typeof useT>;

/** A setting kept in `storage.local`, followed live. */
function useStored<V>(key: string, load: () => Promise<V>, normalize: (raw: unknown) => V, initial: V): [V, (v: V) => void] {
  const [value, setValue] = useState<V>(initial);
  useEffect(() => {
    void load().then(setValue);
    const onChange = (changes: Record<string, { newValue?: unknown }>, area: string) => {
      if (area === 'local' && key in changes) setValue(normalize(changes[key]!.newValue));
    };
    browser.storage.onChanged.addListener(onChange);
    return () => browser.storage.onChanged.removeListener(onChange);
  }, []);
  return [value, setValue];
}

/** The kind and routes of a track, for its line in the list. */
export function trackDetails(t: T, s: SourceInfo): string[] {
  const kind = kindOf(s);
  return [
    kind !== 'subtitles' && t(`subs.kind.${kind}`),
    s.bilingual && t('subs.bilingual'),
    s.remembered === 'chosen' && t('subs.remembered.chosen'),
    s.remembered === 'prefetched' && t('subs.remembered.prefetched'),
    s.copies?.length && t('subs.copies', { routes: s.copies.map((o) => t(`subtitles.origin.${o}`)).join(t('common.separator')) }),
  ].filter((x): x is string => Boolean(x));
}

/** "Chosen because …" for one line. */
export function choiceText(t: T, reason: ChoiceReason | undefined, chosen: boolean): string {
  if (!chosen) return '';
  if (!reason) return t('subs.choice.yours');
  const language = reason.why === 'remembered' || reason.why === 'split' ? '' : reason.lang ? languageName(reason.lang) : t('subtitles.unknownLanguage');
  switch (reason.why) {
    case 'remembered':
      return t('subs.choice.remembered');
    case 'split':
      return t('subs.choice.split');
    case 'only':
      return t('subs.choice.only', { language, kind: t(`subs.kindPlain.${reason.kind}`) });
    case 'fallback':
      return t('subs.choice.fallback', { language, kind: t(`subs.kindPlain.${reason.kind}`) });
    case 'best':
      return t('subs.choice.best', { language, kind: t(`subs.kindPlain.${reason.kind}`), total: reason.others + 1 });
  }
}

export function ChoiceNote({ role, state }: { role: SubtitleRole; state: SessionState }) {
  const t = useT();
  const selected = role === 'subtitles' ? state.subtitles : state.translation;
  const text = choiceText(t, state.choice?.[role], Boolean(selected));
  return text ? <p className="muted choice-note">{text}</p> : null;
}

/** Why a search result is where it is (ACQ-20). */
export function rankText(t: T, reasons: RankReason[] | undefined): string {
  return (reasons ?? [])
    .map((r) => {
      switch (r.key) {
        case 'group':
          return t('subs.rank.group', { group: r.group });
        case 'source':
          return t(r.good ? 'subs.rank.sourceSame' : 'subs.rank.sourceOther', { source: t(`subs.release.${r.source}`) });
        case 'cut':
          return t(r.good ? 'subs.rank.cutSame' : 'subs.rank.cutOther', { cut: t(`subs.cut.${r.cut}`) });
        case 'duration':
          return r.good ? t('subs.rank.durationFits') : t('subs.rank.durationOff', { count: r.minutes });
        case 'fps':
          return t(r.good ? 'subs.rank.fpsSame' : 'subs.rank.fpsOther', { fps: r.fps });
        case 'hearingImpaired':
          return '';
        case 'machine':
          return t('subs.rank.machine');
        case 'trusted':
          return t('subs.rank.trusted');
        case 'popular':
          return '';
        case 'usedBefore':
          return t('subs.rank.usedBefore');
        case 'title':
          return t(r.good ? 'subs.rank.titleSame' : 'subs.rank.titleOther');
      }
    })
    .filter(Boolean)
    .join(t('common.separator'));
}

export function Cleanup() {
  const t = useT();
  const [cleanup, setCleanup] = useStored<CleanupSettings>(CLEANUP_KEY, loadCleanup, normalizeCleanup, DEFAULT_CLEANUP);
  const set = (role: SubtitleRole, option: keyof CleanupSettings['subtitles'], on: boolean) => {
    const next = { ...cleanup, [role]: { ...cleanup[role], [option]: on } };
    setCleanup(next);
    void saveCleanup(next);
  };
  const options = ['hearingImpaired', 'speakers', 'music', 'joinBroken', 'splitLong', 'cjkSpaces'] as const; // W53 (SUB-73): the last three tidy lines
  return (
    <>
      {(['subtitles', 'translation'] as const).map((role) => (
        <div key={role} className="setting-list" role="group" aria-label={t(role === 'subtitles' ? 'subs.cleanup.subtitles' : 'subs.cleanup.translation')}>
          <p className="cleanup-role">{t(role === 'subtitles' ? 'subs.cleanup.subtitles' : 'subs.cleanup.translation')}</p>
          {options.map((option) => (
            <Field key={option} className="setting-row">
              <FieldLabel>{t(`subs.cleanup.${option}`)}</FieldLabel>
              <Switch checked={cleanup[role][option]} onCheckedChange={(on) => set(role, option, on)}>
                <SwitchThumb />
              </Switch>
            </Field>
          ))}
        </div>
      ))}
      <FieldDescription className="muted">{t('subs.cleanup.note')}</FieldDescription>
    </>
  );
}

type Listed = { titles: RememberedTitle[]; files: (Omit<RememberedFile, 'cues'> & { lines?: number })[] };

function prefetchText(t: T, p: PrefetchOutcome | undefined): string {
  if (!p) return '';
  const episode = p.episode;
  switch (p.outcome) {
    case 'saved':
    case 'had':
      return t('subs.memory.next.saved', { episode, name: p.name ?? '' });
    case 'none':
      return t('subs.memory.next.none', { episode });
    case 'limit':
      return t('subs.memory.next.limit', { episode });
    case 'notAllowed':
      return t('subs.memory.next.notAllowed', { episode });
    case 'failed':
      return t('subs.memory.next.failed', { episode, detail: p.detail ?? '' });
    case 'off':
      return '';
  }
}

export function Remembered({ state }: { state: SessionState }) {
  const t = useT();
  const [settings, setSettings] = useStored<MemorySettings>(MEMORY_KEY, loadMemorySettings, normalizeMemory, DEFAULT_MEMORY);
  const [listed, setListed] = useState<Listed>();
  const [note, setNote] = useState('');
  const ids = state.memory;
  const refresh = () => void callModule<Listed>({ type: 'subs:list' }).then(setListed, () => undefined);
  // What is remembered changes as files are chosen and fetched in the background.
  useEffect(refresh, [state.subtitles, state.translation, ids?.episodeId]);
  useEffect(() => {
    const timer = setInterval(refresh, 4000);
    return () => clearInterval(timer);
  }, []);
  const save = (patch: Partial<MemorySettings>) => {
    const next = { ...settings, ...patch };
    setSettings(next);
    void saveMemorySettings(next);
  };
  const title = listed?.titles.find((x) => x.titleId === ids?.titleId);
  const files = listed?.files.filter((f) => f.titleId === ids?.titleId) ?? [];
  const here = files.filter((f) => f.episodeId === ids?.episodeId);
  const later = files.filter((f) => f.episodeId !== ids?.episodeId && f.prefetched);
  const roleName = (role: SubtitleRole) => t(role === 'subtitles' ? 'subs.memory.roleSubtitles' : 'subs.memory.roleTranslation');
  const sources = Object.entries(title?.sources ?? {}) as [SubtitleRole, NonNullable<RememberedTitle['sources'][SubtitleRole]>][];
  return (
    <>
      {here.length || sources.length || later.length ? (
        <ul className="memory-list" aria-label={t('subs.memory.listLabel')}>
          {here.map((f) => (
            <li key={f.id}>{t('subs.memory.fileHere', { role: roleName(f.role), name: f.label })}</li>
          ))}
          {sources.map(([role, s]) => (
            <li key={role} className="muted">
              {t('subs.memory.source', { role: roleName(role), source: s.provider, language: languageName(s.lang) })}
              {title?.prefetch?.[role] ? ` ${prefetchText(t, title.prefetch[role])}` : ''}
            </li>
          ))}
          {later.map((f) => (
            <li key={f.id} className="muted">
              {t('subs.memory.ready', { episode: f.episode ?? '?', name: f.label })}
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">{t('subs.memory.nothing')}</p>
      )}
      {(here.length > 0 || files.length > 0 || title) && ids && (
        <div className="row-buttons">
          <Button
            data-variant="ghost"
            onClick={() =>
              void callModule<number>({ type: 'subs:forget', titleId: ids.titleId }).then(() => {
                setNote(t('subs.memory.forgotten'));
                refresh();
              })
            }
          >
            {t('subs.memory.forget')}
          </Button>
        </div>
      )}
      {note && (
        <p className="muted" role="status">
          {note}
        </p>
      )}
      <div className="setting-list">
        <Field className="setting-row">
          <div className="setting-text">
            <FieldLabel>{t('subs.memory.remember')}</FieldLabel>
            <FieldDescription>{t('subs.memory.rememberHint')}</FieldDescription>
          </div>
          <Switch checked={settings.remember} onCheckedChange={(remember) => save({ remember })}>
            <SwitchThumb />
          </Switch>
        </Field>
        <Field className="setting-row">
          <div className="setting-text">
            <FieldLabel>{t('subs.memory.prefetch')}</FieldLabel>
            <FieldDescription>{t('subs.memory.prefetchHint')}</FieldDescription>
          </div>
          <Switch checked={settings.prefetch} disabled={!settings.remember} onCheckedChange={(prefetch) => save({ prefetch })}>
            <SwitchThumb />
          </Switch>
        </Field>
      </div>
    </>
  );
}

/** SUB-68: keep the look for this site only. The sliders then change this site's look. */
export function useSiteLook(host: string | undefined): { look: Partial<Appearance> | undefined; setOnlyHere: (on: boolean, from: Appearance) => void; change: (patch: Partial<Appearance>) => void } {
  const [look, setLook] = useState<Partial<Appearance>>();
  useEffect(() => {
    if (!host) return;
    void loadSiteLook(host).then(setLook);
    const onChange = (changes: Record<string, { newValue?: unknown }>, area: string) => {
      if (area === 'local' && SITE_LOOK_KEY in changes) setLook((changes[SITE_LOOK_KEY]!.newValue as SiteLooks | undefined)?.[lookHost(host)]);
    };
    browser.storage.onChanged.addListener(onChange);
    return () => browser.storage.onChanged.removeListener(onChange);
  }, [host]);
  return {
    look,
    setOnlyHere: (on, from) => {
      if (!host) return;
      const next = on ? { scale: from.scale, bottom: from.bottom, background: from.background } : undefined;
      setLook(next);
      void setSiteLook(host, next);
    },
    change: (patch) => {
      if (!host || !look) return;
      const next = { ...look, ...patch };
      setLook(next);
      void setSiteLook(host, next);
    },
  };
}

export function SiteLookSwitch({ host, on, onChange }: { host: string; on: boolean; onChange: (on: boolean) => void }) {
  const t = useT();
  return (
    <Field className="setting-row">
      <div className="setting-text">
        <FieldLabel>{t('subs.look.onlyHere', { site: lookHost(host) })}</FieldLabel>
        <FieldDescription>{t('subs.look.onlyHereHint')}</FieldDescription>
      </div>
      <Switch checked={on} onCheckedChange={onChange}>
        <SwitchThumb />
      </Switch>
    </Field>
  );
}
