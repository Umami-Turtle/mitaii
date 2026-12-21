/**
 * W58 (AI-06): follow-up questions in a small chat under an explanation ("explain this line") and under
 * a word's AI meaning in the word panel. Framework-free, for the overlay's shadow root.
 *
 * - The conversation is kept with the line (per line text and what it is about) in the background, so
 *   it is there again when the line is explained later; it counts against the same limits and spend.
 * - "Ask a question" opens it and puts the cursor in the question box; Enter sends; Esc closes it and
 *   puts the focus back where it was before it opened. Keys typed into it never reach the video page.
 * - Nothing here stops playback.
 */
import { h } from '../dom.ts';
import { t } from '../i18n/core.ts';
import { formatNumberIn } from './format.ts';
import type { AiLine, AiUnavailable, AskAbout, AskRequest, AskResponse, ChatTurn, SpendSummary, ThreadRequest } from './types.ts';

/** What the conversation is about. */
export interface ChatContext {
  lang: string;
  /** The line and the lines before it (spoiler rule: never later ones). */
  lines: AiLine[];
  line: number;
  /** The line's text, as shown. */
  text: string;
  about?: AskAbout;
}

export interface ChatDeps {
  ask(request: AskRequest): Promise<AskResponse>;
  thread(request: ThreadRequest): Promise<{ turns: ChatTurn[] }>;
}

/** The sentence for an answer that did not come. */
export function unavailableText(answer: AiUnavailable): string {
  switch (answer.state) {
    case 'off':
      return t('ai.off');
    case 'unconfigured':
      return answer.reason;
    case 'limit':
      return answer.which === 'month' ? t('aiTools.capReached') : t('ai.limit');
    default:
      return answer.error;
  }
}

/** A quiet warning near this month's limit (AI-15), or nothing. */
export function spendWarning(spend: SpendSummary | undefined): string {
  if (!spend || spend.level === 'ok' || !spend.capUsd) return '';
  if (spend.level === 'over') return t('aiTools.capReached');
  return t('aiTools.capNear', { share: formatNumberIn(Math.min(spend.share ?? 0, 1), { style: 'percent', maximumFractionDigits: 0 }) });
}

const KEY_EVENTS = ['keydown', 'keyup', 'keypress'] as const;

export class ChatView {
  readonly el = h('div', 'ai-chat');
  private readonly toggle = h('button', 'ai-chat-toggle');
  private readonly box = h('div', 'ai-chat-box');
  private readonly list = h('ol', 'ai-chat-turns');
  private readonly input = h('input', 'ai-chat-input');
  private readonly send = h('button', 'ai-chat-send');
  private readonly status = h('p', 'ai-chat-status');
  private context: ChatContext | undefined;
  private turns: ChatTurn[] = [];
  private returnTo: HTMLElement | null = null;
  private asking = false;
  /** Bumped whenever the context changes, so a late answer for an earlier line is dropped. */
  private generation = 0;

