/** Exports (ONB-07): everything, cards for Anki, or the word list. */
import { Button } from '@ui-sdk/react/button';
import { useState } from 'react';
import { exportApkg, exportEverything, exportWordsCsv } from '../export.ts';
import { useT } from '../../i18n/react.tsx';
import { T } from '../strings.ts';
import { ALL, download, LanguageChoice, Panel, TaskStatus, useTask } from './common.tsx';

export function ExportPanel() {
  useT();
  const task = useTask();
  const [lang, setLang] = useState(ALL);

  const save = (work: () => Promise<{ bytes: Uint8Array; fileName: string; type?: string }>) =>
    void task.run(async () => {
      task.setStatus(T.exportWorking);
      const file = await work();
      download(file.bytes, file.fileName, file.type);
      task.setStatus(T.exportDone(file.fileName));
    });

  return (
    <Panel title={T.exportTitle} hint={T.exportHint}>
      <div className="data-row">
        <Button disabled={task.busy} onClick={() => save(async () => ({ ...(await exportEverything()), type: 'application/zip' }))}>
          {T.exportAll}
        </Button>
        <Button disabled={task.busy} onClick={() => save(async () => exportApkg(lang === ALL ? undefined : lang))}>
          {T.exportAnki}
        </Button>
        <Button disabled={task.busy} onClick={() => save(async () => ({ ...(await exportWordsCsv(lang === ALL ? undefined : lang)), type: 'text/csv' }))}>
          {T.exportWords}
        </Button>
        <LanguageChoice value={lang} onChange={setLang} all />
      </div>
      <TaskStatus task={task} />
    </Panel>
  );
}
