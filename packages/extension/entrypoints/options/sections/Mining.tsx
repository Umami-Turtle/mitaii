/**
 * W51: Settings → Cards and Anki. What a mined card keeps (the lines around, a short clip), saved lines'
 * pictures and sounds, cards for every lookup after an episode, and AnkiConnect (MINE-21, ONB-06).
 */
import { AnkiSettingsPanel } from '../../../lib/anki-connect/AnkiSettings.tsx';
import { useT } from '../../../lib/i18n/react.tsx';
import { MiningSettingsPanel } from '../../../lib/mining/MiningSettings.tsx';

export function MiningSection() {
  const t = useT();
  return (
    <div className="mining-settings">
      <p className="section-note">{t('mining.settings.intro')}</p>
      <MiningSettingsPanel />
      <AnkiSettingsPanel />
    </div>
  );
}
