/** SRS-32: choosing example sentences (scripts/examples.ts); pure, tested in examples-pick.test.ts. */

export interface Candidate {
  id: string;
  text: string;
  owner: string;
  words: { key: string; rank: number; start: number; end: number }[];
  /** Written by someone whose first language it is. */
  native: boolean;
  /** Has a recording whose licence lets it be passed on. */
  audio: boolean;
  /** Chinese written in traditional characters: taken only where no simplified sentence fits, as the pack's words are simplified. */
  traditional?: boolean;
}

export interface Example {
  id: string;
  marks: [number, number][];
}

/** One spelling of spaces; no-break spaces (French punctuation) stay a space. */
export const cleanSentence = (text: string) => text.normalize('NFC').replace(/[\s\u00a0\u202f\u200b]+/g, ' ').trim();

/** Tatoeba's stock names: a third of its sentences are about Tom and Mary. */
const NAMES = /\b(Tom|Toms|Thomas|Mary|Marys|Maria|Marias|Marie|John|Johns|Bob|Bill|Jim|Jack|Sami|Layla|Ziri|Yanni|Skura|Mennad|Boston|Ken|Kens|Emi|Kate|Mike|Lucy|Nancy|Alice|Linda|Jane|Betty|Muiriel|Taro|Yumi|Том\p{L}*|Мэри|Мери|Мария|Марии|Марию|Сами|Лейла)\b|Том[аеуом]*(?!\p{L})|Мэри|トム|メアリー|メアリ|汤姆|湯姆|玛丽|瑪麗|玛莉|톰|메리|توم|ماري|سامي|ليلى|ทอม|แมรี่|แมรี/u;

/** Not what a beginner's card should say: violence, death, sex, drugs, insults, religion and politics. Checked in the sentence and in its English. */
const UNKIND: Record<string, RegExp> = {
  eng: /\b(kill\w*|murder\w*|dead|die|dies|died|dying|death|suicid\w*|corpse|blood\w*|shoot|shot|gun|guns|bomb\w*|war|wars|weapon\w*|rape\w*|sex\w*|naked|nude|breast\w*|penis|vagina|prostitut\w*|whore|slut|bitch|fuck\w*|shit\w*|damn|ass|asshole|bastard|idiot\w*|stupid|fool\w*|moron|ugly|fat|hate|hates|hated|drunk\w*|beer|wine|alcohol\w*|drug|drugs|cigarette\w*|smok\w*|cancer|hitler|nazi\w*|jew\w*|muslim\w*|islam\w*|christian\w*|god|allah|jesus|devil|hell|gay|lesbian\w*|racis\w*|slave\w*|terror\w*|putin|trump|obama|israel\w*|palestin\w*|execut\w*|tortur\w*|hang himself|beat (him|her|me)|crazy|lover|kiss\w*|divorc\w*|poison\w*|prison|jail|thief|steal|stole)\b/i,
  deu: /\b(töt\w*|Mord\w*|Mörder\w*|tot|tote\w*|sterb\w*|starb\w*|gestorben|Tod|Leiche\w*|Blut|Krieg\w*|Waffe\w*|Sex\w*|nackt\w*|Nazi\w*|Hitler\w*|Jude\w*|Gott|Teufel|Hölle|Idiot\w*|dumm\w*|Scheiß\w*|hass\w*|betrunken\w*)\b/i,
};

export function isUnkind(iso: string, text: string): boolean {
  return (UNKIND[iso]?.test(text) ?? false) || NAMES.test(text);
}

/** The length, in words, a beginner's example reads best at. */
const IDEAL: Record<string, number> = { ja: 6, zh: 6, th: 6, ko: 4 };

/** How hard the rest of the sentence is for someone learning `key`; lower is better. */
export function cost(lang: string, c: Candidate, key: string, rank: number): number {
  let hardest = 0;
  let sum = 0;
  let n = 0;
  for (const w of c.words) {
    if (w.key === key) continue;
    hardest = Math.max(hardest, w.rank);
    sum += Math.log2(w.rank + 8);
    n++;
  }
  const other = n ? sum / n : 0;
  // A companion word rarer than the word itself is one more thing to learn.
  const beyond = Math.max(0, Math.log2((hardest + 50) / (Math.max(rank, 300) + 50)));
  return other + 2 * beyond + 0.6 * Math.abs(c.words.length - (IDEAL[lang] ?? 5)) + (c.native ? 0 : 1.5) - (c.audio ? 1.5 : 0) + (c.traditional ? 4 : 0) + (/[?？!！]$/.test(c.text) ? 0.3 : 0);
}

/**
 * Up to `perWord` sentences for each word, best first. A sentence serves at most three words, and a
 * word's second sentence is not nearly its first one again.
 */
export function pickExamples(lang: string, words: readonly { key: string; rank: number }[], candidates: readonly Candidate[], perWord: number): Map<string, Example[]> {
  const byWord = new Map<string, Candidate[]>(words.map((w) => [w.key, []]));
  for (const c of candidates) for (const key of new Set(c.words.map((w) => w.key))) byWord.get(key)?.push(c);
  const uses = new Map<string, number>();
  const out = new Map<string, Example[]>();
  for (const { key, rank } of words) {
    const list = byWord.get(key)!.map((c) => ({ c, cost: cost(lang, c, key, rank) + 0.8 * (uses.get(c.id) ?? 0) }));
    list.sort((a, b) => a.cost - b.cost || Number(a.c.id) - Number(b.c.id));
    const taken: Candidate[] = [];
    for (const { c } of list) {
      if (taken.length >= perWord) break;
      if ((uses.get(c.id) ?? 0) >= 3 || taken.some((t) => alike(t, c))) continue;
      taken.push(c);
      uses.set(c.id, (uses.get(c.id) ?? 0) + 1);
    }
    if (taken.length) out.set(key, taken.map((c) => ({ id: c.id, marks: c.words.filter((w) => w.key === key).map((w): [number, number] => [w.start, w.end]) })));
  }
  return out;
}

/** Two sentences that share more than half of their words: "Das ist ein Haus." and "Das ist mein Haus." */
export function alike(a: Candidate, b: Candidate): boolean {
  const of = new Set(a.words.map((w) => w.key));
  const other = new Set(b.words.map((w) => w.key));
  let shared = 0;
  for (const k of other) if (of.has(k)) shared++;
  return shared > Math.min(of.size, other.size) * 0.6;
}
