# Notes for coding agents

## ui-sdk (web UI)

The extension's pages (`packages/extension/entrypoints/popup`, `…/review`) are React 19 with
[ui-sdk](https://ui-sdk.dev) components.

Before using ui-sdk, follow the ui-sdk skill if it's installed (`.agents/skills/ui-sdk`), and read
`node_modules/@ui-sdk/react/docs/llms.txt`. To build a new component, also search
`node_modules/@ui-sdk/react/docs/core.md` by heading, and read `rendering.md` next to it.

In this repository those docs are under `packages/extension/node_modules/@ui-sdk/react/docs/`.

- Each page's entry imports `ui/global.css` (which starts with `@ui-sdk/core/layer.css`) and then
  `@ui-sdk/core/web.css`, once.
- Every control an agent or a screen reader should reach is a ui-sdk part with a name; plain
  `<button>`s and `<select>`s are not used in the pages.
- The subtitle overlay injected into video sites (`packages/extension/lib/overlay.ts`) is
  deliberately framework-free inside a shadow root: it must stay small and cannot rely on page CSS.
