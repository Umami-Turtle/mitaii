/** W34: cleanup options (SUB-72) and bilingual files (ACQ-29) through WebAssembly, on real-shaped files. */
import { beforeAll, describe, expect, it } from 'vitest';
import { cleanupCues, parseSubtitles, splitBilingual } from '../src/index';
import { startEngine } from './helpers';

beforeAll(startEngine);

/** The shape of an SDH file for the hard of hearing, as Netflix and OpenSubtitles serve them. */
const SDH = `1
00:00:01,000 --> 00:00:02,500
[Tür knallt]

2
00:00:03,000 --> 00:00:05,000
MARIA: Wer ist da?

3
00:00:05,500 --> 00:00:07,000
- (keucht)
- Ich bin's nur.

4
00:00:08,000 --> 00:00:10,000
♪ Alle meine Entchen ♪
`;

/** An OpenSubtitles `ze` file: Chinese over English in each cue. */
const ZE = `1
00:00:01,000 --> 00:00:03,000
你好，你叫什么名字？
Hello, what's your name?

2
00:00:03,500 --> 00:00:05,000
我叫李雷。
I'm Li Lei.

3
00:00:05,200 --> 00:00:07,000
去NASA上班。
To work at NASA.

4
00:00:07,200 --> 00:00:09,000
明天见！
See you tomorrow!
`;

describe('cleanup', () => {
  it('leaves out what each option names and keeps the rest of the file', () => {
    const cues = parseSubtitles(SDH, 'x.srt').cues;
    const clean = cleanupCues(cues, { hearingImpaired: true, speakers: true, music: true });
    expect(clean.map((c) => c.text)).toEqual(['Wer ist da?', "Ich bin's nur.", 'Alle meine Entchen']);
    expect(clean[0]!.startMs).toBe(3000);
    expect(cleanupCues(cues, {})).toEqual(cues);
    expect(cleanupCues(cues, { music: true }).map((c) => c.text)).toContain('[Tür knallt]');
    expect(cues[0]!.text).toBe('[Tür knallt]');
  });
});

describe('bilingual files', () => {
  it('splits Chinese and English by script', () => {
    const split = splitBilingual(parseSubtitles(ZE, 'x.srt').cues);
    expect(split?.parts[0].lang).toBe('zh');
    expect(split?.parts[0].cues.map((c) => c.text)).toEqual(['你好，你叫什么名字？', '我叫李雷。', '去NASA上班。', '明天见！']);
    expect(split?.parts[1].script).toBe('latin');
    expect(split?.parts[1].cues[3]!.text).toBe('See you tomorrow!');
  });

  it('leaves a file in one language alone', () => {
    expect(splitBilingual(parseSubtitles(SDH, 'x.srt').cues)).toBeNull();
  });
});
