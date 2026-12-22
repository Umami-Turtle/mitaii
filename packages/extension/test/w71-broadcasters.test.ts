// @vitest-environment jsdom
// W71 (SUB-45): ARD's answer about a programme (recorded 2026-12-22, without an account, cut down to what is read),
// and the advert Arte shows before a film in the same player.
import { describe, expect, it } from 'vitest';
import { advertOver, ARD_FILE, ardId, isArd, overhearWetv, readArd, readIqiyi, readWetv, readZdf, somethingBefore, WETV_ANSWER, ZDF_ANSWER } from '../lib/adapters/broadcasters.ts';

const ID = 'Y3JpZDovL25kci5kZS9wcm9wbGFuXzE5NjI0MjkwN19nYW56ZVNlbmR1bmc';
const FILE = 'https://api.ardmediathek.de/player-service/subtitle/';
const ANSWER = {
  title: 'Bettina Tietjen – die Talklady im Porträt',
  widgets: [{ type: 'player_ondemand', mediaCollection: { embedded: { subtitles: [{ kind: 'normal', languageCode: 'deu', sources: [{ kind: 'ebutt', url: `${FILE}ebutt/urn:ard:subtitle:bca3502cd1bfe43a` }, { kind: 'webvtt', url: `${FILE}webvtt/urn:ard:subtitle:bca3502cd1bfe43a.vtt` }] }] } } }, { type: 'gridlist' }],
};

describe('ARD', () => {
  it('finds the programme in the address, with and without names before it', () => {
    expect(isArd('www.ardmediathek.de')).toBe(true);
    expect(isArd('ardmediathek.de.example.org')).toBe(false);
    expect(ardId(`/video/${ID}`)).toBe(ID);
    expect(ardId(`/video/tatort/borowski/das-erste/${ID}/`)).toBe(ID);
    expect(ardId('/sendung/tatort/Y3JpZDovL2Rhc2Vyc3RlLmRlL3RhdG9ydA')).toBeUndefined();
    expect(ardId('/video/kurz')).toBeUndefined();
  });

  it('takes the subtitles as WebVTT, with their language and the programme’s name', () => {
    const got = readArd(ID, `https://www.ardmediathek.de/video/${ID}?isChildContent`, JSON.stringify(ANSWER))!;
    expect(got.tracks).toEqual([{ url: `${FILE}webvtt/urn:ard:subtitle:bca3502cd1bfe43a.vtt`, lang: 'de', label: 'ARD' }]);
    expect(got.playing).toEqual({ id: `ard:${ID}`, url: `https://www.ardmediathek.de/video/${ID}`, name: ANSWER.title, guess: { title: ANSWER.title } });
    expect(got.tracks.every((t) => ARD_FILE.test(t.url))).toBe(true);
  });

  it('says nothing about a page without a player, or an answer it cannot read', () => {
    expect(readArd(ID, 'https://x/', '<html>')).toBeUndefined();
    expect(readArd(ID, 'https://x/', JSON.stringify({ widgets: [{ type: 'gridlist' }] }))).toBeUndefined();
    const none = structuredClone(ANSWER);
    none.widgets[0]!.mediaCollection!.embedded.subtitles = [];
    expect(readArd(ID, 'https://x/', JSON.stringify(none))!.tracks).toEqual([]);
  });
});

it('ZDF: the files in its answer, WebVTT where there is one', () => {
  expect(ZDF_ANSWER.test('https://api.zdf.de/tmd/2/ngplayer_2_5/vod/ptmd/mediathek/261223_x/1')).toBe(true);
  const file = (format: string, end: string) => ({ class: 'hoh', language: 'deu', format, uri: `https://utstreaming.zdf.de/mtt/zdf/x.${end}` });
  const got = readZdf('https://www.zdf.de/play/reportagen/a/b?x=1', JSON.stringify({ captions: [file('ebu-tt-d-basic-de', 'xml'), file('webvtt', 'vtt')], priorityList: [] }))!;
  expect(got).toEqual({ playing: { id: 'zdf:/play/reportagen/a/b', url: 'https://www.zdf.de/play/reportagen/a/b' }, tracks: [{ url: 'https://utstreaming.zdf.de/mtt/zdf/x.vtt', lang: 'de', label: 'ZDF' }] });
  expect(readZdf('https://www.zdf.de/', '{}')).toBeUndefined();
});

it('knows an advert before the film by its length, and leaves short videos alone', () => {
  expect(somethingBefore(30, 3_100_000)).toBe(true); // Arte: 30 s of advert, a film of 52 minutes
  expect(somethingBefore(3120, 3_100_000)).toBe(false);
  expect(somethingBefore(60, 61_000)).toBe(false); // a clip, its last line a little late
  expect(somethingBefore(NaN, 3_100_000)).toBe(false);
  expect(somethingBefore(30, undefined)).toBe(false);
});

