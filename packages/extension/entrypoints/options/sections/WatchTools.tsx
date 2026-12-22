/**
 * W44: the watching tools' settings, shown in Settings → General among the watching options: listen-first
 * (SUB-08) and click-only words (UX-05). The easy-to-read font is a choice in the font list there.
 */
import { Field, FieldDescription, FieldLabel } from '@ui-sdk/react/field';
import { Switch, SwitchThumb } from '@ui-sdk/react/switch';
import { t } from '../../../lib/i18n/index.ts';
import { KBD, Rich, useT } from '../../../lib/i18n/react.tsx';
import { displayKey, SHORTCUT_INFO, type ShortcutAction } from '../../../lib/shortcuts.ts';
import type { WatchSettings } from '../../../lib/watching.ts';
import { ListenFirstKinds } from './ListenFirstKinds.tsx'; // W63 (SUB-79)

type Change = (change: (w: WatchSettings) => WatchSettings) => void;

const keyOf = (w: WatchSettings, action: ShortcutAction) => {
  const key = w.shortcuts.keys[action] ?? SHORTCUT_INFO[action].key;
  return key ? displayKey(key) : t('watching.shortcut.off');
};

function Row({ label, hint, checked, onChange }: { label: string; hint: React.ReactNode; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <Field className="setting-row">
      <div>
        <FieldLabel>{label}</FieldLabel>
        <FieldDescription>{hint}</FieldDescription>
      </div>
      <Switch checked={checked} onCheckedChange={onChange}>
        <SwitchThumb />
      </Switch>
    </Field>
  );
}

/** SUB-08: each line appears once it has been said. */
export function ListenFirstSetting({ w, change }: { w: WatchSettings; change: Change }) {
  useT();
  return (
    <>
      <Row
        label={t('watchToolsPages.listenFirst')}
        hint={<Rich text={t('watchToolsPages.listenFirstHint', { key: keyOf(w, 'revealLine'), missKey: keyOf(w, 'missedLine') })} tags={KBD} />}
        checked={w.listenFirst}
        onChange={(listenFirst) => change((cur) => ({ ...cur, listenFirst }))}
      />
      {w.listenFirst && <ListenFirstKinds />}
    </>
  );
}

/** UX-05: hovering does nothing, a click opens a word. */
export function ClickOnlySetting({ w, change }: { w: WatchSettings; change: Change }) {
  useT();
  return <Row label={t('watchToolsPages.clickOnly')} hint={t('watchToolsPages.clickOnlyHint')} checked={w.clickOnly} onChange={(clickOnly) => change((cur) => ({ ...cur, clickOnly }))} />;
}

/** W64 (DICT-13): in Study mode, words not known yet ask for their meaning first. */
export function GuessFirstSetting({ w, change }: { w: WatchSettings; change: Change }) {
  useT();
  return <Row label={t('practice.settings.guessWatching')} hint={<Rich text={t('practice.settings.guessWatchingHint', { key: keyOf(w, 'pinWord') })} tags={KBD} />} checked={w.guessFirst} onChange={(guessFirst) => change((cur) => ({ ...cur, guessFirst }))} />;
}

/** UX-05: what the easy-to-read font is, under the font list while it is chosen. */
export function EasyReadNote({ w }: { w: WatchSettings }) {
  useT();
  return w.line.font === 'easyRead' ? <p className="section-note">{t('watchToolsPages.fontHint')}</p> : null;
}
