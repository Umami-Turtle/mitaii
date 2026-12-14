# Translating mitaii

mitaii's interface texts live in `packages/extension/lib/i18n/`. English is the source; every other
language translates it. The learner chooses the interface language in settings ("Interface
language"); by default it follows the browser. Why it works this way: `docs/architecture.md`,
section 26.

```
lib/i18n/
  en/<area>.ts            English texts, one file per area (review, subtitles, data, settings, common)
  locales/<code>/<area>.ts  the same areas translated, e.g. locales/de/review.ts
  locales/<code>/index.ts   joins a language's areas
  locales.ts              the list of interface languages
  index.ts                t(), the loader for each language
public/_locales/<code>/messages.json   the extension's name and description (generated)
```

Commands below run in `packages/extension`.

## Add or change a text

1. Add the English text to the area's file in `lib/i18n/en/`, with a key that starts with the area:

   ```ts
   'review.left': '{n} left',
   ```

   Placeholders are `{name}`. Write plain, friendly English; whole sentences, never pieces glued
   together in code, so each language can order the words its own way.

2. Use it: `t('review.left', { n: 3 })`. In a React component call `const t = useT()` (from
   `lib/i18n/react.tsx`) so the component redraws when the language changes. TypeScript refuses an
   unknown key or a missing parameter.

3. Add the translation to every `lib/i18n/locales/<code>/<area>.ts`, or leave it out: a missing text
   shows in English and the tests list it, so someone can translate it later.

### Numbers and plurals

A text with a number in it is a plural: one form per category the language uses, chosen with the
`count` parameter.

```ts
'review.newCards': { one: '{count} new card', other: '{count} new cards' },
```

English and German use `one` and `other`; Japanese and Chinese only `other`; Polish, Russian, Arabic
and others need `few`, `many`, `two` or `zero` too. The test tells you which forms your language
needs (it asks `Intl.PluralRules`). Numbers are formatted for the language (`1.234` in German), so
do not format them yourself.

### Keys in text

Keyboard keys and similar are marked up: `Press <kbd>E</kbd> to save the word.` Keep the same tags
in the translation; you may move them within the sentence, and translate the key's name where the
keyboard says it differently (`<kbd>Umschalt</kbd>` for Shift).

## Add a language

1. Add it to `LOCALES` in `lib/i18n/locales.ts`, named in its own language:
   `{ code: 'fr', name: 'Français' }`. Use the code the browser uses (`fr`, `pt-BR`, `zh-TW`).
2. Add its loader to `LOADERS` in `lib/i18n/index.ts`:
   `fr: () => import('./locales/fr/index.ts'),`
3. Copy `lib/i18n/locales/de/` to `lib/i18n/locales/fr/` and translate each file. Each file is typed
   against English, so a key English does not have is an error.
4. Write the store name and description: `bun lib/i18n/write-manifest-locales.ts`. It writes
   `public/_locales/fr/messages.json` from `manifest.name` and `manifest.description` (the
   description must stay under 132 characters for the Chrome Web Store).
5. Run the tests: `bunx vitest run lib/i18n test/i18n-pages.test.tsx`. They list missing and extra
   keys, plural forms your language needs, and placeholders or markup that differ from English.

## Style

- Talk to the learner as a friend would: German uses "du", as language apps usually do.
- Keep mitaii lower case; it is a name and is not translated.
- Words from the language being learned (a German article on a card, a dictionary's text) are data,
  not interface text, and are never translated.
