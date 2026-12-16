// The burned-in subtitle fixtures of the reading-from-the-picture checks (ocr.mjs, ocr-frames.mjs):
// lines burned into a moving, noisy picture with ffmpeg and libass in Noto Sans CJK, white with a
// black outline, as most hard subs are. One video per language, `<lang>-burned.mp4` in `<site>/cdn`.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { CHINESE_LINES, cueStart, GERMAN_LINES, LANG_JA_LINES } from './site.mjs';

export const LINE_MS = 3500;
export const SECONDS = 26;

export const FIXTURE_LINES = {
  de: GERMAN_LINES.slice(0, 6),
  zh: [...CHINESE_LINES, '你今天怎么来得这么早？', '别担心，一切都会好起来的。', '我们明天一起去看电影吧。'],
  ja: [...LANG_JA_LINES, '明日は雨が降るかもしれません。', 'この本はとても面白かったです。', 'すみません、駅はどこですか？'],
};

/** The font family drawn for each language (the Japanese forms of shared characters for ja). */
const FONT = { de: 'Noto Sans CJK SC', zh: 'Noto Sans CJK SC', ja: 'Noto Sans CJK JP' };

/** Whether a language's lines are written with spaces between words (compared with them). */
export const SPACED = (lang) => !['zh', 'ja'].includes(lang);

export function fontFile() {
  try {
    return execFileSync('fc-match', ['-f', '%{file}', 'Noto Sans CJK SC'], { encoding: 'utf8' }).trim();
  } catch {
    return '';
  }
}

const assTime = (ms) => { const s = ms / 1000; return `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${(s % 60).toFixed(2).padStart(5, '0')}`; };

export const ass = (lines, font = FONT.zh) => `[Script Info]\nScriptType: v4.00+\nPlayResX: 960\nPlayResY: 540\n\n[V4+ Styles]\n`
  + 'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n'
  + `Style: Default,${font},36,&H00FFFFFF,&H000000FF,&H00000000,&H64000000,0,0,0,0,100,100,0,0,1,2.5,0,2,20,20,30,1\n\n[Events]\n`
  + 'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n'
  + lines.map((text, i) => `Dialogue: 0,${assTime(cueStart(i))},${assTime(cueStart(i) + LINE_MS)},Default,,0,0,0,,${text}`).join('\n') + '\n';

/** Burns `lines` into `<dir>/<name>.mp4` (and leaves the .ass next to it). */
export function burn(dir, name, lines, font = FONT.zh) {
  const file = fontFile();
  if (!/NotoSansCJK/i.test(file)) throw new Error(`Noto Sans CJK is needed to draw the lines (fc-match gave "${file}")`);
  const sub = path.join(dir, `${name}.ass`);
  fs.writeFileSync(sub, ass(lines, font));
  const run = (args) => {
    try {
      execFileSync('ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'] });
    } catch (error) {
      // Say why (a signal when the system ran out of memory, else ffmpeg's own message).
      throw new Error(`ffmpeg could not make ${name}.mp4: ${error.signal ? `stopped by ${error.signal}` : `${error.stderr ?? ''}`.trim() || error.message}`);
    }
  };
  run(['-y', '-loglevel', 'error',
    '-f', 'lavfi', '-i', `gradients=s=960x540:r=25:speed=0.012:c0=0x2a4a6a:c1=0xb07a4a:c2=0x30502a:c3=0x806090:d=${SECONDS}`,
    '-f', 'lavfi', '-i', `anullsrc=r=48000:cl=mono:d=${SECONDS}`,
    '-vf', `noise=alls=10:allf=t,subtitles=${sub}:fontsdir=${path.dirname(file)}`,
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', '-movflags', '+faststart', path.join(dir, `${name}.mp4`)]);
}

/** The fixture videos of these languages in `<siteDir>/cdn`. */
export function burnFixtures(siteDir, langs = ['de', 'zh']) {
  const cdn = path.join(siteDir, 'cdn');
  fs.mkdirSync(cdn, { recursive: true });
  for (const lang of langs) burn(cdn, `${lang}-burned`, FIXTURE_LINES[lang], FONT[lang]);
  return cdn;
}
