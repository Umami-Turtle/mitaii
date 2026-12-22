// @vitest-environment jsdom
// W63 (SUB-75): a file a known player loads is listed with the player's name and language, not by its file name.
import { expect, it, vi } from 'vitest';

vi.stubGlobal('defineContentScript', (script: unknown) => script);
const VTT = 'WEBVTT\n\n00:01.000 --> 00:02.000\nHallo.\n';
const asked: string[] = [];
window.fetch = (async (input: string) => {
  asked.push(input);
  const url = new URL(input, location.href).href;
  return { url, headers: new Headers({ 'content-type': 'text/vtt' }), clone: () => ({ text: async () => VTT }), text: async () => VTT, ok: true };
}) as never;
const { TRACK_FOUND, TO_PAGE, FROM_PAGE } = await import('../lib/page-tracks.ts');
const script = (await import('../entrypoints/generic-main.content.ts')).default as unknown as { main(): void };

it('asks the player first when one of its files is loaded, and keeps the text', async () => {
  const found: { id: string; label?: string; lang?: string }[] = [];
  document.addEventListener(TRACK_FOUND, (e) => found.push(JSON.parse((e as CustomEvent<string>).detail)));
  script.main();
  const tracks = [
    { kind: 'subtitles', label: 'Deutsch', language: 'de', mode: 'showing', src: 'de.vtt' },
    { kind: 'subtitles', label: 'English', language: 'en', mode: 'disabled', src: 'w12en.vtt' },
  ];
  (window as unknown as Record<string, unknown>).videojs = { getAllPlayers: () => [{ textTracks: () => tracks }] };
  await window.fetch('de.vtt');
  await window.fetch('elsewhere.vtt');
  await vi.waitFor(() => expect(found).toHaveLength(3));
  expect(found.map((t) => [t.label, t.lang])).toEqual([['Deutsch', 'de'], ['English', 'en'], [expect.stringContaining('elsewhere'), undefined]]);
  // Its text was already loaded by the player: not asked for again.
  const reply = new Promise<{ reply: { text?: string } }>((done) => document.addEventListener(FROM_PAGE, (e) => done(JSON.parse((e as CustomEvent<string>).detail)), { once: true }));
  document.dispatchEvent(new CustomEvent(TO_PAGE, { detail: JSON.stringify({ id: 1, request: { cmd: 'load', id: found[0]!.id } }) }));
  expect((await reply).reply.text).toBe(VTT);
  expect(asked).toEqual(['de.vtt', 'elsewhere.vtt']);
});
