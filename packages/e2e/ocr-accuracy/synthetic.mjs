// Makes the synthetic part of the reading-accuracy benchmark (W27's test set, kept by W40): the
// known lines of lines/synthetic.json burned with libass (ffmpeg's `ass` filter) into a background
// video in six styles (white or yellow with an outline, small, large bold, shadow only, an opaque box),
// then one band per line, cut as the sampler cuts it (bottom 40 %, 960 px wide), into
// target/ocr-accuracy/bands/synth-<lang>/<t>.png.
//
// The background used for the published numbers is the first 180 s of Tears of Steel (Blender
// Foundation, CC BY 3.0, https://commons.wikimedia.org/wiki/File:Tears_of_Steel_1080p.webm), scaled
// to 1280×720:
//   ffmpeg -i Tears_of_Steel_1080p.webm -t 180 -vf scale=1280:720 -an -c:v libx264 -crf 18 target/ocr-accuracy/tos.mp4
//
//   node packages/e2e/ocr-accuracy/synthetic.mjs [--background target/ocr-accuracy/tos.mp4]
// Needs ffmpeg with libass, and the Noto Sans and Noto Sans CJK fonts.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../../..');
const OUT = process.env.OCR_ACCURACY_DIR ?? path.join(ROOT, 'target/ocr-accuracy');
const args = process.argv.slice(2);
const flag = (name, fallback) => { const i = args.indexOf(`--${name}`); return i < 0 ? fallback : args[i + 1]; };
const background = flag('background', path.join(OUT, 'tos.mp4'));
if (!fs.existsSync(background)) {
  console.error(`No background video at ${background}: see the top of this file for how to make it from Tears of Steel.`);
  process.exit(2);
}

const FONTS = { 'zh-Hans': 'Noto Sans CJK SC', 'zh-Hant': 'Noto Sans CJK TC', ja: 'Noto Sans CJK JP', de: 'Noto Sans' };
// name: Fontsize, Primary, Outline colour, Back colour, Bold, BorderStyle, Outline, Shadow, MarginV
const STYLES = {
  white: [46, '&H00FFFFFF', '&H00000000', '&H80000000', 0, 1, 2.5, 0, 36],
  yellow: [46, '&H0000FFFF', '&H00000000', '&H80000000', 0, 1, 2.5, 0, 36],
  small: [28, '&H00FFFFFF', '&H00000000', '&H80000000', 0, 1, 1.5, 1, 24],
  large: [64, '&H00FFFFFF', '&H00202020', '&H80000000', 1, 1, 3, 0, 40],
  shadow: [44, '&H00F0F0F0', '&H00000000', '&HA0000000', 0, 1, 0, 2.5, 36],
  box: [42, '&H00FFFFFF', '&H00000000', '&H60000000', 0, 3, 6, 0, 30],
};
const ts = (t) => `${Math.floor(t / 3600)}:${String(Math.floor((t % 3600) / 60)).padStart(2, '0')}:${(t % 60).toFixed(2).padStart(5, '0')}`;

function ass(lang, cues) {
  const font = FONTS[lang];
  const head = ['[Script Info]', 'ScriptType: v4.00+', 'PlayResX: 1280', 'PlayResY: 720', 'WrapStyle: 2', '', '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding'];
  for (const [name, [size, prim, outl, back, bold, bs, ol, sh, mv]] of Object.entries(STYLES)) {
    head.push(`Style: ${name},${font},${size},${prim},&H000000FF,${outl},${back},${bold ? -1 : 0},0,0,0,100,100,0,0,${bs},${ol},${sh},2,40,40,${mv},1`);
  }
  head.push('', '[Events]', 'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text');
  for (const c of cues) {
    // A bilingual cue: the translation under the line, smaller, in one event (as fansubs do).
    const text = c.other ? `${c.text}\\N{\\fnNoto Sans\\fs30}${c.other}` : c.text.split('\n').join('\\N');
    head.push(`Dialogue: 0,${ts(c.start)},${ts(c.end)},${c.style},,0,0,0,,${text}`);
  }
  return `${head.join('\n')}\n`;
}

const lines = JSON.parse(fs.readFileSync(path.join(HERE, 'lines', 'synthetic.json'), 'utf8'));
const work = path.join(OUT, 'synthetic');
fs.mkdirSync(work, { recursive: true });
for (const lang of Object.keys(FONTS)) {
  const source = `synth-${lang}`;
  const cues = lines.filter((l) => l.source === source);
  const sub = path.join(work, `${lang}.ass`);
  fs.writeFileSync(sub, ass(lang, cues));
  const video = path.join(work, `${lang}.mp4`);
  const end = Math.ceil(Math.max(...cues.map((c) => c.end)) + 1);
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', background, '-t', String(end), '-vf', `scale=1280:720,ass=${sub}`, '-an', '-c:v', 'libx264', '-crf', '20', '-pix_fmt', 'yuv420p', video]);
  const dir = path.join(OUT, 'bands', source);
  fs.mkdirSync(dir, { recursive: true });
  for (const c of cues) {
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-ss', String(c.t), '-i', video, '-frames:v', '1', '-vf', 'crop=iw:ih*0.4:0:ih*0.6,scale=960:-2', path.join(dir, `${c.t.toFixed(2)}.png`)]);
  }
  console.log(`✓ ${source}: ${cues.length} bands`);
}
