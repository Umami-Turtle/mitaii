import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AnkiImportError, readApkg } from '../../lib/portability/apkg-read.ts';

const fixture = (name: string) => new Uint8Array(readFileSync(new URL(`../fixtures/anki/${name}`, import.meta.url)));

describe('reading Anki packages made by Anki 26.11', () => {
  for (const [file, version, schema] of [['latest.apkg', 3, 18], ['legacy.apkg', 2, 11]] as const) {
    it(`reads ${file}`, async () => {
      const col = await readApkg(fixture(file));
      expect(col.packageVersion).toBe(version);
      expect(col.schema).toBe(schema);
      expect(col.schedulerVersion).toBe(2);
      const vocab = [...col.notetypes.values()].find((n) => n.name === 'Japanese vocab')!;
      expect(vocab.fields).toEqual(['Expression', 'Reading', 'Meaning', 'Sentence', 'Picture', 'Audio']);
      expect([...col.decks.values()]).toContain('Japanese::Core');
      expect(col.notes).toHaveLength(7);
      expect(col.notes[0]!.fields.slice(0, 3)).toEqual(['食べる', 'たべる', 'to eat']);
      expect(col.notes[0]!.tags).toEqual(['core', 'jlpt::n5']);
      expect(col.cards).toHaveLength(7);
      const nomu = col.cards.find((c) => c.ivl === 45)!;
      expect(nomu).toMatchObject({ type: 2, queue: 2, factor: 2650, lapses: 1 });
      expect(col.revlog.filter((r) => r.cardId === nomu.id).map((r) => r.ease)).toEqual([3, 3, 1, 3, 4, 4]);
      expect(col.cards.filter((c) => c.queue === -1)).toHaveLength(1);
      expect(col.mediaNames.sort()).toEqual(['taberu.mp3', 'taberu.png']);
      const media = col.readMedia(['taberu.png', 'missing.jpg']);
      expect([...media.keys()]).toEqual(['taberu.png']);
      expect([...media.get('taberu.png')!.subarray(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
    });
  }

  it('says clearly when a file is not a package', async () => {
    await expect(readApkg(new TextEncoder().encode('PK not really'))).rejects.toThrow(AnkiImportError);
  });
});