  constructor(private readonly deps: ChatDeps) {
    this.el.hidden = true;
    this.box.hidden = true;
    this.toggle.type = this.send.type = 'button';
    this.toggle.setAttribute('aria-expanded', 'false');
    this.input.type = 'text';
    this.input.maxLength = 500;
    this.input.autocomplete = 'off';
    this.status.setAttribute('role', 'status');
    // The overlay leaves these keys to the chat (lib/overlay/cover-bar.ts `ownsKey`).
    this.box.dataset.ownKeys = 'Escape Enter';
    this.list.setAttribute('aria-live', 'polite');
    const form = h('div', 'ai-chat-ask', this.input, this.send);
    this.box.append(this.list, form, this.status);
    this.el.append(this.toggle, this.box);
    this.toggle.addEventListener('click', () => (this.isOpen ? this.close() : this.open()));
    this.send.addEventListener('click', () => void this.submit());
    for (const type of KEY_EVENTS) {
      // Typing a question must not pause the video or move it (the page's own keys).
      this.input.addEventListener(type, (e) => {
        e.stopPropagation();
        if (type !== 'keydown') return;
        const key = (e as KeyboardEvent).key;
        if ((e as KeyboardEvent).isComposing) return;
        if (key === 'Enter') {
          e.preventDefault();
          void this.submit();
        } else if (key === 'Escape') {
          // Stopped here, so the box below never sees it: close from the box's own key too.
          e.preventDefault();
          this.close();
        }
      });
    }
    this.box.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      this.close();
    });
    this.retranslate();
  }

  get isOpen(): boolean {
    return !this.box.hidden;
  }

  /** The line (and word or phrase) the questions are about; undefined hides the chat. */
  setContext(context: ChatContext | undefined): void {
    const same = context && this.context && sameContext(context, this.context);
    if (same) {
      this.context = context;
      return;
    }
    this.generation++;
    this.context = context;
    this.turns = [];
    this.asking = false;
    this.status.textContent = '';
    this.input.value = '';
    this.box.hidden = true;
    this.toggle.setAttribute('aria-expanded', 'false');
    this.el.hidden = !context;
    this.draw();
    if (!context) return;
    const generation = this.generation;
    // The conversation kept for this line, from before.
    void this.deps
      .thread({ type: 'ai:thread', lang: context.lang, text: context.text, ...(context.about && { about: context.about }) })
      .then(
        ({ turns }) => {
          if (generation !== this.generation || !turns.length) return;
          this.turns = turns;
          this.draw();
        },
        () => {},
      );
  }

  /** Open it and put the cursor in the question box; remembers where the focus was. */
  open(): void {
    if (!this.context) return;
    const root = this.el.getRootNode() as Document | ShadowRoot;
    const active = (root as { activeElement?: Element | null }).activeElement as HTMLElement | null;
    this.returnTo = active && active !== this.input && !this.box.contains(active) ? active : this.toggle;
    this.box.hidden = false;
    this.toggle.setAttribute('aria-expanded', 'true');
    this.input.focus();
  }

  /** Close it; the focus goes back to where it was. */
  close(): void {
    if (this.box.hidden) return;
    this.box.hidden = true;
    this.toggle.setAttribute('aria-expanded', 'false');
    const back = this.returnTo?.isConnected ? this.returnTo : this.toggle;
    this.returnTo = null;
    back.focus();
  }

  retranslate(): void {
    this.input.placeholder = t('aiTools.chat.placeholder');
    this.input.setAttribute('aria-label', t('aiTools.chat.question'));
    this.send.textContent = t('aiTools.chat.send');
    this.draw();
  }

  private draw(): void {
    this.toggle.textContent = this.turns.length ? t('aiTools.chat.toggleWith', { count: this.turns.length }) : t('aiTools.chat.toggle');
    const items = this.turns.flatMap((turn) => [h('li', 'ai-chat-q', h('span', 'ai-chat-who', t('aiTools.chat.you')), turn.q), h('li', 'ai-chat-a', h('span', 'ai-label', t('ai.label')), ' ', turn.a)]);
    this.list.replaceChildren(...items);
    this.list.hidden = !items.length;
    this.send.disabled = this.asking;
  }

  private async submit(): Promise<void> {
    const context = this.context;
    const question = this.input.value.trim();
    if (!context || !question || this.asking) return;
    this.asking = true;
    this.status.textContent = t('aiTools.chat.thinking');
    this.draw();
    const generation = this.generation;
    const answer = await this.deps
      .ask({ type: 'ai:ask', lang: context.lang, lines: context.lines, line: context.line, question, ...(context.about && { about: context.about }) })
      .catch((e: unknown): AskResponse => ({ state: 'error', error: e instanceof Error ? e.message : String(e) }));
    if (generation !== this.generation) return;
    this.asking = false;
    if (answer.state === 'ok') {
      this.turns = answer.turns;
      this.input.value = '';
      this.status.textContent = spendWarning(answer.spend);
    } else {
      this.status.textContent = unavailableText(answer);
    }
    this.draw();
    if (this.isOpen) this.input.focus();
  }
}

function sameContext(a: ChatContext, b: ChatContext): boolean {
  return a.lang === b.lang && a.text === b.text && a.line === b.line && JSON.stringify(a.about ?? null) === JSON.stringify(b.about ?? null);
}
