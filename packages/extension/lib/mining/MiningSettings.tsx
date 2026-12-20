/**
 * W51: Settings → Cards and Anki, the mining part: the lines around (MINE-08), clips (MINE-09) with the
 * space they take, saved lines' pictures and sounds (SUB-78), reader cards' sound and cover (MINE-16), and
 * cards for every lookup (MINE-22).
 */
import { Button } from '@ui-sdk/react/button';
import { Field, FieldDescription, FieldLabel } from '@ui-sdk/react/field';
import { Slider, SliderControl, SliderIndicator, SliderThumb, SliderTrack, SliderValue } from '@ui-sdk/react/slider';
import { Switch, SwitchThumb } from '@ui-sdk/react/switch';
import { useEffect, useState } from 'react';
import { loadCaptureSettings, saveCaptureSettings, type CaptureSettings } from '../capture/settings.ts';
import { getLocale } from '../i18n/core.ts';
import { useT } from '../i18n/react.tsx';
import { callModule } from '../modules/types.ts';
import { formatBytes } from './format.ts';
import { loadMiningSettings, saveMiningSettings, type MiningSettings } from './settings.ts';
import './mining.css';

export function SettingSwitch({ label, description, checked, onChange }: { label: string; description?: string; checked: boolean; onChange: (v: boolean) => void }) {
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

function Megabytes({ label, description, value, min, max, step, onChange }: { label: string; description: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void }) {
  return (
    <Field className="setting-slider">
      <Slider value={value} min={min} max={max} step={step} format={{ style: 'unit', unit: 'megabyte' }} locale={getLocale()} onValueCommit={(v) => onChange(v as number)}>
        <div className="setting-row">
          <FieldLabel>{label}</FieldLabel>
          <SliderValue />
        </div>
        <FieldDescription>{description}</FieldDescription>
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

interface Storage {
  clips: { count: number; bytes: number };
  moments: { count: number; bytes: number };
}

const MONTH_MS = 30 * 86_400_000;

export function MiningSettingsPanel() {
  const t = useT();
  const [c, setC] = useState<CaptureSettings>();
  const [m, setM] = useState<MiningSettings>();
  const [storage, setStorage] = useState<Storage>();
  const [status, setStatus] = useState('');
  const loadStorage = () => void callModule<Storage>({ type: 'mining:storage' }).then(setStorage, () => {});
  useEffect(() => {
    void loadCaptureSettings().then(setC);
    void loadMiningSettings().then(setM);
    loadStorage();
  }, []);
  if (!c || !m) return null;
  const save = (patch: Partial<CaptureSettings>) => void saveCaptureSettings(patch).then(setC);
  const saveMining = (patch: Partial<MiningSettings>) => void saveMiningSettings(patch).then(setM);
  const freed = (r: { count: number; bytes: number }) => {
    setStatus(t('mining.settings.freed', { count: r.count, size: formatBytes(r.bytes) }));
    loadStorage();
  };
  return (
    <>
      <h3>{t('mining.settings.cardsTitle')}</h3>
      <div className="setting-list">
        <SettingSwitch label={t('mining.settings.around')} description={t('mining.settings.aroundHint')} checked={c.aroundAudio} onChange={(aroundAudio) => save({ aroundAudio })} />
        <SettingSwitch label={t('mining.settings.clip')} description={t('mining.settings.clipHint')} checked={c.clip} onChange={(clip) => save({ clip })} />
        {c.clip && <Megabytes label={t('mining.settings.clipSpace')} description={t('mining.settings.clipSpaceHint')} value={c.clipStorageMb} min={50} max={5000} step={50} onChange={(clipStorageMb) => save({ clipStorageMb })} />}
        {storage && storage.clips.count > 0 && (
          <div className="setting-row mining-storage">
            <p>{t('mining.settings.clipsUsed', { count: storage.clips.count, size: formatBytes(storage.clips.bytes) })}</p>
            <div className="mining-actions">
              <Button onClick={() => void callModule<{ count: number; bytes: number }>({ type: 'mining:removeClips', before: Date.now() - MONTH_MS }).then(freed)}>{t('mining.settings.removeOldClips')}</Button>
              <Button data-variant="ghost" onClick={() => void callModule<{ count: number; bytes: number }>({ type: 'mining:removeClips' }).then(freed)}>
                {t('mining.settings.removeClips')}
              </Button>
            </div>
          </div>
        )}
      </div>
      <h3>{t('mining.settings.savedTitle')}</h3>
      <div className="setting-list">
        <SettingSwitch label={t('mining.settings.moments')} description={t('mining.settings.momentsHint')} checked={c.momentMedia} onChange={(momentMedia) => save({ momentMedia })} />
        {c.momentMedia && <Megabytes label={t('mining.settings.momentSpace')} description={t('mining.settings.momentSpaceHint')} value={c.momentStorageMb} min={20} max={2000} step={20} onChange={(momentStorageMb) => save({ momentStorageMb })} />}
        {storage && storage.moments.count > 0 && (
          <div className="setting-row mining-storage">
            <p>{t('mining.saved.storage', { count: storage.moments.count, size: formatBytes(storage.moments.bytes) })}</p>
            <Button data-variant="ghost" onClick={() => void callModule<{ count: number; bytes: number }>({ type: 'mining:removeMoments' }).then(freed)}>
              {t('mining.saved.remove')}
            </Button>
          </div>
        )}
      </div>
      <h3>{t('mining.settings.readerTitle')}</h3>
      <div className="setting-list">
        <SettingSwitch label={t('mining.settings.readerVoice')} description={t('mining.settings.readerVoiceHint')} checked={m.readerVoice} onChange={(readerVoice) => saveMining({ readerVoice })} />
        <SettingSwitch label={t('mining.settings.readerCover')} description={t('mining.settings.readerCoverHint')} checked={m.readerCover} onChange={(readerCover) => saveMining({ readerCover })} />
      </div>
      <h3>{t('mining.settings.afterTitle')}</h3>
      <div className="setting-list">
        <SettingSwitch label={t('mining.settings.autoMine')} description={t('mining.settings.autoMineHint')} checked={m.autoMineLookups} onChange={(autoMineLookups) => saveMining({ autoMineLookups })} />
      </div>
      <p className="section-note" role="status">
        {status}
      </p>
    </>
  );
}