it('WeTV: every language of its answer (recorded 2026-12-22, shortened)', () => {
  const file = (name: string, lang: string, n: number) => ({ id: n, name, lang, url: `https://cffaws.wetvinfo.com/svp/x.f${n}.vtt.m3u8?ver=4`, filename: `x.f${n}.vtt` });
  const text = JSON.stringify({ dltype: 3, sfl: { cnt: 2, fi: [file('中文(简体)', 'ZH-CN', 53102), file('英文', 'EN', 53503)] } });
  const page = 'https://wetv.vip/zh-cn/play/nmrrmu3fs9sldn4/l4103rt0xw1-%E6%96%B0?a=1';
  expect(WETV_ANSWER.test('https://play.wetv.vip/getvinfo?charge=0&otype=json')).toBe(true);
  for (const t of [text, `QZOutputJson=${text};`]) {
    const got = readWetv(page, t)!;
    expect(got.tracks).toEqual([
      { url: 'https://cffaws.wetvinfo.com/svp/x.f53102.vtt.m3u8?ver=4', lang: 'zh-CN', label: '中文(简体)', hls: true },
      { url: 'https://cffaws.wetvinfo.com/svp/x.f53503.vtt.m3u8?ver=4', lang: 'en', label: '英文', hls: true },
    ]);
  }
  expect(readWetv(page, '{"em":61}')).toBeUndefined();
});

it('WeTV: hears the answer its script tag hands to the page, and the page still gets it', async () => {
  const got: unknown[] = [];
  const heard: string[] = [];
  const page: Record<string, unknown> = { getinfo_callback_5: (a: unknown) => (got.push(a), 'kept') };
  const observer = overhearWetv(document, page, (t) => heard.push(t));
  const script = document.createElement('script');
  script.type = 'text/plain';
  script.src = 'https://play.wetv.vip/getvinfo?otype=json';
  document.head.append(script);
  await new Promise((done) => setTimeout(done));
  const answer = { sfl: { fi: [] } };
  expect((page.getinfo_callback_5 as (a: unknown) => unknown)(answer)).toBe('kept');
  expect(got).toEqual([answer]);
  expect(heard).toEqual([JSON.stringify(answer)]);
  observer.disconnect();
  script.remove();
});

it('iQIYI: its own format as WebVTT (recorded 2026-12-22, two lines and one made up)', () => {
  const dia = (st: number, et: number, sub: string) => `<dia><st>${st}</st><et>${et}</et><sub>${sub}</sub><style name="style" version="2"><position alignment="BottomCenter"/></style></dia>`;
  const got = readIqiyi(`<xml>${dia(99810, 103039, "<![CDATA[[Episode 1]]]>")}${dia(151820, 152800, "<![CDATA[[Xie Shiwei, Xie Residence's\nSecond Young Master]]]>")}${dia(3600500, 3601000, '<![CDATA[1 < 2 & 3]]>')}</xml>`);
  expect(got).toBe("WEBVTT\n\n00:01:39.810 --> 00:01:43.039\n[Episode 1]\n\n00:02:31.820 --> 00:02:32.800\n[Xie Shiwei, Xie Residence's\nSecond Young Master]\n\n01:00:00.500 --> 01:00:01.000\n1 &lt; 2 &amp; 3\n");
  expect(readIqiyi('<tt xmlns="http://www.w3.org/ns/ttml"/>')).toBeUndefined();
  expect(readIqiyi('<xml><other/></xml>')).toBeUndefined();
});

it('knows an advert laid over most of the video, and not a small or hidden one', () => {
  const box = (el: Element, x: number, y: number, width: number, height: number) => (el.getBoundingClientRect = () => new DOMRect(x, y, width, height));
  const [video, frame] = [document.createElement('video'), document.createElement('iframe')];
  frame.className = 'ad';
  document.body.append(video, frame);
  box(video, 0, 0, 800, 450);
  box(frame, 0, 0, 800, 450);
  expect(advertOver(video, ['.ad'])).toBe(true);
  expect(advertOver(video, [])).toBe(false);
  expect(advertOver(video, ['..wrong'])).toBe(false);
  box(frame, 500, 300, 300, 150);
  expect(advertOver(video, ['.ad'])).toBe(false);
  box(frame, 0, 0, 0, 0);
  expect(advertOver(video, ['.ad'])).toBe(false);
  document.body.replaceChildren();
});
