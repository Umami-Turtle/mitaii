/**
 * W58: what AI help adds under the subtitle line in the overlay (framework-free, in its shadow root).
 *
 * AI-07, machine line translation: when the video has no translation track and the learner turned
 * "translate lines by machine" on, each line is translated into their language: first by the browser's
 * own on-device translator (Chromium; nothing is sent anywhere), else by their AI service if they chose
 * that. It shows in the translation line, labelled as machine-made, blurred and revealed like any
 * translation. Lines are translated a few ahead, so they are there when the line shows; translations are
 * kept per title (the browser's in this page, the AI's in the background's cache).
 *
 * AI-08, literal translation (opt-in, AI service only): a close translation of what was said, compared
 * with the official translation track. Where the official line departs from what was said, a quiet ≠
 * marker sits next to it; opening it shows the literal translation and how the official one differs.
 * With "always", the literal translation shows under every line too (blurred like translations).
 *
 * Nothing here pauses the video. Spoiler rule: requests carry lines up to the last one asked about.
 */
import type { Cue } from '@mitaii/engine/view';
import { h } from '../dom.ts';
import { t } from '../i18n/core.ts';
import { BrowserTranslator, type TranslatorState } from './browser-translator.ts';
import { callAi } from './client.ts';
import type { AiLine, AiStatus, LiteralLine, LiteralMode, LiteralResponse, TranslateLinesResponse } from './types.ts';

/** Lines translated ahead of the one showing. */
export const AHEAD = 6;
/** Lines of context before the first line asked about. */
const CONTEXT = 4;

export interface LineToolsHost {
  lang: string;
  /** The overlay's translation line. */
  translation: HTMLElement;
  /** The video's title, translations are kept per title. */
  title(): string;
  /** The translation track's text for a line, when a translation track is shown. */
  officialAt(index: number): string | undefined;
  /** A translation track is shown. */
  hasTrack(): boolean;
  /** The line with this index is the one on screen. */
  isShown(index: number): boolean;
}

export interface LineToolsDeps {
  status(): Promise<AiStatus>;
  translateLines(request: Parameters<typeof callAi<import('./types.ts').TranslateLinesRequest>>[0]): Promise<TranslateLinesResponse>;
  literal(request: Parameters<typeof callAi<import('./types.ts').LiteralRequest>>[0]): Promise<LiteralResponse>;
  browser: BrowserTranslator;
}

const defaultDeps = (): LineToolsDeps => ({
  status: () => callAi({ type: 'ai:status' }),
  translateLines: (r) => callAi(r),
  literal: (r) => callAi(r),
  browser: new BrowserTranslator(),
});

type Machine = { text: string; by: 'browser' | 'ai' };

export class AiLineTools {
  /** Holds the ≠ marker and, with "always", the literal translation; placed after the translation line. */
  readonly el = h('div', 'ai-lines');
  private readonly marker = h('button', 'ai-depart');
  private readonly literalEl = h('div', 'ai-literal');
  private readonly pop = h('div', 'ai-literal-pop');
  private readonly offer = h('button', 'ai-mt-offer');
  private machine = false;
  private machineAi = true;
  private literalMode: LiteralMode = 'off';
  private aiReady = false;
  private learnerLang = '';
  private browserState: TranslatorState = 'none';
  private ready: Promise<void>;
  private cues: Cue[] = [];
  private shown = -1;
  /** Machine translations by title, then line text. */
  private readonly translated = new Map<string, Map<string, Machine>>();
  private readonly literals = new Map<number, LiteralLine>();
  private readonly asked = new Set<string>();
  private readonly literalAsked = new Set<number>();
  private generation = 0;
  private downloading = false;
  private readonly classSync: MutationObserver | undefined;

