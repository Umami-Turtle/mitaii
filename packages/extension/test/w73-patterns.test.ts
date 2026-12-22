/** W73 (KNOW-17): grammar patterns found in lines analysed by the engine with the real packs. */
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Token } from '@mitaii/engine/view';
import { initEngine, loadLanguage, type Language } from '@mitaii/engine';
import { grammarLens as EN } from '../lib/i18n/en/grammarLens.ts';
import { findGrammar, GRAMMAR } from '../lib/knowledge/grammar/patterns.ts';

const pack = (lang: string) => new URL(`../public/packs/${lang}/`, import.meta.url);
const ids = (lang: string, tokens: readonly Token[]) => findGrammar(lang, tokens).map((m) => m.item.id);

/** Each line with the patterns in it; an empty list is a line that only looks like it. */
const CASES: Record<string, [string, string[]][]> = {
  de: [
    ['Es gibt hier keinen Bahnhof.', ['esGibt']],
    ['Er gibt es mir.', []],
    ['Ich lerne Deutsch, um in Berlin zu arbeiten.', ['umZu']],
    ['Um acht Uhr gehe ich zu Peter.', []],
    ['Er ging, ohne etwas zu sagen.', ['ohneZu']],
    ['Weil es regnet, bleiben wir zu Hause.', ['verbLast']],
    ['Ich würde gern kommen.', ['wuerde']],
    ['Das hätte ich nicht gedacht.', ['haette']],
    ['Das Haus wurde 1900 gebaut.', ['passive']],
    ['Es wird kalt.', []],
    ['Es wird morgen regnen.', ['future']],
    ['Ich habe das Buch gelesen.', ['perfect']],
    ['Er ist nach Hause gegangen.', ['perfect']],
    ['Die Tür ist geschlossen.', []],
    ['Je mehr du liest, desto besser wird es.', ['jeDesto']],
    ['Sowohl der Hund als auch die Katze schlafen.', ['sowohlAlsAuch']],
    ['Weder er noch sie kam.', ['wederNoch']],
    ['Das ist nicht nur billig, sondern auch gut.', ['nichtNur']],
    ['Sie ist größer als ich.', ['comparative']],
    ['Ich lasse mir die Haare schneiden.', ['lassen']],
    ['Er lässt sich Zeit beim Arbeiten.', []],
  ],
  ja: [
    ['今、本を読んでいます。', ['teIru']],
    ['宿題を忘れてしまった。', ['teShimau']],
    ['食べてみる。', ['teMiru']],
    ['準備しておく。', ['teOku']],
    ['寒くなってきた。', ['teKuru']],
    ['写真を撮ってもいいですか。', ['teMoii']],
    ['友達に助けてもらった。', ['teMorau']],
    ['ここに書いてください。', ['teKudasai']],
    ['早く寝なければならない。', ['nakereba']],
    ['薬を飲まなければなりません。', ['nakereba']],
    ['薬を飲まなきゃ。', ['nakereba']],
    ['日本に行ったことがある。', ['kotoGaAru']],
    ['雨が降ったら行きません。', ['tara']],
    ['早く行けばいい。', ['ba']],
    ['音楽を聞きながら勉強する。', ['nagara']],
    ['日本語が話せるようになった。', ['youNiNaru']],
    ['彼は来るはずだ。', ['hazu']],
    ['先生に叱られた。', ['passive']],
    ['子供に野菜を食べさせる。', ['causative']],
    ['水を飲みたい。', ['tai']],
    ['彼は病気かもしれない。', ['kamoshirenai']],
    ['行ったほうがいい。', ['houGaIi']],
    ['雨が降りそうだ。', ['sou']],
    ['明日は晴れるそうです。', []],
    ['食べすぎた。', ['sugiru']],
    ['私は学生です。', []],
  ],
  zh: [
    ['我把书放在桌子上了。', ['ba']],
    ['我买了一把刀。', []],
    ['他被老师批评了。', ['bei']],
    ['今天比昨天冷。', ['bi']],
    ['虽然很贵，但是很好。', ['suiran']],
    ['因为下雨，所以我没去。', ['yinwei']],
    ['不但便宜，而且好吃。', ['budan']],
    ['天气越来越冷了。', ['yuelaiyue']],
    ['他越说越生气。', ['yueYue']],
    ['他一边吃饭一边看电视。', ['yibian']],
    ['除了他以外，大家都来了。', ['chule']],
    ['连孩子都知道。', ['lian']],
    ['我正在看书。', ['zhengzai']],
    ['我去过北京。', ['guo']],
    ['我一到家就睡觉。', ['yiJiu']],
    ['如果你有时间，就来吧。', ['ruguo']],
    ['只要努力，就能成功。', ['zhiyao']],
    ['他跑得很快。', ['de']],
    ['我觉得很好。', []],
  ],
};

describe('patterns in real lines', () => {
  beforeAll(async () => void (await initEngine(await readFile(new URL('../../engine/pkg/mitaii_wasm_bg.wasm', import.meta.url)))));
  for (const [lang, cases] of Object.entries(CASES)) {
    it.skipIf(!existsSync(new URL('dictionary.pack', pack(lang))))(`${lang}: every pattern is found, and lookalikes are not`, async () => {
      const dir = new URL('tokenizer/', pack(lang));
      const files = existsSync(dir) ? Object.fromEntries(await Promise.all((await readdir(dir)).map(async (f) => [f, new Uint8Array(await readFile(new URL(f, dir)))] as const))) : undefined;
      const language: Language = loadLanguage(new Uint8Array(await readFile(new URL('dictionary.pack', pack(lang)))), files);
      const lines = language.analyze(cases.map(([line]) => line));
      expect(cases.map(([line], i) => `${line} ${ids(lang, lines[i]!)}`)).toEqual(cases.map(([line, want]) => `${line} ${want}`));
      // Nothing in the list without a case here.
      expect(new Set(cases.flatMap(([, want]) => want))).toEqual(new Set(GRAMMAR[lang]!.map((i) => i.id)));
      language.free();
    }, 60_000);
  }
  it('every pattern has its meaning in the interface language', () => {
    for (const [lang, items] of Object.entries(GRAMMAR)) for (const { id } of items) expect(EN).toHaveProperty([`lens.${lang}.${id}`]);
    expect(findGrammar('fr', [])).toEqual([]);
  });
});
