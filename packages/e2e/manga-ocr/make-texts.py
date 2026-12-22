#!/usr/bin/env python3
"""W65 (OCR-08, READ-24): pictures that are not comics, with their known text: a game's dialogue box, a
chat (light and dark), signs, a scanned book page (one column, two columns, vertical Japanese with
furigana), a settings screen. Drawn from sentences written for this file, so they can be shared freely.

  python3 packages/e2e/manga-ocr/make-texts.py --out target/wave12/w65/bench/texts

Each picture `<id>.png` has `<id>.json`: { lang, width, height, blocks: [{ box, lines, ruby? }] } with the
blocks in the order they are read. `score.mjs` scores them with `scoreBoxes` and `scoreOrder`.
"""
import argparse, json, os, random
from PIL import Image, ImageDraw, ImageFilter, ImageFont

CJK = '/usr/share/fonts/noto-cjk/Noto%sCJK-%s.ttc'
INDEX = {'ja': 0, 'zh-Hans': 2, 'zh-Hant': 3}
LATIN = {'Sans': '/usr/share/fonts/liberation/LiberationSans-%s.ttf', 'Serif': '/usr/share/fonts/liberation/LiberationSerif-%s.ttf'}


def font(lang, size, kind='Sans', weight='Regular'):
    if lang == 'de':
        return ImageFont.truetype(LATIN[kind] % weight, size)
    return ImageFont.truetype(CJK % (kind, weight), size, index=INDEX[lang])


TEXT = {
    'de': {
        'chat': [('Bist du heute Abend zu Hause?', 0), ('Ja, aber erst gegen acht. Der Zug hat wieder Verspätung.', 1), ('Kein Problem, ich koche schon mal etwas.', 0), ('Super, ich bringe Brot und Käse mit!', 1), ('Vergiss bitte die Milch nicht.', 0)],
        'game': ('Händlerin', 'Willkommen, Reisender! Du siehst müde aus. Möchtest du dich ein wenig ausruhen, bevor du durch den dunklen Wald gehst?'),
        'choices': ['Ja, gern', 'Nein, danke', 'Was kostet das?'],
        'sign': [('Achtung', 'Baustelle'), ('Betreten verboten', 'Eltern haften für ihre Kinder')],
        'title': 'Der alte Leuchtturm',
        'book': ['Am Rand des kleinen Dorfes stand seit vielen Jahren ein alter Leuchtturm. Niemand wusste genau, wer ihn gebaut hatte, doch jeder kannte seine Geschichten.', 'Jeden Abend stieg der Wärter die lange Treppe hinauf und zündete das Licht an. Er sprach wenig, aber die Fischer vertrauten ihm.', 'Eines Nachts blieb das Licht dunkel. Der Wind heulte um die Mauern, und draußen auf dem Meer suchten drei Boote den Weg nach Hause.', 'Da nahm die junge Marta eine Laterne, lief über den nassen Strand und kletterte zum ersten Mal in ihrem Leben ganz nach oben.'],
    },
    'zh-Hans': {
        'chat': [('你今天晚上在家吗？', 0), ('在，不过要八点以后才到。地铁又晚点了。', 1), ('没关系，我先做饭。', 0), ('太好了，我带面包和水果回来！', 1), ('别忘了买牛奶。', 0)],
        'game': ('商人', '欢迎你，远方的客人！你看起来很累。穿过黑暗的森林之前，要不要先休息一下？'),
        'choices': ['好的', '不用了，谢谢', '要多少钱？'],
        'sign': [('小心地滑',), ('禁止入内', '施工现场请绕行')],
        'title': '老灯塔',
        'book': ['小村子的边上有一座老灯塔，已经站了很多年。没有人知道是谁建的，可是每个人都会讲它的故事。', '每天晚上，看守人都要爬上长长的楼梯，把灯点亮。他很少说话，但是渔民们都相信他。', '有一天夜里，灯没有亮。大风在墙外叫着，海面上有三条船正在找回家的路。', '年轻的小梅拿起一盏灯笼，跑过湿湿的沙滩，第一次爬到了塔顶。'],
    },
    'ja': {
        'chat': [('今日の夜は家にいる？', 0), ('うん、でも八時ごろになる。また電車が遅れてる。', 1), ('大丈夫、先にご飯を作っておくね。', 0), ('ありがとう！パンと果物を買って帰るよ。', 1), ('牛乳も忘れないでね。', 0)],
        'game': ('商人', 'いらっしゃい、旅の人！ずいぶん疲れているようだね。暗い森を通る前に、少し休んでいかないかい？'),
        'choices': ['休んでいく', 'やめておく', 'いくらですか？'],
        'sign': [('足元注意',), ('立入禁止', '工事中のため通れません')],
        'title': '古い灯台',
        'book': ['{村|むら}のはずれに、{古|ふる}い{灯台|とうだい}が立っていた。だれが{建|た}てたのかは知られていないが、みんながその{話|はなし}を知っていた。', '{毎晩|まいばん}、{番人|ばんにん}は長い{階段|かいだん}を上がって明かりをつけた。あまり{話|はな}さない人だったが、{漁師|りょうし}たちは{彼|かれ}を{信|しん}じていた。', 'ある{夜|よる}、明かりがつかなかった。{風|かぜ}が{壁|かべ}のまわりでうなり、{海|うみ}では三そうの{船|ふね}が{帰|かえ}り{道|みち}をさがしていた。', '{若|わか}いハナは{提灯|ちょうちん}を{持|も}ってぬれた{砂浜|すなはま}を走り、はじめて{塔|とう}の{上|うえ}まで{登|のぼ}った。'],
    },
}

