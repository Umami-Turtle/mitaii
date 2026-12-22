# Contributing to mitaii

- **A site whose subtitles mitaii should read by itself:** [site-adapters.md](site-adapters.md)
- **A language, or a better dictionary for one:** [language-packs.md](language-packs.md)
- **The interface in your language:** [../translating.md](../translating.md)
- **A wrong dictionary entry:** press "Report a mistake" in the word's panel, or see
  [Correcting an entry](language-packs.md#correcting-an-entry).

What each decision rests on is in [../architecture.md](../architecture.md); what is planned is in
[FEATURES.md](../../FEATURES.md).

## Building without Rust

The engine is written in Rust, but only changes to the engine need Rust. With [Bun](https://bun.sh) alone:

```sh
bun install
bun run engine:fetch                         # a published engine, checked against its checksums
cd packages/extension
bunx wxt build                               # Chromium: .output/chrome-mv3
bunx wxt build -b firefox                    # Firefox:  .output/firefox-mv3
```

`engine:fetch` says so when the Rust sources here differ from those the engine was built from. Pages and site
adapters still work then, unless they already use something newer. `--from <address or folder>` takes an engine from
elsewhere: every run of the CI workflow keeps the one it built as a download ("engine", for 14 days), which is the
one to use for a pull request that changes Rust code.

Dictionaries are not in the repository. A build without them downloads the published ones, as a store install does.

## Before sending a change

```sh
bun run typecheck
cargo test                                   # when Rust code changed
cd packages/extension && bunx vitest run
```

CI runs the same and builds the extension for both browsers. Text in the interface is written in English in
`packages/extension/lib/i18n/en/` and never in the code. Tests in real browsers are in
[packages/e2e](../../packages/e2e/README.md).
