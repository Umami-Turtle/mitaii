# Adding a site

## Does it need an adapter?

Usually not. On any site a learner turns mitaii on for, the generic adapter (`entrypoints/generic.content.ts` and
`generic-main.content.ts`) finds HTML5 videos, also inside frames, and the subtitles the page or its player loads:
`<track>` elements, WebVTT, SRT and TTML files, and the subtitle tracks of HLS and DASH streams. Turn mitaii on for
the site from the popup and try it. To see what it finds, frame by frame:

```sh
cd packages/e2e && node probe.mjs <address>
```

What goes wrong tells what to write:

| What you see | What it needs |
| --- | --- |
| The line hides behind the controls, or the site's own subtitles show as well | a [site profile](#a-site-profile): data, no code |
| The player offers its subtitles only through its own script interface | a player in `lib/players.ts`, which then works on every site using that player |
| Subtitles come in a format of the site's own, or from requests of its own | an [adapter](#an-adapter) |

mitaii reads the subtitles a page gives its viewer. Code that gets around copy protection, a login or a payment is
not accepted.

## A site profile

`lib/adapters/profiles/sites.json` holds what mitaii knows about pages: CSS selectors for the player, its controls,
its own subtitles and adverts; which paths have a video; which keys the site uses. `types.ts` beside it explains each
field. Raise `version` (the date and a count). The file is also published as data, so a fix reaches learners without a
new version of the extension. `validate.ts` checks it, and its tests run on the file itself.

## An adapter

An adapter answers six questions; everything else (settings, the overlay, timing, starting again when the page shows
another video) is done for it by `runAdapter`. The interface with all optional parts is `lib/adapters/types.ts`,
and `lib/adapters/youtube.ts` is the shortest complete example.

```ts
// lib/adapters/example.ts
import { send } from '../protocol.ts';
import type { SiteAdapter } from './types.ts';

export const example: SiteAdapter = {
  site: 'example',
  // Events after which the page shows another video without loading anew.
  navigationEvents: ['example-navigated'],
  handles: (location) => location.pathname.startsWith('/watch/'),
  videoId: () => location.pathname.split('/')[2] ?? '',
  title: () => document.title.replace(/ \| Example$/, ''),
  url: () => `https://example.com/watch/${example.videoId()}`,

  async findVideo({ stale }) {
    for (let i = 0; i < 60 && !stale(); i++) {
      const video = document.querySelector<HTMLVideoElement>('.player video');
      if (video) return { video, mount: video.closest<HTMLElement>('.player') ?? undefined };
      await new Promise((done) => setTimeout(done, 500));
    }
  },

  async addTracks(session, { settings }) {
    const lang = settings.targetLang;
    // Loaded only when it is chosen. The parser is part of the engine, which runs in the background.
    session.addSource({ label: 'Example', lang, origin: 'site' }, async () => {
      const body = await (await fetch(`/api/subtitles/${example.videoId()}/${lang}.vtt`)).text();
      return { format: 'vtt', cues: await send({ type: 'cues', body }), notes: [] };
    });
  },
};
```

`SourceInfo` in `lib/protocol.ts` lists what a source can say about itself (made by a machine, for the hard of hearing, a
translation).

1. **Name the site.** Add it to `SceneSource['site']` in `lib/cards.ts`; TypeScript then shows the places that name
   sites. Names in the interface go to `lib/i18n/en/`.
2. **Start it.** Installing mitaii asks for YouTube only, so another site's adapter starts from the generic script once the
   learner turns the site on: add the host check beside Netflix and Bilibili in `entrypoints/generic.content.ts`.
   Do not add host permissions to `wxt.config.ts`.
3. **When the page's own data is needed** (the player object, requests with the page's login), put that half in the
   page's world, as `netflix-page.ts` and `bilibili-page.ts` do, and let the two halves talk through a small bridge
   file. The page can read and send anything there: check each message's shape, and send it nothing about the learner.
4. **Keep the reading of the site's data apart** from the page (`netflix-data.ts`, `bilibili-tracks.ts`): functions from
   text to tracks, tested in `test/` with a small made-up sample. Do not commit a site's real subtitles.
5. **Test it in both browsers.** A copy of the site's behaviour served by the test site is better than the live site,
   which needs an account and changes: `packages/e2e/netflix-fake.mjs` is an example.

The overlay draws inside a shadow root, on pages that are not ours: no React there, no page styles, and nothing that
stops playback.
