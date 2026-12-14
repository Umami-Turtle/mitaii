"""Imports an .apkg into a throwaway collection with the real Anki backend and prints what arrived, as JSON.

Used by test/portability/apkg-write.test.ts when Anki's Python package (`anki`) is installed.
Usage: python3 anki_check.py package.apkg
"""
import json, os, sys, tempfile
from anki.collection import Collection, ImportAnkiPackageOptions, ImportAnkiPackageRequest

tmp = tempfile.mkdtemp()
col = Collection(os.path.join(tmp, "collection.anki2"))
try:
    log = col.import_anki_package(ImportAnkiPackageRequest(
        package_path=sys.argv[1],
        options=ImportAnkiPackageOptions(with_scheduling=True, with_deck_configs=False, merge_notetypes=True)))
    notes = []
    for nid in col.find_notes(""):
        n = col.get_note(nid)
        notes.append({"notetype": n.note_type()["name"], "fields": dict(n.items()), "tags": n.tags})
    cards = [dict(zip(["type", "queue", "ivl", "factor", "reps", "lapses", "due"], r))
             for r in col.db.all("select type, queue, ivl, factor, reps, lapses, due from cards order by id")]
    print(json.dumps({
        "new": len(log.log.new), "notes": notes, "cards": cards,
        "revlog": col.db.scalar("select count() from revlog"),
        "media": sorted(os.listdir(col.media.dir())),
        "decks": sorted(d.name for d in col.decks.all_names_and_ids()),
        "check": col.fix_integrity()[0][:500],
    }, ensure_ascii=False))
finally:
    col.close()