NO_START = set('、。，．！？：；」』）…ーぁぃぅぇぉっゃゅょァィゥェォッャュョ')


def strip_ruby(text):
    """The plain text, and its readings as (start, end, reading)."""
    out, ruby, i = '', [], 0
    while i < len(text):
        if text[i] == '{':
            bar, end = text.index('|', i), text.index('}', i)
            ruby.append((len(out), len(out) + bar - i - 1, text[bar + 1:end]))
            out += text[i + 1:bar]
            i = end + 1
        else:
            out += text[i]
            i += 1
    return out, ruby


def wrap(text, fnt, width, lang):
    """Lines no wider than `width`, as (start, text)."""
    lines = []
    if lang == 'de':
        line = ''
        for word in text.split(' '):
            if line and fnt.getlength(line + ' ' + word) > width:
                lines.append(line)
                line = word
            else:
                line = (line + ' ' + word).strip()
        lines.append(line)
        return [(0, l) for l in lines]
    start = 0
    while start < len(text):
        end = start + 1
        while end < len(text) and fnt.getlength(text[start:end + 1]) <= width:
            end += 1
        if end < len(text) and text[end] in NO_START:
            end -= 1 if end - start > 1 and text[end - 1] not in NO_START else -1
        lines.append((start, text[start:end]))
        start = end
    return lines


