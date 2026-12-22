/**
 * Watching: how subtitles look and behave over a video. Watch and study mode are bundles of
 * defaults; changing one of their settings here keeps it as the learner's own choice.
 */
import { Button } from '@ui-sdk/react/button';
import { ColorPicker, ColorPickerInput, ColorPickerSwatch, ColorPickerSwatches, ColorPickerSwatchItem } from '@ui-sdk/react/color-picker';
import { Field, FieldDescription, FieldLabel } from '@ui-sdk/react/field';
import { Input } from '@ui-sdk/react/input';
import { Radio, RadioGroup, RadioIndicator } from '@ui-sdk/react/radio';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@ui-sdk/react/select';
import { Slider, SliderControl, SliderIndicator, SliderThumb, SliderTrack, SliderValue } from '@ui-sdk/react/slider';
import { Switch, SwitchThumb } from '@ui-sdk/react/switch';
import { useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import { clashes, displayKey, isModifierOnly, keyName, SHORTCUT_INFO, SHORTCUTS, siteKey, type ShortcutAction, type ShortcutInfo } from '../../../lib/shortcuts.ts';
import { LanguageSetting } from '../../../lib/i18n/LanguageSetting.tsx';
import { getLocale, t } from '../../../lib/i18n/index.ts';
import { KBD, Rich, useT } from '../../../lib/i18n/react.tsx';
import { GlossLanguageSetting, MonolingualSetting } from '../../../lib/gloss-language-setting.tsx';
import { loadCaptureSettings, saveCaptureSettings, type CaptureSettings } from '../../../lib/capture/settings.ts';
import { loadOverlayWords, saveOverlayWords, type OverlayWordSettings } from '../../../lib/overlay/settings.ts';
import { ChineseTonesSetting } from './ChineseTones.tsx';
import { ClickOnlySetting, EasyReadNote, GuessFirstSetting, ListenFirstSetting } from './WatchTools.tsx'; // W44, W64
import { ComfortWatching } from './ComfortWatching.tsx'; // W70
import { PerLanguageSettings } from './PerLanguage.tsx';
import { resetCoach } from '../../../lib/coach/state.ts';
import { DEFAULT_COLOURS, loadWatching, MODE_DEFAULTS, modeSettings, normalizeWatching, updateWatching, type AutoPause, type ModeSettings, type WatchSettings } from '../../../lib/watching.ts';
import { hasSites } from '../../../lib/desktop.ts'; // W84

const PRESETS = ['#6cb6ff', '#ffb454', '#ff7b72', '#7ee787', '#d2a8ff', '#f2cc60', '#ffffff'];

/** What a shortcut does, and its group, in the interface language (the overlay's texts). */
const actionName = (action: ShortcutAction) => t(`overlay.shortcut.${action}`);
const groupName = (group: ShortcutInfo['group']) => t(`overlay.group.${group}`);
/** A key for showing: "Shift + ←", or "off" when switched off. */
const keyText = (key: string) => (key ? displayKey(key) : t('watching.shortcut.off'));

function useWatching(): [WatchSettings | undefined, (change: (w: WatchSettings) => WatchSettings) => void] {
  const [w, setW] = useState<WatchSettings>();
  useEffect(() => {
    void loadWatching().then(setW);
    const onChange = (changes: Record<string, { newValue?: unknown }>, area: string) => {
      if (area === 'local' && changes.watching) setW(normalizeWatching(changes.watching.newValue as Partial<WatchSettings>));
    };
    browser.storage.onChanged.addListener(onChange);
    return () => browser.storage.onChanged.removeListener(onChange);
  }, []);
  return [
    w,
    (change) => {
      setW((current) => (current ? change(current) : current));
      void updateWatching(change);
    },
  ];
}

function Toggle({ label, description, checked, onChange }: { label: string; description?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <Field className="setting-row">
      <div>
        <FieldLabel>{label}</FieldLabel>
        {description && <FieldDescription>{description}</FieldDescription>}
      </div>
      <Switch checked={checked} onCheckedChange={onChange}>
        <SwitchThumb />
      </Switch>
    </Field>
  );
}

function Range({ label, description, value, min, max, step, format, onChange }: { label: string; description?: string; value: number; min: number; max: number; step: number; format?: Intl.NumberFormatOptions; onChange: (v: number) => void }) {
  return (
    <Field className="setting-slider">
      <Slider value={value} min={min} max={max} step={step} format={format} locale={getLocale()} onValueCommit={(v) => onChange(v as number)}>
        <div className="setting-row">
          <FieldLabel>{label}</FieldLabel>
          <SliderValue />
        </div>
        {description && <FieldDescription>{description}</FieldDescription>}
        <SliderControl>
          <SliderTrack>
            <SliderIndicator />
            <SliderThumb />
          </SliderTrack>
        </SliderControl>
      </Slider>
    </Field>
  );
}

function Colour({ label, description, value, onChange }: { label: string; description?: string; value: string; onChange: (v: string) => void }) {
  return (
    <Field className="setting-row">
      <div>
        <FieldLabel>{label}</FieldLabel>
        {description && <FieldDescription>{description}</FieldDescription>}
      </div>
      <ColorPicker aria-label={label} space="srgb" format="hex" value={value} onValueCommit={(v) => onChange(v)} className="colour">
        <ColorPickerSwatch />
        <ColorPickerSwatches aria-label={t('watching.colour.presets', { label })}>
          {PRESETS.map((p) => (
            <ColorPickerSwatchItem key={p} value={p} />
          ))}
        </ColorPickerSwatches>
        <ColorPickerInput aria-label={t('watching.colour.code', { label })} />
      </ColorPicker>
    </Field>
  );
}

/** One shortcut: its key, a button that records a new one, and a reset. */
function ShortcutRow({ action, w, clash, onChange }: { action: ShortcutAction; w: WatchSettings; clash: boolean; onChange: (key: string | undefined) => void }) {
  useT();
  const [recording, setRecording] = useState(false);
  const name = actionName(action);
  const info = SHORTCUT_INFO[action];
  const key = w.shortcuts.keys[action] ?? info.key;
  useEffect(() => {
    if (!recording) return;
    const onKey = (e: KeyboardEvent) => {
      if (isModifierOnly(e)) return;
      e.preventDefault();
      e.stopPropagation();
      setRecording(false);
      if (e.key === 'Escape') return;
      // Backspace or Delete switches the shortcut off.
      onChange(e.key === 'Backspace' || e.key === 'Delete' ? '' : keyName(e));
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [recording, onChange]);
  return (
    <tr className={clash ? 'clash' : undefined}>
      <td>{name}</td>
      <td aria-live={recording ? 'polite' : undefined}>
        <kbd>{recording ? t('watching.shortcut.pressKey') : keyText(key)}</kbd>
        {clash && <span className="clash-note"> {t('watching.shortcut.clash')}</span>}
      </td>
      <td className="shortcut-actions">
        <Button data-variant="ghost" aria-label={t('watching.shortcut.changeName', { action: name })} onClick={() => setRecording(true)} disabled={recording} focusableWhenDisabled>
          {t('watching.shortcut.change')}
        </Button>
        <Button data-variant="ghost" aria-label={t('watching.shortcut.resetName', { action: name })} disabled={w.shortcuts.keys[action] === undefined} focusableWhenDisabled onClick={() => onChange(undefined)}>
          {t('watching.shortcut.reset')}
        </Button>
      </td>
    </tr>
  );
}

/** Actions switched off on particular sites, where the site's own shortcut should win. */
function SiteSwitches({ w, change }: { w: WatchSettings; change: (c: (w: WatchSettings) => WatchSettings) => void }) {
  useT();
  const [host, setHost] = useState('');
  const [action, setAction] = useState<ShortcutAction>('playPause');
  const setOff = (site: string, actions: ShortcutAction[]) =>
    change((cur) => {
      const sitesOff = { ...cur.shortcuts.sitesOff };
      if (actions.length) sitesOff[site] = actions;
      else delete sitesOff[site];
      return { ...cur, shortcuts: { ...cur.shortcuts, sitesOff } };
    });
  const entries = Object.entries(w.shortcuts.sitesOff);
  const cleanHost = siteKey(host.trim().replace(/^[a-z]+:\/\//i, '').replace(/\/.*$/, ''));
  return (
    <div className="setting-list">
      <h3>{t('watching.siteSwitches')}</h3>
      <p className="section-note">{t('watching.siteSwitchesNote')}</p>
      {entries.length > 0 && (
        <ul className="site-switches">
          {entries.flatMap(([site, actions]) =>
            actions.map((a) => (
              <li key={`${site}:${a}`}>
                <span>
                  <b>{site}</b>: {actionName(a)}
                </span>
                <Button data-variant="ghost" aria-label={t('watching.siteSwitches.backOnName', { action: actionName(a), site })} onClick={() => setOff(site, actions.filter((x) => x !== a))}>
                  {t('watching.siteSwitches.backOn')}
                </Button>
              </li>
            )),
          )}
        </ul>
      )}
      <div className="site-switch-add">
        <Input aria-label={t('watching.siteSwitches.site')} placeholder="example.com" value={host} onChange={(e) => setHost(e.currentTarget.value)} />
        <Select value={action} onValueChange={(v) => v && setAction(v as ShortcutAction)}>
          <SelectTrigger aria-label={t('watching.siteSwitches.action')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {SHORTCUTS.map((s) => (
              <SelectItem key={s.action} value={s.action}>
                {actionName(s.action)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          disabled={!cleanHost}
          onClick={() => {
            const current = w.shortcuts.sitesOff[cleanHost] ?? [];
            if (!current.includes(action)) setOff(cleanHost, [...current, action]);
            setHost('');
          }}
        >
          {t('watching.siteSwitches.add')}
        </Button>
      </div>
    </div>
  );
}

/** LANG-52 (storage key `overlayWords`): pinyin or zhuyin over Chinese words not known yet. */
function ChineseReadingSetting() {
  useT();
  const [s, setS] = useState<OverlayWordSettings>();
  useEffect(() => void loadOverlayWords().then(setS), []);
  if (!s) return null;
  return (
    <Field className="setting-row">
      <div>
        <FieldLabel>{t('watching.chineseReading')}</FieldLabel>
        <FieldDescription>{t('watching.chineseReadingHint')}</FieldDescription>
      </div>
      <RadioGroup value={s.chineseReading} onValueChange={(v) => void saveOverlayWords({ chineseReading: v as OverlayWordSettings['chineseReading'] }).then(setS)} aria-label={t('watching.chineseReading')} className="radio-row">
        <label data-slot="label">
          <Radio value="pinyin">
            <RadioIndicator />
          </Radio>
          {t('watching.chineseReading.pinyin')}
        </label>
        <label data-slot="label">
          <Radio value="zhuyin">
            <RadioIndicator />
          </Radio>
          {t('watching.chineseReading.zhuyin')}
        </label>
      </RadioGroup>
    </Field>
  );
}

/** W7's capture settings (storage key `capture`): the sound and picture saved with each card. */
function CardSound() {
  useT();
  const [c, setC] = useState<CaptureSettings>();
  useEffect(() => void loadCaptureSettings().then(setC), []);
  if (!c) return null;
  const save = (patch: Partial<CaptureSettings>) => void saveCaptureSettings(patch).then(setC);
  return (
    <>
      <h3>{t('watching.cards')}</h3>
      <div className="setting-list">
        <Toggle label={t('watching.audio')} description={t('watching.audioHint')} checked={c.audio} onChange={(audio) => save({ audio })} />
        {c.audio && (
          <>
            <Toggle label={t('watching.normalise')} description={t('setup.hint.normalise')} checked={c.normalise} onChange={(normalise) => save({ normalise })} />
            <Field className="setting-row">
              <div>
                <FieldLabel>{t('watching.tap')}</FieldLabel>
                <FieldDescription>{t('watching.tapHint')}</FieldDescription>
              </div>
              <Select value={c.tap} onValueChange={(v) => v && save({ tap: v as CaptureSettings['tap'] })}>
                <SelectTrigger aria-label={t('watching.tap')}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="stream">{t('watching.tap.stream')}</SelectItem>
                  <SelectItem value="element">{t('watching.tap.element')}</SelectItem>
                </SelectContent>
              </Select>
            </Field>
          </>
        )}
      </div>
    </>
  );
}

/** ONB-09: the coach marks shown in the first sessions on a video can be brought back. */
function TipsAgain() {
  useT();
  const [done, setDone] = useState(false);
  return (
    <>
      <h3>{t('setup.tips.title')}</h3>
      <div className="setting-list">
        <Field className="setting-row">
          <div>
            <FieldLabel>{t('setup.tips.again')}</FieldLabel>
            <FieldDescription>{t('setup.tips.againHint')}</FieldDescription>
          </div>
          <Button onClick={() => void resetCoach().then(() => setDone(true))}>{t('setup.tips.againButton')}</Button>
        </Field>
        <p className="section-note" role="status">
          {done ? t('setup.tips.againDone') : ''}
        </p>
      </div>
    </>
  );
}

export function GeneralSection() {
  useT();
  const [w, change] = useWatching();
  if (!w) return null;
  const mode = modeSettings(w);
  const setMode = <K extends keyof ModeSettings>(key: K, value: ModeSettings[K]) =>
    change((cur) => {
      const overrides = { ...cur.overrides };
      // Back to the mode's own default: no longer an override.
      if (MODE_DEFAULTS[cur.mode][key] === value) delete overrides[key];
      else overrides[key] = value;
      return { ...cur, overrides };
    });
  const clashing = new Set([...clashes(w.shortcuts).values()].flat());
  const groups = [...new Set(SHORTCUTS.map((s) => s.group))];

  return (
    <div className="watching">
      <div className="setting-list">
        <Field className="setting-row">
          <div>
            <FieldLabel>{t('watching.mode')}</FieldLabel>
            <FieldDescription>
              <Rich text={t('watching.modeHint', { key: keyText(w.shortcuts.keys.toggleMode ?? SHORTCUT_INFO.toggleMode.key) })} tags={KBD} />
            </FieldDescription>
          </div>
          <RadioGroup value={w.mode} onValueChange={(v) => change((cur) => ({ ...cur, mode: v as WatchSettings['mode'] }))} aria-label={t('watching.mode')} className="radio-row">
            <label data-slot="label">
              <Radio value="watch">
                <RadioIndicator />
              </Radio>
              {t('watching.mode.watch')}
            </label>
            <label data-slot="label">
              <Radio value="study">
                <RadioIndicator />
              </Radio>
              {t('watching.mode.study')}
            </label>
          </RadioGroup>
        </Field>
        <Field className="setting-row">
          <div>
            <FieldLabel>{t('watching.autoPause')}</FieldLabel>
            <FieldDescription>{t('watching.autoPauseHint')}</FieldDescription>
          </div>
          <Select value={mode.autoPause} onValueChange={(v) => v && setMode('autoPause', v as AutoPause)}>
            <SelectTrigger aria-label={t('watching.autoPause')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="off">{t('watching.autoPause.off')}</SelectItem>
              <SelectItem value="unknown">{t('watching.autoPause.unknown')}</SelectItem>
              <SelectItem value="every">{t('watching.autoPause.every')}</SelectItem>
            </SelectContent>
          </Select>
        </Field>
        <Toggle label={t('watching.hoverPause')} description={t('setup.hint.hoverPause')} checked={mode.hoverPause} onChange={(v) => setMode('hoverPause', v)} />
        <Toggle label={t('watching.sweep')} description={t('watching.sweepHint')} checked={w.sweep} onChange={(sweep) => change((cur) => ({ ...cur, sweep }))} />
        <Range label={t('watching.hoverDelay')} description={t('setup.hint.hoverDelay')} value={w.hoverDelayMs / 1000} min={0} max={0.6} step={0.05} format={{ style: 'unit', unit: 'second', maximumFractionDigits: 2 }} onChange={(v) => change((cur) => ({ ...cur, hoverDelayMs: Math.round(v * 1000) }))} />
        <ClickOnlySetting w={w} change={change} />
        <ListenFirstSetting w={w} change={change} />
        <GuessFirstSetting w={w} change={change} />
        <ComfortWatching revealKey={keyText(w.shortcuts.keys.revealLine ?? SHORTCUT_INFO.revealLine.key)} />
        <Range label={t('watching.rewindAfter')} description={t('setup.hint.rewindAfter')} value={w.rewindAfterMs / 1000} min={1} max={30} step={1} format={{ style: 'unit', unit: 'second' }} onChange={(v) => change((cur) => ({ ...cur, rewindAfterMs: v * 1000 }))} />
        <Range label={t('watching.slowRate')} description={t('setup.hint.slowRate')} value={w.slowRate} min={0.4} max={0.9} step={0.05} format={{ style: 'percent' }} onChange={(slowRate) => change((cur) => ({ ...cur, slowRate }))} />
      </div>

      <h3>{t('setup.perLang.title')}</h3>
      <p className="section-note">{t('setup.perLang.note')}</p>
      <PerLanguageSettings w={w} change={change} setMode={setMode} chineseReading={<ChineseReadingSetting />} chineseTones={<ChineseTonesSetting />} />

      <h3>{t('watching.look')}</h3>
      <div className="setting-list">
        <Field className="setting-row">
          <div>
            <FieldLabel>{t('watching.panels')}</FieldLabel>
            <FieldDescription>{t('setup.hint.panels')}</FieldDescription>
          </div>
          <RadioGroup value={w.theme} onValueChange={(v) => change((cur) => ({ ...cur, theme: v as WatchSettings['theme'] }))} aria-label={t('watching.panelTheme')} className="radio-row">
            <label data-slot="label">
              <Radio value="dark">
                <RadioIndicator />
              </Radio>
              {t('watching.theme.dark')}
            </label>
            <label data-slot="label">
              <Radio value="light">
                <RadioIndicator />
              </Radio>
              {t('watching.theme.light')}
            </label>
          </RadioGroup>
        </Field>
        <Field className="setting-row">
          <div>
            <FieldLabel>{t('watching.font')}</FieldLabel>
            <FieldDescription>{t('setup.hint.font')}</FieldDescription>
          </div>
          <Select value={w.line.font} onValueChange={(v) => v && change((cur) => ({ ...cur, line: { ...cur.line, font: v as WatchSettings['line']['font'] } }))}>
            <SelectTrigger aria-label={t('watching.font')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="system">{t('watching.font.system')}</SelectItem>
              <SelectItem value="serif">{t('watching.font.serif')}</SelectItem>
              <SelectItem value="rounded">{t('watching.font.rounded')}</SelectItem>
              <SelectItem value="mono">{t('watching.font.mono')}</SelectItem>
              <SelectItem value="easyRead">{t('watchToolsPages.font.easyRead')}</SelectItem>
            </SelectContent>
          </Select>
        </Field>
        <EasyReadNote w={w} />
        <Range label={t('comfortPages.panelText')} description={t('comfortPages.panelTextHint')} value={w.panelText} min={0.9} max={2} step={0.1} format={{ style: 'percent' }} onChange={(panelText) => change((cur) => ({ ...cur, panelText }))} />
        <Range label={t('watching.outline')} description={t('setup.hint.outline')} value={w.line.outline} min={0} max={3} step={0.5} format={{ maximumFractionDigits: 1 }} onChange={(outline) => change((cur) => ({ ...cur, line: { ...cur.line, outline } }))} />
        <Range label={t('watching.translationScale')} description={t('setup.hint.translationScale')} value={w.line.translationScale} min={0.6} max={1.6} step={0.05} format={{ style: 'percent' }} onChange={(translationScale) => change((cur) => ({ ...cur, line: { ...cur.line, translationScale } }))} />
        <p className="section-note">
          <Rich text={t('watching.lineNote', { key: keyText(w.shortcuts.keys.openManager ?? SHORTCUT_INFO.openManager.key) })} tags={KBD} />
        </p>
        <Toggle label={t('watching.monochrome')} description={t('watching.monochromeHint')} checked={w.colours.monochrome} onChange={(monochrome) => change((cur) => ({ ...cur, colours: { ...cur.colours, monochrome } }))} />
        {!w.colours.monochrome && (
          <>
            <Colour label={t('watching.colour.fresh')} description={t('setup.hint.colourFresh')} value={w.colours.fresh} onChange={(fresh) => change((cur) => ({ ...cur, colours: { ...cur.colours, fresh } }))} />
            <Colour label={t('watching.colour.learning')} description={t('setup.hint.colourLearning')} value={w.colours.learning} onChange={(learning) => change((cur) => ({ ...cur, colours: { ...cur.colours, learning } }))} />
            <div>
              <Button data-variant="ghost" onClick={() => change((cur) => ({ ...cur, colours: { ...DEFAULT_COLOURS, monochrome: cur.colours.monochrome, gender: cur.colours.gender } }))}>
                {t('watching.colour.default')}
              </Button>
            </div>
          </>
        )}
      </div>

      <h3>{t('watching.meanings')}</h3>
      <div className="setting-list">
        <LanguageSetting />
        <GlossLanguageSetting />
        <MonolingualSetting />
      </div>

      <CardSound />

      <h3>{t('watching.shortcuts')}</h3>
      <p className="section-note">{t('watching.shortcutsNote')}</p>
      {groups.map((group) => (
        <table className="shortcuts" key={group}>
          <caption>{groupName(group)}</caption>
          <tbody>
            {SHORTCUTS.filter((s) => s.group === group).map((s) => (
              <ShortcutRow
                key={s.action}
                action={s.action}
                w={w}
                clash={clashing.has(s.action)}
                onChange={(key) =>
                  change((cur) => {
                    const keys = { ...cur.shortcuts.keys };
                    if (key === undefined || key === SHORTCUT_INFO[s.action].key) delete keys[s.action];
                    else keys[s.action] = key;
                    return { ...cur, shortcuts: { ...cur.shortcuts, keys } };
                  })
                }
              />
            ))}
          </tbody>
        </table>
      ))}
      {hasSites && <SiteSwitches w={w} change={change} />}
      <TipsAgain />
    </div>
  );
}
