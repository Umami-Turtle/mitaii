/** ENG-09 (W74): imported by the background and each page, first of all; notes what goes wrong there (log.ts). */
import { noteProblem } from './log.ts';

const page = /\/([a-z-]+)\.html$/.exec(globalThis.location?.pathname ?? '')?.[1] ?? 'background';
globalThis.addEventListener?.('error', (event) => {
  const { error } = event as ErrorEvent;
  // Without an error object it is a picture or a script that did not load, or a site's.
  if (error) void noteProblem(error, page);
});
globalThis.addEventListener?.('unhandledrejection', (event) => void noteProblem((event as PromiseRejectionEvent).reason, page));
