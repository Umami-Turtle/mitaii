# How mitaii syncs, and what the files hold

For anyone who wants to check what mitaii writes, read it with another program, or keep a copy of it. The code is
in `packages/extension/lib/sync/`: `merge.ts` (the rules), `format.ts` (this format), `remote.ts` (the places),
`engine.ts` (a round).

## The place

A place is a folder named `mitaii-sync`: on a disk, on a WebDAV server, in mitaii's own small server
([sync-server.md](sync-server.md)), or among the data of the mitaii app on the same computer (`browser/mitaii-sync`). It only keeps files. Every rule runs in the browsers, so a place cannot merge
anything wrongly, and an encrypted one cannot read anything.

| File | What it is | Written by |
|---|---|---|
| `mitaii-sync.json` | which place this is, and how it is encrypted | the first device, once, never over another |
| `ops/<device>-<from>-<to>.mts` | changes `from` to `to` of one device | that device only |
| `devices/<device>.mts` | its name, when it was last here, whether its first copy is complete | that device only |
| `media/<xx>/<name>` | a picture, a sound, a clip or the text of a book | whoever has it first |

A device is eight random letters and digits, new each time a browser joins. No device ever changes another's
files, and an `ops` file is never changed after it was written. So two devices that write at the same moment
cannot undo each other, and a program such as Syncthing never has two versions of a file to choose from.

Eight files of one device are joined into one, eight of those again, and so on. The joined file is written and
read back before its parts are removed; a reader that finds a joined file it cannot read uses the parts.

## The file `mitaii-sync.json`

```json
{ "format": "mitaii-sync", "version": 1, "id": "…24 hex digits…", "created": 1766390400000,
  "encryption": { "kdf": "PBKDF2-SHA-256", "iterations": 600000, "salt": "…base64…", "key": "…base64…" } }
```

`encryption` is missing in a place that is not encrypted. A higher `version` than the browser knows stops the
sync there until mitaii is updated.

## The other files

| Bytes | Not encrypted | Encrypted |
|---|---|---|
| 0–3 | `MTS1` | `MTS1` |
| 4 | flags: 1 = gzip, 2 = encrypted | the same |
| then | 32 bytes: SHA-256 of name, a zero byte, the flags in decimal, and the content | 12 bytes: IV |
| the rest | the content | AES-256-GCM of the content, with its 16-byte tag; the additional data is name, a zero byte and the flags |

The name is the path inside the place (`ops/…`), so a file that was cut short, changed, or given another file's
name is not read. The content of `ops` and `devices` files is JSON in gzip; media files are not compressed.

## Encryption

Only the browser's own WebCrypto is used.

- 64 random bytes are the place's keys: the first 32 an AES-256-GCM key for contents, the last 32 an
  HMAC-SHA-256 key for the names of media files.
- They are stored in `encryption.key`: a 12-byte IV and AES-256-GCM of the 64 bytes, with the place's `id` as
  additional data. The key for that comes from the passphrase (Unicode NFKC, UTF-8) through PBKDF2 with SHA-256,
  the `salt` and the `iterations`.
- A browser that was given the passphrase keeps the two keys as `CryptoKey`s that cannot be exported. The
  passphrase itself is never stored.
- **A forgotten passphrase cannot be recovered.** The data in the browsers is not encrypted by this and stays.

Whoever has the place can still see: that it is mitaii's, how many devices there are and when they write, and the
number and sizes of the files. They can remove files, or put back an older state of the place; they cannot change
what is in a file without it being noticed.

## What an `ops` file says

```json
{ "items": [ { "c": "cards", "i": "de|Hund", "p": { "notes": { "t": 1766390400000, "d": "k3m9x2ab", "h": "…", "v": { "notes": "…" } } } } ],
  "seen": { } }
```

An item is one thing in a collection `c` with an id `i`, in parts. Each part has the time it changed (`t`), the
device that changed it (`d`), a hash of its value (`h`) and its value (`v`). A part without `h` was removed;
`del` on the item (a time and a device) says the whole item was deleted.

Merging is the same whatever the order, and doing it twice changes nothing:

- **The later change wins, part by part.** Ties go to data over a removal, then to the device id.
- A card has a part for its schedule, its meaning, its notes, its labels and each of its scenes, so changing
  different things on two devices keeps both.
- **Answers and lookups are items of their own** and only ever added. They go when the learner takes them back.
- **Times a word was on screen** belong to the device that saw them; only it may sum up old ones.
- **Counts** (minutes, tones) are kept per device and added up.
- A change made after a deletion brings the item back.
- When the same card was answered on two devices before they met, both answers are in its history, and its next
  date is the one of the later answer.

Synced: words and what is known about them, cards and their answers, notes, saved lines, corrections to subtitles,
goals, plans and minutes, writings and AI chats, lookups, feeds, books with marks and places, manga pages' text and
places, and the files these need. Not synced: settings, accounts and keys, dictionaries, voices and models, manga
pictures, backups, files larger than 100 MB, and whatever is worked out again.

## A round

1. Is a decision needed first? A restored backup, or more than half of the cards suddenly gone, stops the sync
   until the learner says which data counts.
2. Find what changed here since the last round.
3. Read the files of other devices that are new, in order, and merge.
4. Write what changed here as one new file.
5. Send and fetch pictures, sounds and books, a few at a time. A size limit stops sending and removes nothing.
   Files nothing refers to any more are removed after 30 days.

Each step can be cut off anywhere and is taken up by the next round. Before the first round a backup is made.
