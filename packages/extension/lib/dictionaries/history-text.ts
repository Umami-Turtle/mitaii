/**
 * W45 (DICT-16): the sentence a word on a web page sits in, for the lookup history. Page lookup reads a
 * whole paragraph around the pointer; the history keeps only the sentence, at most `max` characters.
 */
const END = /[.!?。！？…]["'”’」』)）]*\s*|\n+/g;

export function sentenceAround(text: string, offset: number, max = 240): string {
  let start = 0;
  let end = text.length;
  END.lastIndex = 0;
  for (let m = END.exec(text); m; m = END.exec(text)) {
    const stop = m.index + m[0].length;
    if (stop <= offset) start = stop;
    else {
      end = m.index + m[0].trimEnd().length;
      break;
    }
    if (m[0].length === 0) END.lastIndex++;
  }
  let sentence = text.slice(start, end).replace(/\s+/g, ' ').trim();
  if (sentence.length > max) {
    const at = Math.max(0, Math.min(offset - start - Math.floor(max / 2), sentence.length - max));
    sentence = `${at > 0 ? '…' : ''}${sentence.slice(at, at + max).trim()}${at + max < sentence.length ? '…' : ''}`;
  }
  return sentence;
}
