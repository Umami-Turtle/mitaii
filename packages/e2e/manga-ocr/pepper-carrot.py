#!/usr/bin/env python3
"""
Real comic pages with known text for the manga page reader's benchmark: Pepper&Carrot by David Revoy
(www.peppercarrot.com, CC BY 4.0; translations by its community, same licence). The site publishes
each page's lettered image per language and the Inkscape SVG its text comes from, so the true text
of every speech bubble is known. Japanese, Chinese and German lettering is horizontal.

Downloads the low-resolution pages (about 1200 × 1660 px, 0.3–0.5 MB each) into `--out` (keep it
under target/, not in git) and writes `<id>.json` per page: `lang`, `file`, and `blocks`, each the
text of one SVG text element (`lines`: its paragraphs or tspans). The SVGs give no usable boxes in
image pixels, so the benchmark matches blocks by text.

  python3 pepper-carrot.py --out target/wave10/w49/bench/pc [--episodes 1-4] [--langs ja,cn,de]
"""
import argparse
import json
import os
import re
import urllib.request
from html import unescape

BASE = 'https://www.peppercarrot.com/0_sources'
LANGS = {'ja': 'ja', 'cn': 'zh-Hans', 'de': 'de'}
UA = {'User-Agent': 'mitaii-benchmark/1 (+https://github.com/Umami-Turtle/mitaii)'}


def get(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60) as r:
        return r.read()


def texts(svg):
    """The text of each flowRoot or text element, one entry per paragraph / tspan line."""
    blocks = []
    for m in re.finditer(r'<(flowRoot|text)\b.*?</\1>', svg, re.S):
        el = m.group(0)
        if m.group(1) == 'flowRoot':
            parts = re.findall(r'<flowPara\b[^>]*>(.*?)</flowPara>', el, re.S)
        else:
            parts = re.findall(r'<tspan\b[^>]*sodipodi:role="line"[^>]*>(.*?)</tspan>', el, re.S) or re.findall(r'<tspan\b[^>]*>(.*?)</tspan>', el, re.S) or [el]
        lines = [unescape(re.sub(r'<[^>]+>', '', p)).strip() for p in parts]
        lines = [l for l in lines if l]
        if lines:
            blocks.append({'lines': lines})
    return blocks


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', required=True)
    ap.add_argument('--episodes', default='1-4')
    ap.add_argument('--langs', default='ja,cn,de')
    ap.add_argument('--pages', type=int, default=3, help='pages per episode (from page 1; page 0 is the title)')
    a = ap.parse_args()
    os.makedirs(a.out, exist_ok=True)
    listing = get(f'{BASE}/').decode('utf8', 'replace')
    episodes = re.findall(r'href="(ep\d\d_[^"/]+)/"', listing)
    lo, hi = (int(v) for v in a.episodes.split('-'))
    index = []
    for ep in episodes:
        n = int(ep[2:4])
        if not lo <= n <= hi:
            continue
        for code in a.langs.split(','):
            for p in range(1, a.pages + 1):
                pid = f'pc-{code}-e{n:02d}p{p:02d}'
                svg_url = f'{BASE}/{ep}/lang/{code}/E{n:02d}P{p:02d}.svg'
                jpg_url = f'{BASE}/{ep}/low-res/{code}_Pepper-and-Carrot_by-David-Revoy_E{n:02d}P{p:02d}.jpg'
                try:
                    svg = get(svg_url).decode('utf8', 'replace')
                    jpg = get(jpg_url)
                except Exception as e:  # not translated, or no such page
                    print(f'{pid}: skipped ({e})')
                    continue
                blocks = texts(svg)
                if not blocks:
                    continue
                open(os.path.join(a.out, f'{pid}.jpg'), 'wb').write(jpg)
                truth = {'id': pid, 'lang': LANGS[code], 'file': f'{pid}.jpg', 'source': svg_url, 'blocks': blocks}
                json.dump(truth, open(os.path.join(a.out, f'{pid}.json'), 'w'), ensure_ascii=False, indent=1)
                index.append({'id': pid, 'file': f'{pid}.jpg', 'lang': LANGS[code], 'blocks': len(blocks)})
                print(f'{pid}: {len(blocks)} blocks')
    json.dump(index, open(os.path.join(a.out, 'index.json'), 'w'), indent=1)
    open(os.path.join(a.out, 'CREDITS.txt'), 'w').write('Pepper&Carrot by David Revoy, www.peppercarrot.com, CC BY 4.0. Translations by the Pepper&Carrot community (see the site for each language).\n')


if __name__ == '__main__':
    main()
