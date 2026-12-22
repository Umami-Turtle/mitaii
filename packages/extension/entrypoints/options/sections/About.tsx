/**
 * About and licences (LEGAL-02, DICT-04): where the dictionaries' data comes from and the terms it
 * is shared under. Downloading and removing them is in Settings → Dictionaries (LanguagePacks.tsx).
 *
 * Credits are read from each pack's manifest, which `mitaii-pack` writes from
 * `crates/mitaii-pack/src/licenses.rs`, so this screen always matches the data installed.
 */
import type { PackSource as DataSource } from '@mitaii/engine/view';
import { useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import { languageName } from '../../../lib/i18n/format.ts';
import { t } from '../../../lib/i18n/index.ts';
import { useT } from '../../../lib/i18n/react.tsx';
import { callModule } from '../../../lib/modules/types.ts';
import { ProblemsPanel } from '../../../lib/problems/ProblemsPanel.tsx'; // W74 (ENG-09)
import type { PackCredits } from '../../../lib/packs/handler.ts';

function SourceItem({ source }: { source: DataSource }) {
  useT();
  const sep = t('common.separator');
  return (
    <li className="source">
      <a href={source.url} target="_blank" rel="noreferrer">
        {source.name}
      </a>
      {source.version && <span className="section-note">{sep}{t('settings.about.version', { version: source.version })}</span>}
      <div className="section-note">
        {t('settings.about.license')}{' '}
        {source.licenseUrl ? (
          <a href={source.licenseUrl} target="_blank" rel="noreferrer">
            {source.license}
          </a>
        ) : (
          source.license
        )}
        {source.usedFor && (
          <>
            {sep}
            {t('settings.about.usedFor', { what: source.usedFor })}
          </>
        )}
      </div>
      {source.attribution && (
        <p className="section-note">
          {t('settings.about.credit', { who: source.attribution })}
        </p>
      )}
    </li>
  );
}

/** Every distinct dataset in a pack: its own sources and those of its gloss files. */
function packSources(credits: PackCredits): DataSource[] {
  const all = [...credits.sources, ...credits.glosses.flatMap((g) => g.sources)];
  const seen = new Set<string>();
  return all.filter((s) => {
    const key = `${s.name}|${s.version ?? ''}|${s.usedFor ?? ''}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** W64 (SRS-32): example sentences come beside a pack, so no pack's manifest names them (docs/data-licences.md). */
const TATOEBA: DataSource = { name: 'Tatoeba', url: 'https://tatoeba.org', license: 'CC BY 2.0 FR', licenseUrl: 'https://creativecommons.org/licenses/by/2.0/fr/' };
/** W73 (ONB-12, DISC-07): the level word lists come with the extension, title statistics from Jiten when asked for. */
const HSK_LISTS: DataSource = { name: 'HSK 3.0 (ivankra/hsk30)', url: 'https://github.com/ivankra/hsk30', license: 'MIT', licenseUrl: 'https://github.com/ivankra/hsk30/blob/master/LICENSE', attribution: 'Ivan Krasilnikov, Shawky, Pleco Inc.' };
const JLPT_LISTS: DataSource = { name: 'JLPT (tanos.co.uk)', url: 'http://www.tanos.co.uk/jlpt/', license: 'CC BY', licenseUrl: 'https://creativecommons.org/licenses/by/4.0/', attribution: 'Jonathan Waller' };
const JITEN: DataSource = { name: 'Jiten', url: 'https://jiten.moe', license: 'CC BY-SA 4.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/' };

/** W70 (UX-12): the font behind "Easier to read" comes with the extension (public/fonts, its licence beside it). */
const EASY_FONT: DataSource = { name: 'Atkinson Hyperlegible Next', url: 'https://www.brailleinstitute.org/freefont/', license: 'SIL Open Font License 1.1', licenseUrl: 'https://openfontlicense.org/', attribution: 'The Atkinson Hyperlegible Next Project Authors (Braille Institute)' };

export function AboutSection() {
  useT();
  const [credits, setCredits] = useState<PackCredits[]>();
  const [error, setError] = useState('');
  useEffect(() => {
    callModule<PackCredits[]>({ type: 'packs:sources' }).then(setCredits, (e: Error) => setError(e.message));
  }, []);

  return (
    <div className="setting-list about">
      {error && (
        <p className="section-note" role="alert">
          {t('settings.about.loadFailed', { error })}
        </p>
      )}
      <h3>{t('settings.about.sourcesTitle')}</h3>
      <p className="section-note">{t('settings.about.sourcesNote')}</p>
      {credits && !credits.length && <p className="section-note">{t('settings.about.noneYet')}</p>}
      {credits?.map((c) => (
        <section key={c.lang} aria-label={languageName(c.lang)}>
          <h4 style={{ margin: '8px 0 4px' }}>
            {languageName(c.lang)}
            <span className="section-note">{t('common.separator')}{t('settings.about.version', { version: c.version })}</span>
          </h4>
          <ul style={{ margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 6 }}>
            {packSources(c).map((s) => (
              <SourceItem key={`${s.name}|${s.usedFor ?? ''}|${s.version ?? ''}`} source={s} />
            ))}
          </ul>
        </section>
      ))}
      <ul style={{ margin: '8px 0 0', paddingLeft: 18 }}>
        <SourceItem source={{ ...TATOEBA, usedFor: t('practice.about.examples'), attribution: t('practice.about.examplesCredit') }} />
        <SourceItem source={{ ...HSK_LISTS, usedFor: t('levelLists.usedFor') }} />
        <SourceItem source={{ ...JLPT_LISTS, usedFor: t('levelLists.usedFor') }} />
        <SourceItem source={{ ...JITEN, usedFor: t('levelLists.jiten') }} />
      </ul>

      <h3>{t('settings.about.softwareTitle')}</h3>
      <p className="section-note">
        {t('settings.about.software')}{' '}
        <a href="https://www.gnu.org/licenses/agpl-3.0.html" target="_blank" rel="noreferrer">
          AGPL-3.0
        </a>
        {`${t('common.separator')}${browser.runtime.getManifest?.().version ?? ''}`}
      </p>
      <ul style={{ margin: '8px 0 0', paddingLeft: 18 }}>
        <SourceItem source={{ ...EASY_FONT, usedFor: t('comfortPages.about.font') }} />
      </ul>
      <ProblemsPanel />
    </div>
  );
}
