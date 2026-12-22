/** W70 (PLAT-20): asks again for access to a site that the browser has taken from mitaii (lib/access.ts). */
import '../../lib/problems/watch.ts'; // W74 (ENG-09)
import '../../ui/global.css';
import '@ui-sdk/core/web.css';
import './access.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { missingAccess } from '../../lib/access.ts';
import { bindDocumentLanguage, ensureI18n } from '../../lib/i18n/index.ts';
import { AccessPage } from './AccessPage.tsx';

void Promise.all([ensureI18n().catch(() => {}), missingAccess().catch(() => [])]).then(([, missing]) => {
  // Given back in the meantime (in the browser's own settings): the popup as always.
  if (!missing.length) return location.replace('/popup.html');
  bindDocumentLanguage();
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <AccessPage missing={missing} />
    </StrictMode>,
  );
});
