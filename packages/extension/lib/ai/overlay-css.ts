/**
 * W58: the style of AI help's parts in the overlay's shadow root: the machine translation's label
 * (AI-07), the ≠ marker and literal translation (AI-08), the follow-up chat (AI-06, also in the word
 * panel) and the panel that prepares a whole video (AI-14). Appended to the overlay's style.
 */
export const AI_TOOLS_CSS = `
.translation[data-machine]::before {
  content: attr(data-machine-label);
  display: inline-block;
  margin-inline-end: 6px;
  padding: 0 4px;
  border: 1px solid currentColor;
  border-radius: 4px;
  font-size: 0.6em;
  font-weight: 700;
  letter-spacing: 0.03em;
  vertical-align: 0.2em;
  opacity: 0.75;
}
.ai-lines { display: flex; flex-direction: column; align-items: center; gap: 4px; pointer-events: auto; }
.ai-lines[hidden], .ai-lines [hidden] { display: none !important; }
.ai-lines-row { display: flex; align-items: center; gap: 6px; max-width: 100%; }
.ai-depart {
  font: inherit;
  font-size: 13px;
  line-height: 1;
  padding: 2px 6px;
  border-radius: 10px;
  border: 1px solid rgba(255, 255, 255, 0.35);
  background: rgba(8, 8, 8, 0.55);
  color: rgba(255, 255, 255, 0.8);
  cursor: pointer;
}
.ai-depart:hover, .ai-depart[aria-expanded='true'] { color: #fff; border-color: #fff; }
.ai-literal {
  color: var(--ink, #fff);
  background: var(--mitaii-bg, rgba(8, 8, 8, 0.72));
  padding: 1px 8px;
  border-radius: 4px;
  font-size: calc(clamp(11px, 1.3cqw, 20px) * var(--mitaii-scale, 1) * var(--mitaii-tscale, 1));
  font-style: italic;
  opacity: 0.85;
  filter: blur(6px);
  transition: filter 120ms;
  cursor: pointer;
}
.ai-literal::before { content: attr(data-label) ': '; font-style: normal; opacity: 0.7; }
.ai-literal:hover, .ai-literal.revealed, .ai-literal.clear { filter: none; }
.ai-literal-pop, .ai-mt-offer {
  max-width: min(560px, 90%);
  background: var(--panel, rgba(18, 20, 24, 0.96));
  color: var(--panel-ink, #eef1f5);
  border: 1px solid var(--panel-border, #3a424e);
  border-radius: 8px;
  padding: 6px 10px;
  font-size: 13px;
  text-align: start;
}
.ai-literal-pop p { margin: 2px 0; }
.ai-literal-note { color: var(--panel-ink, #eef1f5); }
.ai-literal-hint { color: var(--panel-muted, #9aa5b3); font-size: 11px; }
.ai-mt-offer { cursor: pointer; font: inherit; font-size: 12px; }
.ai-depart:focus-visible, .ai-mt-offer:focus-visible, .ai-chat button:focus-visible, .ai-chat input:focus-visible, .ai-batch button:focus-visible {
  outline: 2px solid var(--focus, #6cb6ff);
  outline-offset: 2px;
}

.ai-chat { margin-top: 8px; display: flex; flex-direction: column; gap: 6px; font-size: 13px; }
/* In the word panel the chat follows the panel's own theme (UX-02), which can differ from the overlay's. */
.popup .ai-chat { --panel-border: var(--wp-border, #3a424e); --panel-raised: var(--wp-raised, #262b33); --panel-muted: var(--wp-muted, #9aa5b3); }
.ai-chat[hidden], .ai-chat [hidden] { display: none !important; }
.ai-chat button {
  font: inherit;
  align-self: flex-start;
  padding: 2px 8px;
  border-radius: 6px;
  border: 1px solid var(--panel-border, #3a424e);
  background: var(--panel-raised, #262b33);
  color: inherit;
  cursor: pointer;
}
.ai-chat button:disabled { opacity: 0.5; cursor: default; }
.ai-chat-box { display: flex; flex-direction: column; gap: 6px; }
.ai-chat-turns { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 4px; max-height: 220px; overflow-y: auto; }
.ai-chat-q { font-weight: 600; }
.ai-chat-who { color: var(--panel-muted, #9aa5b3); font-weight: 400; margin-inline-end: 4px; }
.ai-chat-ask { display: flex; gap: 6px; }
.ai-chat-input {
  flex: 1;
  min-width: 0;
  font: inherit;
  padding: 3px 6px;
  border-radius: 6px;
  border: 1px solid var(--panel-border, #3a424e);
  background: var(--panel-raised, #262b33);
  color: inherit;
}
.ai-chat-status { margin: 0; color: var(--panel-muted, #9aa5b3); font-size: 12px; min-height: 0; }
.ai-chat-status:empty { display: none; }

.ai-batch { margin-top: 10px; border-top: 1px solid var(--panel-border, #3a424e); padding-top: 8px; display: flex; flex-direction: column; gap: 6px; font-size: 13px; }
.ai-batch[hidden], .ai-batch [hidden] { display: none !important; }
.ai-batch p { margin: 0; }
.ai-batch-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.ai-batch progress { width: 100%; accent-color: var(--focus, #6cb6ff); }
.ai-batch .ai-batch-warn { color: var(--b, #ffb454); }
`;
