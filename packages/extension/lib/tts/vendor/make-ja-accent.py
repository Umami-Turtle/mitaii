"""Builds packages/extension/lib/tts/vendor/ja-accent.txt: the pitch-accent type of common Japanese words, for the
Piper Japanese voices (lib/tts/openjtalk-phonemes.ts).

Words: JMdict's common entries (data/raw/jmdict-eng.json, as the ja language pack uses them).
Accent: OpenJTalk's dictionary (open_jtalk_dic_utf_8-1.11, NAIST Japanese Dictionary, BSD-3-Clause),
read through pyopenjtalk 0.4.1 (MIT). Only accented words are written: a word that is missing is
flat (heiban), the default.

    uv venv --python 3.12 /tmp/v && VIRTUAL_ENV=/tmp/v uv pip install pyopenjtalk==0.4.1
    /tmp/v/bin/python -I make-ja-accent.py data/raw/jmdict-eng.json packages/extension/lib/tts/vendor/ja-accent.txt

Output: one line per word, "<written form>\t<reading in hiragana>\t<accent type>", sorted.
"""
import json
import os
import sys

import pyopenjtalk


def hiragana(text: str) -> str:
    return "".join(chr(ord(c) - 0x60) if "ァ" <= c <= "ヶ" else c for c in text)


def main(jmdict_path: str, out_path: str) -> None:
    words = json.load(open(jmdict_path, encoding="utf-8"))["words"]
    rows: dict[tuple[str, str], int] = {}
    seen = 0
    for entry in words:
        kana = [k for k in entry["kana"] if k.get("common")]
        if not kana:
            continue
        kanji = [k["text"] for k in entry["kanji"] if k.get("common")]
        for reading_form in kana:
            reading = hiragana(reading_form["text"])
            applies = reading_form.get("appliesToKanji") or ["*"]
            forms = [k for k in kanji if "*" in applies or k in applies] or [reading_form["text"]]
            for form in forms:
                seen += 1
                nodes = pyopenjtalk.run_frontend(form)
                if len(nodes) != 1:
                    continue
                node = nodes[0]
                if hiragana(node["read"]) != reading:
                    continue
                accent = int(node["acc"])
                if 0 < accent <= int(node["mora_size"]):
                    rows[(form, reading)] = accent
    with open(out_path, "w", encoding="utf-8") as out:
        out.write("# Pitch accent of common Japanese words: written form, reading, accent type (mora after which pitch falls).\n")
        out.write("# Accents from the NAIST Japanese Dictionary as packaged for OpenJTalk (open_jtalk_dic_utf_8-1.11), BSD-3-Clause;\n")
        out.write("# word list from JMdict common entries (CC BY-SA 4.0, EDRDG). Built by make-ja-accent.py; see README.md in this folder.\n")
        out.write("#\n")
        # The dictionary's BSD licence asks for its notice and disclaimer with every copy.
        copying = os.path.join(os.path.dirname(pyopenjtalk.__file__), "open_jtalk_dic_utf_8-1.11", "COPYING")
        for line in open(copying, encoding="utf-8").read().strip().splitlines():
            out.write(f"# {line}".rstrip() + "\n")
        for (form, reading), accent in sorted(rows.items()):
            out.write(f"{form}\t{reading}\t{accent}\n")
    print(f"{seen} forms looked up, {len(rows)} accented written", file=sys.stderr)


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
