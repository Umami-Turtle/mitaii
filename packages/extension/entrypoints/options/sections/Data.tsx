/**
 * "Your data": imports (Anki decks, word lists), exports in open formats, local backups and
 * restore, the learner's notes on words, and the rule for captured media. The work runs in this
 * page, on the same database as the background (see lib/portability).
 */
import sqliteWasm from 'sql.js/dist/sql-wasm-browser.wasm?url';
import { useEffect, useState } from 'react';
import { loadSettings } from '../../../lib/protocol.ts';
import { setSqliteWasmUrl } from '../../../lib/portability/sqlite.ts';
import { useT } from '../../../lib/i18n/react.tsx';
import { T } from '../../../lib/portability/strings.ts';
import { AnkiImport } from '../../../lib/portability/ui/AnkiImport.tsx';
import { BackupsPanel } from '../../../lib/portability/ui/BackupsPanel.tsx';
import { Panel } from '../../../lib/portability/ui/common.tsx';
import { ExportPanel } from '../../../lib/portability/ui/ExportPanel.tsx';
import { ListImport } from '../../../lib/portability/ui/ListImport.tsx';
import { NotesPanel } from '../../../lib/portability/ui/NotesPanel.tsx';
import '../../../lib/portability/ui/data.css';

setSqliteWasmUrl(sqliteWasm);

export function DataSection() {
  useT();
  const [lang, setLang] = useState<string>();
  // Panels re-read what another panel changed: notes after a restore, backups after an import.
  const [restored, setRestored] = useState(0);
  const [imported, setImported] = useState(0);
  const importDone = () => setImported((v) => v + 1);
  useEffect(() => {
    void loadSettings().then((s) => setLang(s.targetLang));
  }, []);

  return (
    <div className="data-section">
      <p className="section-note">{T.intro}</p>
      <Panel title={T.importTitle}>
        {lang && (
          <>
            <AnkiImport defaultLang={lang} onDone={importDone} />
            <ListImport defaultLang={lang} onDone={importDone} />
          </>
        )}
      </Panel>
      <ExportPanel />
      <BackupsPanel version={imported} onRestored={() => setRestored((v) => v + 1)} />
      <NotesPanel version={restored} />
      <Panel title={T.mediaTitle}>
        <p className="data-rule">{T.mediaRule}</p>
      </Panel>
    </div>
  );
}
