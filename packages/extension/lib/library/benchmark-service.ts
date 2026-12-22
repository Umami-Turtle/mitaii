/**
 * W73 (DISC-12), background side: chooses the lines of the monthly listening check and scores it.
 *
 * Lines whose sound was kept (cards, saved lines) come first, then lines of episodes watched, which a
 * computer voice reads, when the page says there is one. One line per title in turn, at random, 4 to 14
 * words long, with two words in the dictionary that carry meaning and are not among the very commonest.
 */
import { momentMedia } from '../capture/moments.ts';
import { sceneAudio } from '../capture/store.ts';
import { recordsOf } from '../knowledge/progress.ts';
import { entriesById } from '../languages.ts';
import { packWords } from '../onboarding/packs.ts';
import { seededRandom } from '../onboarding/vocab-test.ts';
import { gist, guessCandidates, shortMeaning, type GuessWord } from '../review/guess.ts';
import { addResult, BENCH_LINES, loadResults, MIN_BENCH_LINES, scoreOf, viewOf, type BenchLine, type BenchQuestion, type BenchResult, type BenchSet, type BenchView } from './benchmark.ts';
import { recordLookup } from './catalog.ts';
import { analyzeWithClasses, drillLines, type DrillLine } from './service.ts';
import { allIndexes, getRow, putRow } from './store.ts';

const primary = (lang: string) => lang.toLowerCase().split(/[-_]/)[0]!;
/** Words that say what a line is about. */
const CONTENT = /^(noun|verb|adj|adv)/;
/** Words this common ("be", "have", "do") say little about a line. **Assumed.** */
const TOO_COMMON = 100;
const WORDS: [number, number] = [4, 14];
/** Lines analysed to find ten that fit. */
const TRIED = 80;

function shuffle<T>(list: readonly T[], random: () => number): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/** One of each title in turn. */
function inTurns(lines: readonly DrillLine[]): DrillLine[] {
  const byTitle = new Map<string, DrillLine[]>();
  for (const l of lines) (byTitle.get(l.title) ?? byTitle.set(l.title, []).get(l.title)!).push(l);
  const out: DrillLine[] = [];
  for (let i = 0; out.length < lines.length; i++) for (const list of byTitle.values()) if (list[i]) out.push(list[i]!);
  return out;
}

/** Lines that could be asked, those with their own sound first. */
async function candidates(lang: string, voice: boolean, random: () => number): Promise<DrillLine[]> {
  const kept = (await drillLines(lang, 400)).filter((l, i, all) => all.findIndex((x) => x.text === l.text) === i);
  const spoken: DrillLine[] = [];
  if (voice) {
    for (const index of await allIndexes(lang)) {
      if (index.kind !== 'episode') continue;
      for (const u of shuffle(index.units, random).slice(0, 40)) spoken.push({ id: `text:${index.id}:${u.at}`, kind: 'voice', text: u.text.replace(/\s*\n\s*/g, ' ').trim(), marks: [], title: index.title, at: index.at });
    }
  }
  const fits = (l: DrillLine) => l.text.length >= 6 && l.text.length <= 120;
  return [...inTurns(shuffle(kept.filter(fits), random)), ...inTurns(shuffle(spoken.filter(fits), random))];
}

