/**
 * YouTube, extension-world half: runs the YouTube site adapter (lib/adapters/youtube.ts).
 * The page-world half (youtube-main.content.ts) answers its questions about the player.
 */
import { runAdapter } from '../lib/adapters/run.ts';
import { youtube } from '../lib/adapters/youtube.ts';

export default defineContentScript({
  matches: ['*://*.youtube.com/*'],
  runAt: 'document_idle',
  main() {
    runAdapter(youtube);
  },
});
