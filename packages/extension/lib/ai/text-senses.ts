/**
 * W65 (AI-17): AI help for text that is read, not watched: a chapter in the reader, the bubbles of a
 * manga volume. Its paragraphs (or bubbles) are cut into sentences, and each sentence is to the AI what
 * a subtitle line is: the same requests, estimate, limits, Stop and cache as a video's (batch.ts).
 *
 * Nothing here asks the service while someone reads: only "Prepare with AI help…" does, after showing
 * what it costs. A word looked up afterwards takes its meaning from the answers kept on this device
 * (`cachedOnly`), or shows the dictionary alone, as before.
 */
import type { Token } from '@mitaii/engine/view';
import { AiLookahead } from '../ai-lookahead.ts';
import type { MineRequest } from '../cards.ts';
import { sentenceAround } from '../reader/words.ts';
import { send } from '../protocol.ts';
import { buildJobs } from './batch.ts';
import { callAi } from './client.ts';
import type { BatchJob, SenseChoice } from './types.ts';

export interface TextLine {
  /** The sentence as it is sent, on one line. */
  text: string;
  /** Index of its first token in the paragraph. */
  first: number;
  /** Its tokens, the words' places counted from `first`. */
  tokens: Token[];
}

/** A paragraph's sentences that hold words, with their tokens. */
export function textLines(text: string, tokens: readonly Token[]): TextLine[] {
  const out: TextLine[] = [];
  for (let i = 0; i < tokens.length; ) {
    if (!tokens[i]!.isWord) {
      i++;
      continue;
    }
    const [from, to] = sentenceAround(text, tokens[i]!.start, tokens[i]!.end);
    let end = i + 1;
    while (end < tokens.length && tokens[end]!.start < to) end++;
    out.push({ text: text.slice(from, to).replace(/\s+/g, ' ').trim(), first: i, tokens: tokens.slice(i, end) });
    i = end;
  }
  return out;
}

/** A card of a word whose meaning was prepared has that meaning, and notes whose choice it was (AI-10). */
export function aiPickOf(choice: SenseChoice | null | undefined): Pick<MineRequest, 'entryId' | 'sense' | 'aiPick'> {
  return choice ? { entryId: choice.entryId, sense: choice.sense, aiPick: { entryId: choice.entryId, sense: choice.sense, ...(choice.provider && { provider: choice.provider }), ...(choice.model && { model: choice.model }) } } : {};
}

export interface TextSensesDeps {
  /** Dictionary words worth asking about, of these lines. */
  targets: AiLookahead['targetsFor'];
  call: typeof callAi;
}

/** The jobs that prepare these paragraphs, in order. */
export async function textJobs(lang: string, paragraphs: readonly { text: string; tokens: readonly Token[] }[], targets: TextSensesDeps['targets']): Promise<BatchJob[]> {
  const lines = paragraphs.flatMap((p) => textLines(p.text, p.tokens));
  const tokens = lines.map((l) => l.tokens);
  return buildJobs({ lang, texts: lines.map((l) => l.text), senses: async (indexes) => (await targets(indexes, tokens)) ?? [] });
}

/** The meanings prepared before, for the word popup of the reader and the manga page. */
export class PreparedSenses {
  private readonly deps: TextSensesDeps;
  private readonly lines = new Map<string, Promise<Map<number, SenseChoice>>>();

  constructor(
    private readonly lang: string,
    deps?: Partial<TextSensesDeps>,
  ) {
    const ahead = deps?.targets ? undefined : new AiLookahead(lang, () => {});
    this.deps = { targets: deps?.targets ?? ((i, t) => ahead!.targetsFor(i, t)), call: deps?.call ?? callAi };
  }

  jobs(paragraphs: readonly { text: string; tokens: readonly Token[] }[]): Promise<BatchJob[]> {
    return textJobs(this.lang, paragraphs, this.deps.targets);
  }

  /** Looks the answers up again (after preparing, or when AI help was switched on or off). */
  forget(): void {
    this.lines.clear();
  }

  /** The meaning kept for a word of a paragraph, if its sentence was prepared. Never sends anything out. */
  async choice(text: string, tokens: readonly Token[], token: number): Promise<SenseChoice | undefined> {
    const line = textLines(text, tokens).find((l) => token >= l.first && token < l.first + l.tokens.length);
    if (!line) return undefined;
    const key = `${line.first}\n${line.text}`;
    let known = this.lines.get(key);
    if (!known) {
      known = this.load(line);
      this.lines.set(key, known);
      known.catch(() => this.lines.delete(key));
    }
    return (await known.catch(() => undefined))?.get(token - line.first);
  }

  private async load(line: TextLine): Promise<Map<number, SenseChoice>> {
    const targets = await this.deps.targets([0], [line.tokens]);
    if (!targets?.length) return new Map();
    const answer = await this.deps.call({ type: 'ai:senses', lang: this.lang, lines: [{ index: 0, text: line.text }], targets, cachedOnly: true });
    return new Map(answer.state === 'ok' ? answer.lines.flatMap((l) => l.choices.map((c) => [c.token, c] as const)) : []);
  }
}

/** Characters analysed at once. */
const ANALYSE_CHARS = 4000;

/** Splits paragraphs into words, a few thousand characters at a time. */
export async function analysed(lang: string, texts: readonly string[], signal?: AbortSignal): Promise<{ text: string; tokens: Token[] }[]> {
  const out: { text: string; tokens: Token[] }[] = [];
  for (let i = 0; i < texts.length; ) {
    signal?.throwIfAborted();
    const some: string[] = [];
    for (let chars = 0; i < texts.length && (!some.length || chars + texts[i]!.length <= ANALYSE_CHARS); i++) {
      some.push(texts[i]!);
      chars += texts[i]!.length;
    }
    const { lines } = await send({ type: 'analyze', lang, lines: some });
    some.forEach((text, k) => out.push({ text, tokens: lines[k] ?? [] }));
  }
  return out;
}