export async function makeBenchSet(value: string, voice: boolean, now = Date.now()): Promise<BenchSet | undefined> {
  const lang = primary(value);
  const random = seededRandom(now % 2 ** 31);
  const seen = new Set<string>();
  const tried = (await candidates(lang, voice, random)).filter((l) => !seen.has(l.text) && seen.add(l.text)).slice(0, TRIED);
  const pool: readonly GuessWord[] = (await packWords(lang).catch(() => undefined))?.words ?? [];
  if (tried.length < MIN_BENCH_LINES || !pool.length) return undefined;
  const { tokens, classes } = await analyzeWithClasses(lang, tried.map((l) => l.text));
  const ranks = new Map(pool.map((w) => [w.id, w.rank]));
  const lines: BenchLine[] = [];
  const asked = new Set<string>();
  for (const [i, line] of tried.entries()) {
    if (lines.length >= BENCH_LINES) break;
    const words = (tokens[i] ?? []).filter((t, j) => t.isWord && t.itemKey && !classes?.[i]?.[j]);
    if (words.length < WORDS[0] || words.length > WORDS[1]) continue;
    const meant = words.filter((t) => t.gloss && t.pos && CONTENT.test(t.pos) && !asked.has(t.itemKey!) && (ranks.get(t.entryIds?.[0] ?? -1) ?? Infinity) > TOO_COMMON);
    // Two words of the line whose meanings have nothing in common.
    const right: { text: string; gist: Set<string>; key: string }[] = [];
    for (const t of shuffle(meant, random)) {
      const g = gist(t.gloss!);
      if (right.length < 2 && g.size && !right.some((r) => overlap(r.gist, g))) right.push({ text: shortMeaning(t.gloss!), gist: g, key: t.itemKey! });
    }
    if (right.length < 2) continue;
    // Two wrong ones, each like one of the right ones in kind and frequency, and like nothing in the line.
    const there = words.flatMap((t) => (t.gloss ? [gist(t.gloss)] : []));
    const wrong: { text: string; gist: Set<string> }[] = [];
    for (const r of right) {
      const token = words.find((t) => t.itemKey === r.key)!;
      const near = guessCandidates({ key: r.key, headword: token.lemma ?? token.text, pos: token.pos, rank: ranks.get(token.entryIds?.[0] ?? -1) }, pool, random);
      const entries = new Map((await entriesById(lang, near.map((c) => c.id)).catch(() => [])).map((e) => [e.id, e]));
      for (const c of near) {
        const gloss = entries.get(c.id)?.senses[0]?.glosses.join('; ');
        const g = gist(gloss ?? '');
        if (!gloss || !g.size || [...there, ...wrong.map((w) => w.gist)].some((x) => overlap(x, g))) continue;
        wrong.push({ text: shortMeaning(gloss), gist: g });
        break;
      }
    }
    if (wrong.length < 2) continue;
    const clip = line.sceneId ? await sceneAudio(line.sceneId).catch(() => undefined) : line.lineId ? (await momentMedia(line.lineId).catch(() => ({}) as { audio?: undefined })).audio : undefined;
    if (!clip && !voice) continue;
    for (const r of right) asked.add(r.key);
    lines.push({ text: line.text, title: line.title, ...(clip && { clip }), options: shuffle([...right.map((r) => ({ text: r.text, there: true })), ...wrong.map((w) => ({ text: w.text, there: false }))], random), keys: words.map((t) => t.itemKey!) });
  }
  return lines.length >= MIN_BENCH_LINES ? { id: lang, made: now, lines } : undefined;
}

const overlap = (a: ReadonlySet<string>, b: ReadonlySet<string>) => [...a].some((x) => b.has(x));

export async function benchView(value: string, voice: boolean, now = Date.now()): Promise<BenchView> {
  const lang = primary(value);
  const [set, results] = await Promise.all([getRow<BenchSet>('benchmark', lang), loadResults(lang)]);
  let enough = Boolean(set);
  if (!enough) enough = (await candidates(lang, voice, Math.random)).length >= MIN_BENCH_LINES * 2;
  return viewOf(results, set?.made, enough, now);
}

/** The questions, the same lines as last time unless `fresh`; null when there are not enough lines. */
export async function startBench(value: string, voice: boolean, fresh = false): Promise<{ set: number; questions: BenchQuestion[] } | null> {
  const lang = primary(value);
  let set = fresh ? undefined : await getRow<BenchSet>('benchmark', lang);
  if (!set) {
    set = await makeBenchSet(lang, voice);
    if (!set) return null;
    await putRow('benchmark', set);
  }
  return { set: set.made, questions: set.lines.map((l) => ({ text: l.text, ...(l.clip && { clip: l.clip }), options: l.options.map((o) => o.text) })) };
}

/** Scores the ticks and keeps the result; null when the lines were changed meanwhile. */
export async function finishBench(value: string, made: number, ticks: number[][], now = Date.now()): Promise<BenchResult | null> {
  const lang = primary(value);
  const set = await getRow<BenchSet>('benchmark', lang);
  if (!set || set.made !== made) return null;
  const recordOf = recordLookup(await recordsOf(lang));
  const keys = set.lines.flatMap((l) => l.keys);
  const known = keys.length ? keys.filter((k) => recordOf(k)?.state === 'known').length / keys.length : 0;
  const result: BenchResult = { at: now, set: made, score: scoreOf(set.lines, ticks), known, lines: set.lines.length };
  await addResult(lang, result);
  return result;
}
