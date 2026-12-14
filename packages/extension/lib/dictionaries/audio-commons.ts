/**
 * Addresses of Wikimedia Commons files, worked out from their names with no request.
 *
 * Commons keeps an uploaded file at `https://upload.wikimedia.org/wikipedia/commons/<a>/<ab>/<name>`,
 * where `<ab>` are the first two hex digits of the MD5 of the name (spaces written as underscores) and
 * `<a>` the first of them. **Tested** on 2026-12-14 against the API's `imageinfo.url` for
 * `De-Stiefel.ogg` (b/be), `De-Hund2.ogg` (7/73), `Zh-shuǐ.ogg` (c/c8) and
 * `LL-Q188 (deu)-Natschoba-der Stiefel.wav` (2/2d). Safe to import in content scripts.
 */

/** Commons' own spelling of a file name: underscores as spaces, first letter upper case, no `File:`. */
export function commonsName(name: string): string {
  const clean = name.replace(/^File:/, '').replace(/_/g, ' ').trim();
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}

/** Where a Commons file is downloaded from. */
export function commonsFileUrl(name: string): string {
  const stored = commonsName(name).replace(/ /g, '_');
  const hash = md5(stored);
  return `https://upload.wikimedia.org/wikipedia/commons/${hash[0]}/${hash.slice(0, 2)}/${encodeURIComponent(stored).replace(/\(/g, '%28').replace(/\)/g, '%29').replace(/%2C/g, ',')}`;
}

/** The file's page on Commons, which states its licence and author. */
export function commonsPageUrl(name: string): string {
  return `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(commonsName(name).replace(/ /g, '_'))}`;
}

// ------------------------------------------------------------------------ MD5

const S = [7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21];
const K = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) >>> 0);

/** MD5 of a string's UTF-8 bytes, as lower-case hex (RFC 1321). Only used for Commons paths. */
export function md5(text: string): string {
  const bytes = new TextEncoder().encode(text);
  const length = ((bytes.length + 8) >>> 6) * 64 + 64;
  const data = new Uint8Array(length);
  data.set(bytes);
  data[bytes.length] = 0x80;
  const view = new DataView(data.buffer);
  view.setUint32(length - 8, (bytes.length * 8) >>> 0, true);
  view.setUint32(length - 4, Math.floor((bytes.length * 8) / 2 ** 32), true);
  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;
  const m = new Array<number>(16);
  for (let offset = 0; offset < length; offset += 64) {
    for (let i = 0; i < 16; i++) m[i] = view.getUint32(offset + i * 4, true);
    let a = a0;
    let b = b0;
    let c = c0;
    let d = d0;
    for (let i = 0; i < 64; i++) {
      let f: number;
      let g: number;
      if (i < 16) {
        f = (b & c) | (~b & d);
        g = i;
      } else if (i < 32) {
        f = (d & b) | (~d & c);
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        f = b ^ c ^ d;
        g = (3 * i + 5) % 16;
      } else {
        f = c ^ (b | ~d);
        g = (7 * i) % 16;
      }
      const sum = (a + f + K[i]! + m[g]!) >>> 0;
      a = d;
      d = c;
      c = b;
      b = (b + ((sum << S[i]!) | (sum >>> (32 - S[i]!)))) >>> 0;
    }
    a0 = (a0 + a) >>> 0;
    b0 = (b0 + b) >>> 0;
    c0 = (c0 + c) >>> 0;
    d0 = (d0 + d) >>> 0;
  }
  return [a0, b0, c0, d0].map((w) => [0, 8, 16, 24].map((s) => ((w >>> s) & 0xff).toString(16).padStart(2, '0')).join('')).join('');
}
