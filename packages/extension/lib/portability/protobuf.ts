/**
 * Just enough Protocol Buffers to read the two small messages inside a current Anki package:
 * `meta` (PackageMetadata) and the media list (MediaEntries), from Anki's
 * proto/anki/import_export.proto.
 */

export interface PbField {
  field: number;
  /** Varint fields as numbers; length-delimited fields as bytes. */
  value: number | Uint8Array;
}

function varint(bytes: Uint8Array, at: number): [number, number] {
  let value = 0;
  let scale = 1;
  for (;;) {
    if (at >= bytes.length) throw new Error('truncated protobuf message');
    const b = bytes[at++]!;
    value += (b & 0x7f) * scale;
    if (b < 0x80) return [value, at];
    scale *= 128;
  }
}

export function readFields(bytes: Uint8Array): PbField[] {
  const out: PbField[] = [];
  let at = 0;
  while (at < bytes.length) {
    const [tag, next] = varint(bytes, at);
    at = next;
    const field = Math.floor(tag / 8);
    switch (tag & 7) {
      case 0: {
        const [value, after] = varint(bytes, at);
        out.push({ field, value });
        at = after;
        break;
      }
      case 1:
        at += 8;
        break;
      case 2: {
        const [length, after] = varint(bytes, at);
        out.push({ field, value: bytes.subarray(after, after + length) });
        at = after + length;
        break;
      }
      case 5:
        at += 4;
        break;
      default:
        throw new Error('unsupported protobuf wire type');
    }
  }
  return out;
}

/** PackageMetadata.version: 1 legacy (collection.anki2), 2 legacy (collection.anki21), 3 current (collection.anki21b). */
export function readPackageVersion(bytes: Uint8Array): number {
  const field = readFields(bytes).find((f) => f.field === 1);
  return typeof field?.value === 'number' ? field.value : 0;
}

export interface MediaEntry {
  name: string;
  size: number;
  /** The file's name inside the zip: its index, unless the entry says otherwise. */
  zipName: string;
}

/** MediaEntries { repeated MediaEntry entries = 1 }, MediaEntry { name = 1; size = 2; sha1 = 3; legacy_zip_filename = 255 }. */
export function readMediaEntries(bytes: Uint8Array): MediaEntry[] {
  const decoder = new TextDecoder();
  return readFields(bytes)
    .filter((f) => f.field === 1 && f.value instanceof Uint8Array)
    .map((f, index) => {
      const entry = readFields(f.value as Uint8Array);
      const name = entry.find((e) => e.field === 1)?.value;
      const size = entry.find((e) => e.field === 2)?.value;
      const legacy = entry.find((e) => e.field === 255)?.value;
      return {
        name: name instanceof Uint8Array ? decoder.decode(name) : '',
        size: typeof size === 'number' ? size : 0,
        zipName: String(typeof legacy === 'number' ? legacy : index),
      };
    });
}
