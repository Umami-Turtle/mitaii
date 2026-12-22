import '../../lib/problems/watch.ts'; // W74 (ENG-09)
import '../../ui/global.css';
import '@ui-sdk/core/web.css';
import './dictionary.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { bindDocumentLanguage, ensureI18n } from '../../lib/i18n/index.ts';
import { DictionaryPage } from './Dictionary.tsx';

// Draw once the interface language is loaded, so the page does not flash in English first.
void ensureI18n().finally(() => {
  bindDocumentLanguage();
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <DictionaryPage />
    </StrictMode>,
  );
});
