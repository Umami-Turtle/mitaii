/**
 * AI help in the overlay (AI-01, AI-02): the meaning of each word chosen for its sentence,
 * prepared for the next few lines ahead of playback, and "explain this line". Nothing is
 * asked while AI help is off (the default). Spoiler rule: requests carry only the lines up
 * to the one asked about; the background enforces it again (lib/ai/prompt.ts).
 */
import type { Cue, Entry, Token } from '@mitaii/engine/view';
import { callAi } from './ai/client.ts';
import type { AiLine, ExplainResponse, SenseChoice, SenseTarget } from './ai/types.ts';
import { send } from './protocol.ts';

/** Lines prepared ahead of the one showing. */
const AHEAD = 6;
/** Lines of context before the one asked about. */
const CONTEXT = 4;
/** Words worth asking about: those with more than one possible meaning. */
const ASK_MIN_SENSES = 2;

export class AiLookahead {
  private enabled = false;
  private precompute = false;
  private readonly entries = new Map<number, Entry>();
  private readonly choices = new Map<number, Map<number, SenseChoice>>();
  private readonly asked = new Set<number>();
  private ready: Promise<void>;

  constructor(
    private readonly lang: string,
    private readonly onChoices: (line: number) => void,
  ) {
    this.ready = this.refresh();
  }

  /** Read whether AI help is on (again, after the settings change). */
  refresh(): Promise<void> {
    this.ready = callAi({ type: 'ai:status' }).then(
      (status) => {
        this.enabled = Boolean(status?.enabled && !status.problem);
        this.precompute = this.enabled && Boolean(status?.precompute);
      },
      () => {
        this.enabled = false;
      },
    );
    return this.ready;
  }

  get on(): boolean {
    return this.enabled;
  }

  /** The model's choice for a word of a line, once known. */
  choice(line: number, token: number): SenseChoice | undefined {
    return this.choices.get(line)?.get(token);
  }

  /** Forget everything when the track changes. */
  reset(): void {
    this.choices.clear();
    this.asked.clear();
  }

  /** A line is showing: make sure it is answered first, and prepare the next few. */
  async lineShown(index: number, cues: Cue[], tokens: (Token[] | undefined)[]): Promise<void> {
    await this.ready;
    if (!this.enabled) return;
    await this.ask([index], cues, tokens, true);
    if (!this.precompute) return;
    const ahead: number[] = [];
    for (let i = index + 1; i <= index + AHEAD && i < cues.length; i++) if (tokens[i]) ahead.push(i);
    if (ahead.length) await this.ask(ahead, cues, tokens, false);
  }

  /** `phrase` (W44, SUB-17): words of the line the learner picked; the answer's first note is about them. */
  async explain(index: number, cues: Cue[], phrase?: string): Promise<ExplainResponse> {
    await this.ready;
    return callAi({ type: 'ai:explain', lang: this.lang, lines: this.context(index, index, cues), line: index, ...(phrase && { phrase }) });
  }

  private context(first: number, last: number, cues: Cue[]): AiLine[] {
    const lines: AiLine[] = [];
    for (let i = Math.max(0, first - CONTEXT); i <= last; i++) if (cues[i]) lines.push({ index: i, text: cues[i]!.text.replace(/\n/g, ' ') });
    return lines;
  }

  /**
   * The words of these lines worth asking about, with their dictionary meanings (W58: also for preparing
   * a whole video, AI-14). Undefined when the dictionary could not be read.
   */
  async targetsFor(indexes: number[], tokens: (Token[] | undefined)[]): Promise<SenseTarget[] | undefined> {
    const ids = new Set<number>();
    for (const i of indexes) for (const t of tokens[i] ?? []) if (t.isWord) for (const id of t.entryIds?.slice(0, 4) ?? []) if (!this.entries.has(id)) ids.add(id);
    if (ids.size) {
      try {
        for (const e of await send({ type: 'entries', lang: this.lang, ids: [...ids] })) this.entries.set(e.id, e);
      } catch {
        return undefined;
      }
    }
    const targets: SenseTarget[] = [];
    for (const i of indexes) {
      if (!tokens[i]) continue;
      const words = tokens[i]!.flatMap((t, token) => {
        if (!t.isWord) return [];
        const candidates = (t.entryIds?.slice(0, 4) ?? []).flatMap((id) => {
          const e = this.entries.get(id);
          return e ? e.senses.map((s, sense) => ({ entryId: e.id, sense, gloss: s.glosses.join('; '), pos: e.pos })) : [];
        });
        return candidates.length >= ASK_MIN_SENSES ? [{ token, text: t.text, lemma: t.lemma, candidates }] : [];
      });
      if (words.length) targets.push({ line: i, words });
    }
    return targets;
  }

  /** W58 (AI-06): the line and the few before it, as sent with a question about it. */
  linesFor(index: number, cues: Cue[]): AiLine[] {
    return this.context(index, index, cues);
  }

  private async ask(indexes: number[], cues: Cue[], tokens: (Token[] | undefined)[], urgent: boolean): Promise<void> {
    const todo = indexes.filter((i) => !this.asked.has(i) && tokens[i]);
    if (!todo.length) return;
    todo.forEach((i) => this.asked.add(i));
    const targets = await this.targetsFor(todo, tokens);
    if (!targets) {
      todo.forEach((i) => this.asked.delete(i));
      return;
    }
    if (!targets.length) return;
    const answer = await callAi({ type: 'ai:senses', lang: this.lang, lines: this.context(Math.min(...todo), Math.max(...todo), cues), targets, urgent }).catch(() => undefined);
    if (answer?.state !== 'ok') {
      todo.forEach((i) => this.asked.delete(i));
      return;
    }
    for (const line of answer.lines) {
      if (!line.choices.length) {
        if (line.missing) this.asked.delete(line.line);
        continue;
      }
      this.choices.set(line.line, new Map(line.choices.map((c) => [c.token, c])));
      this.onChoices(line.line);
    }
  }
}