class Picture:
    def __init__(self, lang, size, paper):
        self.lang, self.img, self.blocks = lang, Image.new('RGB', size, paper), []
        self.draw = ImageDraw.Draw(self.img)

    def paragraph(self, x, y, text, fnt, width, ink, spacing=1.5, align='left', keep=True):
        """Draws a paragraph (furigana above its line) and returns its bottom."""
        plain, ruby = strip_ruby(text)
        size, lines, boxes, marks = fnt.size, wrap(plain, fnt, width, self.lang), [], []
        small = font(self.lang, max(8, size // 2)) if ruby else None
        for n, (start, line) in enumerate(lines):
            w = fnt.getlength(line)
            lx = x if align == 'left' else x + (width - w) / 2
            ly = y + n * size * spacing
            self.draw.text((lx, ly), line, font=fnt, fill=ink)
            boxes.append(self.draw.textbbox((lx, ly), line, font=fnt))
            for a, b, reading in ruby:
                if a >= start and b <= start + len(line):
                    x0, x1 = lx + fnt.getlength(line[:a - start]), lx + fnt.getlength(line[:b - start])
                    self.draw.text(((x0 + x1 - small.getlength(reading)) / 2, ly - size * 0.32), reading, font=small, fill=ink)
                    marks.append({'line': n, 'start': a - start, 'end': b - start, 'reading': reading})
        if keep:
            self.add(boxes, [l for _, l in lines], marks)
        return y + len(lines) * size * spacing

    def columns(self, right, y, text, size, height, ink, spacing=1.8):
        """Draws a paragraph in vertical columns; returns its left edge."""
        plain, ruby = strip_ruby(text)
        fnt, small = font(self.lang, size, 'Serif', 'Medium'), font(self.lang, size // 2, 'Serif', 'Medium')
        per = int(height // size)
        cols, start = [], 0
        while start < len(plain):
            end = min(len(plain), start + per)
            if end < len(plain) and plain[end] in NO_START:
                end += 1
            cols.append((start, plain[start:end]))
            start = end
        boxes, marks = [], []
        for n, (start, col) in enumerate(cols):
            x = right - size - n * size * spacing
            for k, ch in enumerate(col):
                self.glyph(x, y + k * size, ch, fnt, size, ink)
            boxes.append((x, y, x + size, y + len(col) * size))
            for a, b, reading in ruby:
                if a >= start and b <= start + len(col):
                    h = len(reading) * small.size
                    top = y + ((a - start) + (b - start)) * size / 2 - h / 2
                    for k, ch in enumerate(reading):
                        self.glyph(x + size * 1.02, top + k * small.size, ch, small, small.size, ink)
                    marks.append({'line': n, 'start': a - start, 'end': b - start, 'reading': reading})
        self.add(boxes, [c for _, c in cols], marks)
        return right - len(cols) * size * spacing

    def glyph(self, x, y, ch, fnt, size, ink):
        if ch in 'ー…（）「」':
            tile = Image.new('L', (size, size), 0)
            ImageDraw.Draw(tile).text((0, -size * 0.45 + 0.2 * size), ch, font=fnt, fill=255)
            tile = tile.rotate(-90)
            self.img.paste(Image.new('RGB', tile.size, ink), (round(x), round(y)), tile)
            return
        dx, dy = (0.55 * size, -0.55 * size) if ch in '、。' else (0.1 * size, -0.1 * size) if ch in 'っゃゅょ' else (0, 0)
        self.draw.text((x + dx, y + dy - size * 0.24), ch, font=fnt, fill=ink)

    def add(self, boxes, lines, ruby=()):
        box = [min(b[0] for b in boxes), min(b[1] for b in boxes), max(b[2] for b in boxes), max(b[3] for b in boxes)]
        self.blocks.append({'box': [round(v, 1) for v in box], 'lines': lines, **({'ruby': list(ruby)} if ruby else {})})

    def save(self, out, pid, scan=None):
        img = self.img
        if scan:
            img = img.filter(ImageFilter.GaussianBlur(0.6))
            grain = Image.effect_noise(img.size, 14).convert('RGB')
            img = Image.blend(img, grain, 0.08)
        img.save(f'{out}/{pid}.png')
        json.dump({'id': pid, 'lang': self.lang, 'width': img.width, 'height': img.height, 'blocks': self.blocks}, open(f'{out}/{pid}.json', 'w'), ensure_ascii=False)
        return {'id': pid, 'file': f'{pid}.png', 'lang': self.lang}


def scenery(p, rng, dark=True):
    """Something like a game's picture behind the text: soft shapes, no text."""
    w, h = p.img.size
    for _ in range(40):
        x, y, r = rng.randrange(w), rng.randrange(h), rng.randrange(30, 220)
        c = tuple(rng.randrange(20, 120) if dark else rng.randrange(120, 230) for _ in range(3))
        p.draw.ellipse((x - r, y - r, x + r, y + r), fill=c)
    p.img = p.img.filter(ImageFilter.GaussianBlur(14))
    p.draw = ImageDraw.Draw(p.img)


def chat(lang, dark):
    p = Picture(lang, (720, 1000), (18, 18, 22) if dark else (236, 229, 221))
    fnt, y = font(lang, 26), 40
    for text, mine in TEXT[lang]['chat']:
        lines = wrap(text, fnt, 430, lang)
        w = max(fnt.getlength(l) for _, l in lines) + 36
        h = len(lines) * 26 * 1.4 + 30
        x = 720 - w - 24 if mine else 24
        fill = ((0, 92, 75) if mine else (40, 44, 52)) if dark else ((217, 253, 211) if mine else (255, 255, 255))
        p.draw.rounded_rectangle((x, y, x + w, y + h), 16, fill=fill)
        p.paragraph(x + 18, y + 12, text, fnt, 430, (235, 235, 235) if dark else (20, 20, 20), 1.4)
        y += h + 26
    return p


def game(lang, rng):
    p = Picture(lang, (1280, 720), (30, 40, 60))
    scenery(p, rng)
    name, text = TEXT[lang]['game']
    for n, choice in enumerate(TEXT[lang]['choices']):
        p.draw.rounded_rectangle((900, 200 + n * 74, 1220, 256 + n * 74), 8, fill=(245, 240, 225))
        p.paragraph(924, 210 + n * 74, choice, font(lang, 26), 290, (60, 40, 20))
    p.draw.rounded_rectangle((80, 480, 1200, 700), 14, fill=(12, 14, 30), outline=(220, 220, 240), width=4)
    p.paragraph(120, 500, name, font(lang, 28, weight='Bold'), 400, (255, 220, 120))
    p.paragraph(120, 556, text, font(lang, 32), 1040, (250, 250, 250), 1.4)
    return p


def sign(lang, n, rng):
    p = Picture(lang, (900, 640), (120, 140, 120))
    scenery(p, rng, False)
    lines = TEXT[lang]['sign'][n]
    back, ink = [((250, 200, 20), (20, 20, 20)), ((20, 70, 150), (255, 255, 255))][n]
    p.draw.rounded_rectangle((110, 130, 790, 510), 24, fill=back, outline=ink, width=8)
    big = font(lang, 84 if lang != 'de' or n == 0 else 66, weight='Bold')
    if n == 0 and len(lines) == 2:
        p.paragraph(140, 200, ' '.join(lines), big, 620, ink, 1.4, 'centre')
    else:
        y = p.paragraph(140, 200, lines[0], big, 620, ink, 1.5, 'centre')
        for l in lines[1:]:
            p.paragraph(140, y + 30, l, font(lang, 40), 620, ink, 1.4, 'centre')
    return p


def book(lang, cols):
    w, h = 1240, 1754
    p = Picture(lang, (w, h), (246, 243, 236))
    ink, size = (38, 34, 32), 30 if cols == 2 else 36
    y = 130
    p.paragraph(120, y, TEXT[lang]['title'], font(lang, 54, 'Serif', 'Bold'), 1000, ink, 1.4, 'centre')
    fnt = font(lang, size, 'Serif')
    width = 1000 if cols == 1 else 470
    x, top, spacing = 120, 270, 2.0 if lang == 'ja' else 1.5
    paras = TEXT[lang]['book'] if cols == 1 else TEXT[lang]['book'] * 2
    y = top
    for n, text in enumerate(paras):
        if cols == 2 and n == len(paras) // 2:
            x, y = 650, top
        y = p.paragraph(x, y, text, fnt, width, ink, spacing) + size * 0.9
    return p


def vertical(lang='ja'):
    p = Picture(lang, (1180, 1680), (246, 243, 236))
    right = 1060
    right = p.columns(right, 170, TEXT[lang]['title'], 52, 900, (38, 34, 32)) - 60
    for text in TEXT[lang]['book']:
        right = p.columns(right, 170, text, 34, 1200, (38, 34, 32)) - 24
    return p


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', required=True)
    args = ap.parse_args()
    os.makedirs(args.out, exist_ok=True)
    rng, index = random.Random(12), []
    for lang in ('de', 'zh-Hans', 'ja'):
        index += [chat(lang, False).save(args.out, f'chat-{lang}-light'), chat(lang, True).save(args.out, f'chat-{lang}-dark'), game(lang, rng).save(args.out, f'game-{lang}')]
        index += [sign(lang, n, rng).save(args.out, f'sign-{lang}-{n}') for n in (0, 1)]
        index += [book(lang, n).save(args.out, f'book-{lang}-{n}', scan=True) for n in (1, 2)]
    index.append(vertical().save(args.out, 'book-ja-vertical', scan=True))
    json.dump(index, open(f'{args.out}/index.json', 'w'), ensure_ascii=False, indent=1)
    print(len(index), 'pictures')


if __name__ == '__main__':
    main()