  constructor(
    private readonly host: LineToolsHost,
    private readonly deps: LineToolsDeps = defaultDeps(),
  ) {
    this.el.hidden = true;
    this.marker.type = this.offer.type = 'button';
    this.marker.textContent = '≠';
    this.marker.setAttribute('aria-expanded', 'false');
    this.pop.hidden = true;
    this.pop.dataset.ownKeys = 'Escape';
    this.literalEl.hidden = true;
    this.offer.hidden = true;
    this.el.append(this.offer, h('div', 'ai-lines-row', this.marker, this.literalEl), this.pop);
    this.marker.addEventListener('click', () => this.togglePop());
    this.literalEl.addEventListener('click', () => this.literalEl.classList.toggle('revealed'));
    this.el.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || this.pop.hidden) return;
      e.preventDefault();
      e.stopPropagation();
      this.closePop();
    });
    this.offer.addEventListener('click', () => void this.download());
    // The literal translation is blurred and revealed with the translation line (its classes follow).
    this.classSync =
      typeof MutationObserver === 'undefined'
        ? undefined
        : new MutationObserver(() => {
            this.literalEl.classList.toggle('clear', host.translation.classList.contains('clear'));
            this.literalEl.classList.toggle('revealed', host.translation.classList.contains('revealed'));
          });
    this.classSync?.observe(host.translation, { attributes: true, attributeFilter: ['class'] });
    this.ready = this.refresh();
    this.retranslate();
  }

  /** Read the settings again (after they change). */
  refresh(): Promise<void> {
    this.ready = this.deps.status().then(
      async (s) => {
        this.machine = Boolean(s.lines?.machine);
        this.machineAi = s.lines?.machineAi !== false;
        this.literalMode = s.lines?.literal ?? 'off';
        this.aiReady = s.enabled && !s.problem;
        this.learnerLang = s.learnerLang ?? '';
        this.browserState = this.machine && this.learnerLang ? await this.deps.browser.state(this.host.lang, this.learnerLang) : 'none';
      },
      () => {
        this.machine = false;
        this.literalMode = 'off';
      },
    );
    return this.ready;
  }

  /** The machine translation shown, if the translation line holds one: 'browser' or 'ai'. */
  get machineShown(): 'browser' | 'ai' | undefined {
    const by = this.host.translation.dataset.machine;
    return by === 'browser' || by === 'ai' ? by : undefined;
  }

  /** The track changed: forget what was asked for it. */
  reset(): void {
    this.generation++;
    this.asked.clear();
    this.literals.clear();
    this.literalAsked.clear();
    this.shown = -1;
    this.clearMachine();
    this.closePop();
    this.el.hidden = true;
  }

  dispose(): void {
    this.classSync?.disconnect();
  }

  retranslate(): void {
    const label = t('aiTools.literal.marker');
    this.marker.setAttribute('aria-label', label);
    this.marker.title = label;
    this.drawOffer();
    if (this.shown >= 0) this.drawLiteral(this.shown);
    const by = this.machineShown;
    if (by) this.labelMachine(by);
  }

  /** A line is showing (called after the overlay drew the line and its translation). */
  async lineShown(index: number, cues: Cue[]): Promise<void> {
    this.cues = cues;
    this.shown = index;
    this.clearMachine();
    this.closePop();
    this.drawLiteral(index);
    await this.ready;
    if (this.shown !== index) return;
    if (this.wantsMachine()) this.machineFor(index);
    else this.drawOffer();
    // With only markers wanted, there is nothing to compare without a translation track.
    if (this.aiReady && (this.literalMode === 'always' || (this.literalMode === 'flags' && this.host.hasTrack()))) void this.literalFor(index);
  }

  // ---------------------------------------------------------------- AI-07

  private wantsMachine(): boolean {
    return this.machine && !this.host.hasTrack() && Boolean(this.learnerLang) && this.learnerLang !== this.host.lang.split('-')[0];
  }

  private titleMap(): Map<string, Machine> {
    const title = this.host.title();
    let map = this.translated.get(title);
    if (!map) this.translated.set(title, (map = new Map()));
    return map;
  }

  private machineFor(index: number): void {
    const cue = this.cues[index];
    if (!cue) return;
    const hit = this.titleMap().get(cue.text);
    if (hit) this.showMachine(index, hit);
    this.drawOffer();
    const ahead: number[] = [];
    for (let i = index; i <= index + AHEAD && i < this.cues.length; i++) if (!this.titleMap().has(this.cues[i]!.text) && !this.asked.has(`${this.host.title()}\u0000${this.cues[i]!.text}`)) ahead.push(i);
    if (!ahead.length) return;
    if (this.browserState === 'available') void this.byBrowser(ahead);
    else if (this.browserState !== 'downloadable' && this.browserState !== 'downloading' && this.machineAi && this.aiReady) void this.byAi(ahead);
  }

  private async byBrowser(indexes: number[]): Promise<void> {
    const generation = this.generation;
    const title = this.host.title();
    for (const i of indexes) {
      const text = this.cues[i]?.text;
      if (!text) continue;
      this.asked.add(`${title}\u0000${text}`);
      const out = await this.deps.browser.translate(this.host.lang, this.learnerLang, text.replace(/\n/g, ' '));
      if (generation !== this.generation) return;
      if (!out) {
        this.asked.delete(`${title}\u0000${text}`);
        continue;
      }
      const value: Machine = { text: out, by: 'browser' };
      this.titleMap().set(text, value);
      if (this.shown === i && this.host.isShown(i)) this.showMachine(i, value);
    }
  }

  private async byAi(indexes: number[]): Promise<void> {
    const generation = this.generation;
    const title = this.host.title();
    indexes.forEach((i) => this.asked.add(`${title}\u0000${this.cues[i]!.text}`));
    const answer = await this.deps
      .translateLines({ type: 'ai:translateLines', lang: this.host.lang, lines: this.context(indexes[0]!, indexes.at(-1)!), targets: indexes, title, urgent: indexes[0] === this.shown })
      .catch(() => undefined);
    if (generation !== this.generation) return;
    if (answer?.state !== 'ok') {
      indexes.forEach((i) => this.asked.delete(`${title}\u0000${this.cues[i]!.text}`));
      return;
    }
    for (const line of answer.lines) {
      const text = this.cues[line.line]?.text;
      if (!text) continue;
      const value: Machine = { text: line.text, by: 'ai' };
      this.titleMap().set(text, value);
      if (this.shown === line.line && this.host.isShown(line.line)) this.showMachine(line.line, value);
    }
  }

  private showMachine(index: number, value: Machine): void {
    if (this.host.hasTrack() || this.shown !== index) return;
    const tr = this.host.translation;
    tr.textContent = value.text;
    tr.lang = this.learnerLang;
    tr.hidden = false;
    tr.dataset.machine = value.by;
    this.labelMachine(value.by);
  }

  private labelMachine(by: 'browser' | 'ai'): void {
    const tr = this.host.translation;
    // Shown before the text by the overlay's style (`::before`), so copying the line or saving it to a card takes the text only.
    tr.dataset.machineLabel = by === 'browser' ? t('aiTools.machine.browser') : t('aiTools.machine.ai');
    tr.title = by === 'browser' ? t('aiTools.machine.browserHint') : t('aiTools.machine.aiHint');
  }

  private clearMachine(): void {
    const tr = this.host.translation;
    if (!tr.dataset.machine) return;
    delete tr.dataset.machine;
    delete tr.dataset.machineLabel;
    tr.removeAttribute('title');
    tr.removeAttribute('lang');
  }

  /** The browser's translator needs a download: offer it (one click; the browser asks for the click). */
  private drawOffer(): void {
    const show = this.wantsMachine() && (this.browserState === 'downloadable' || this.browserState === 'downloading');
    this.offer.hidden = !show;
    if (show && !this.downloading) this.offer.textContent = t('aiTools.machine.offer');
    this.updateHidden();
  }

  private async download(): Promise<void> {
    if (this.downloading) return;
    this.downloading = true;
    this.offer.textContent = t('aiTools.machine.downloading', { share: '0 %' });
    const translator = await this.deps.browser.translator(this.host.lang, this.learnerLang, (loaded) => {
      this.offer.textContent = t('aiTools.machine.downloading', { share: `${Math.round(loaded * 100)} %` });
    });
    this.downloading = false;
    this.browserState = translator ? 'available' : 'unavailable';
    this.drawOffer();
    if (translator && this.shown >= 0) this.machineFor(this.shown);
  }

  // ---------------------------------------------------------------- AI-08

  private async literalFor(index: number): Promise<void> {
    const todo: number[] = [];
    for (let i = index; i <= index + AHEAD && i < this.cues.length; i++) if (!this.literalAsked.has(i)) todo.push(i);
    if (!todo.length) return;
    todo.forEach((i) => this.literalAsked.add(i));
    const generation = this.generation;
    const targets = todo.map((line) => {
      const official = this.host.officialAt(line);
      return { line, ...(official && { official }) };
    });
    const answer = await this.deps
      .literal({ type: 'ai:literal', lang: this.host.lang, lines: this.context(todo[0]!, todo.at(-1)!), targets, urgent: todo[0] === this.shown })
      .catch(() => undefined);
    if (generation !== this.generation) return;
    if (answer?.state !== 'ok') {
      todo.forEach((i) => this.literalAsked.delete(i));
      return;
    }
    for (const line of answer.lines) this.literals.set(line.line, line);
    if (this.literals.has(this.shown)) this.drawLiteral(this.shown);
  }

  private drawLiteral(index: number): void {
    const line = this.literalMode === 'off' ? undefined : this.literals.get(index);
    const departs = Boolean(line?.departs && this.host.officialAt(index));
    this.marker.hidden = !departs;
    const always = this.literalMode === 'always' && Boolean(line);
    this.literalEl.hidden = !always;
    this.literalEl.lang = this.learnerLang;
    this.literalEl.textContent = always ? line!.literal : '';
    this.literalEl.dataset.label = t('aiTools.literal.label');
    this.literalEl.classList.toggle('clear', this.host.translation.classList.contains('clear'));
    if (!this.pop.hidden) this.fillPop(line);
    this.updateHidden();
  }

  private togglePop(): void {
    if (this.pop.hidden) this.openPop();
    else this.closePop();
  }

  private openPop(): void {
    const line = this.literals.get(this.shown);
    if (!line) return;
    this.fillPop(line);
    this.pop.hidden = false;
    this.marker.setAttribute('aria-expanded', 'true');
    this.updateHidden();
  }

  private closePop(): void {
    if (this.pop.hidden) return;
    this.pop.hidden = true;
    this.marker.setAttribute('aria-expanded', 'false');
    if (this.marker.isConnected && !this.marker.hidden) this.marker.focus();
    this.updateHidden();
  }

  private fillPop(line: LiteralLine | undefined): void {
    if (!line) return;
    const said = h('p', undefined, h('span', 'ai-label', t('ai.label')), ' ', t('aiTools.literal.said'), ' ');
    const text = h('span', 'ai-literal-text', line.literal);
    text.lang = this.learnerLang;
    said.append(text);
    const parts: HTMLElement[] = [said];
    if (line.note) parts.push(h('p', 'ai-literal-note', line.note));
    parts.push(h('p', 'ai-literal-hint', t('aiTools.literal.hint')));
    this.pop.replaceChildren(...parts);
  }

  private updateHidden(): void {
    this.el.hidden = this.offer.hidden && this.marker.hidden && this.literalEl.hidden && this.pop.hidden;
  }

  private context(first: number, last: number): AiLine[] {
    const lines: AiLine[] = [];
    for (let i = Math.max(0, first - CONTEXT); i <= last; i++) if (this.cues[i]) lines.push({ index: i, text: this.cues[i]!.text.replace(/\n/g, ' ') });
    return lines;
  }
}

/** The style of AI help's parts in the overlay (machine translation label, ≠ marker, chat, batch panel). */
export { AI_TOOLS_CSS } from './overlay-css.ts';
