#!/usr/bin/env python3
"""
Synthetic manga pages with known text, for the manga page reader's benchmark (manga-ocr-bench.mjs)
and its browser check (wave10-manga-ocr.mjs). W49, wave 10.

Each page is drawn with Pillow (needs libraqm for vertical text, `features.check('raqm')`) in open
fonts (Noto Sans / Serif CJK, OFL): panels with line art, screentone and speed lines; speech bubbles
and caption boxes with vertical columns (Japanese, traditional Chinese) or horizontal lines
(simplified Chinese, German, some Japanese); furigana beside kanji; sound effects and small side
text outside the bubbles. Some pages are scaled down and saved as JPEG, like a scan.

Writes, for every page, `<id>.png|jpg` and `<id>.json` in the shape of `MangaPageText`
(lib/manga/types.ts) plus `kind` per block ('bubble' | 'caption' | 'sfx' | 'side') and `lang`, and
`index.json` listing them. All text here was written for this benchmark (no third-party text).

  python3 make-pages.py --out target/wave10/w49/bench/synth [--seed 7] [--only ja-v] [--count N]
  python3 make-pages.py --out DIR --demo     # the one page of the browser check
  python3 make-pages.py --out DIR --hand FONTS  # W65 (MANGA-12): pages whose side text is written by hand
                                             # and whose sound effects are drawn; FONTS holds the open
                                             # handwriting fonts named in HAND_FONTS (Google Fonts, OFL)
"""
import argparse
import json
import math
import os
import random

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont, features

SANS = '/usr/share/fonts/noto-cjk/NotoSansCJK-{}.ttc'
SERIF = '/usr/share/fonts/noto-cjk/NotoSerifCJK-{}.ttc'
# Index inside the collections: JP 0, KR 1, SC 2, TC 3.
FACE = {'ja': 0, 'zh-Hans': 2, 'zh-Hant': 3, 'de': 0}

JA = [
    '{今日|きょう}は{本当|ほんとう}に{楽|たの}しかったね！',
    'ちょっと{待|ま}って、どこへ{行|い}くの？',
    '{俺|おれ}が{必|かなら}ず{守|まも}ってみせる。',
    '{先生|せんせい}、{宿題|しゅくだい}を{忘|わす}れました…',
    'そんなこと、{絶対|ぜったい}に{許|ゆる}さない！',
    '{明日|あした}の{朝|あさ}、{駅|えき}で{会|あ}おう。',
    '{雨|あめ}が{降|ふ}ってきたから{傘|かさ}を{持|も}っていこう。',
    'なんで{黙|だま}ってたんだよ！',
    '{大丈夫|だいじょうぶ}、{私|わたし}がついてるから。',
    'この{町|まち}には{不思議|ふしぎ}な{噂|うわさ}がある。',
    '{早|はや}く{逃|に}げろ！{危|あぶ}ないぞ！',
    '{昔|むかし}、ここに{大|おお}きな{城|しろ}があったらしい。',
    'お{腹|なか}すいた～。{何|なに}か{食|た}べに{行|い}こうよ。',
    '{君|きみ}の{夢|ゆめ}は{何|なん}だい？',
    '{約束|やくそく}したじゃないか！',
    '{電車|でんしゃ}に{乗|の}り{遅|おく}れちゃった。',
    '{冗談|じょうだん}だろ？{本気|ほんき}で{言|い}ってるのか？',
    '{一緒|いっしょ}に{帰|かえ}ろう。',
    '{彼女|かのじょ}の{笑顔|えがお}が{忘|わす}れられない。',
    '{全部|ぜんぶ}{俺|おれ}のせいだ…',
    '{静|しず}かにしてくれ。{今|いま}、{考|かんが}えてるんだ。',
    '{部屋|へや}の{鍵|かぎ}をなくしたみたい。',
    '{試合|しあい}は{絶対|ぜったい}に{勝|か}つぞ！',
    '{誰|だれ}かいるのか？',
    '{猫|ねこ}が{窓|まど}から{飛|と}び{出|だ}した！',
    '{手紙|てがみ}を{読|よ}んでくれてありがとう。',
    'それは{秘密|ひみつ}です。',
    '{海|うみ}に{行|い}きたいなあ。',
    '{信|しん}じられない…{夢|ゆめ}みたいだ。',
    '{準備|じゅんび}はできたか？{出発|しゅっぱつ}するぞ。',
    '{遅刻|ちこく}するよ、{急|いそ}いで！',
    '{昨日|きのう}の{夜|よる}、{変|へん}な{音|おと}を{聞|き}いた。',
    '{何|なに}も{言|い}わなくていい。',
    '{魔法|まほう}なんて{存在|そんざい}しないよ。',
    '{父|ちち}の{仕事|しごと}を{手伝|てつだ}っている。',
    'もう{二度|にど}と{会|あ}えないのかな。',
    '{頑張|がんば}れ！あと{少|すこ}しだ！',
    'ここはどこ？{私|わたし}は{誰|だれ}？',
    '{花火|はなび}、{綺麗|きれい}だったね。',
    '{勝手|かって}に{決|き}めるなよ！',
    'コーヒーとケーキをください。',
    'このゲーム、めちゃくちゃ{面白|おもしろ}い！',
    'ドアを{開|あ}けて！',
    'テレビのニュースを{見|み}た？',
]
ZH_HANT = [
    '你今天怎麼這麼晚才回來？', '我們一起去吃飯吧！', '這件事你不要告訴別人。', '等一下，我馬上就來。',
    '我絕對不會放棄的！', '他是我最好的朋友。', '外面在下大雨，帶把傘吧。', '你到底想說什麼？',
    '這裡的風景真美啊。', '明天見，路上小心。', '我不相信你說的話。', '快跑！他們追上來了！',
    '對不起，都是我的錯。', '這本書非常有意思。', '你還記得那個約定嗎？', '我肚子好餓，有什麼吃的？',
    '老師說明天要考試。', '別擔心，一切都會好起來的。', '誰在那裡？', '我終於找到你了！',
]
ZH_HANS = [
    '你今天怎么这么晚才回来？', '我们一起去吃饭吧！', '这件事你不要告诉别人。', '等一下，我马上就来。',
    '我绝对不会放弃的！', '他是我最好的朋友。', '外面在下大雨，带把伞吧。', '你到底想说什么？',
    '这里的风景真美啊。', '明天见，路上小心。', '我不相信你说的话。', '快跑！他们追上来了！',
    '对不起，都是我的错。', '这本书非常有意思。', '你还记得那个约定吗？', '我肚子好饿，有什么吃的？',
    '老师说明天要考试。', '别担心，一切都会好起来的。', '谁在那里？', '我终于找到你了！',
]
DE = [
    'Warte! Wo gehst du hin?', 'Ich habe es dir doch gesagt!', 'Das glaube ich einfach nicht.',
    'Morgen fahren wir ans Meer.', 'Hast du meinen Schlüssel gesehen?', 'Schnell, wir müssen hier weg!',
    'Was für ein schöner Tag!', 'Ich bin gleich wieder da.', 'Das ist unser Geheimnis.',
    'Keine Angst, ich helfe dir.', 'Wer hat den Kuchen gegessen?', 'Endlich habe ich dich gefunden!',
    'Heute Abend gehen wir ins Kino.', 'Das war knapp!', 'Lass mich in Ruhe!', 'Ich verstehe kein Wort.',
    'Komm, wir spielen Fußball!', 'Die Prüfung war gar nicht so schwer.', 'Wo ist denn die Katze?',
    'Vielen Dank für deine Hilfe!',
]
SFX = {'ja': ['ドドド', 'バン！', 'ゴゴゴ', 'ガシャン', 'ドキドキ', 'ザワザワ'], 'zh-Hant': ['砰！', '轟', '咚咚'], 'zh-Hans': ['砰！', '轰', '咚咚'], 'de': ['KRACH!', 'BUMM!', 'PENG!']}
SIDE = {'ja': ['（はぁ…）', 'まったく', 'ふふっ'], 'zh-Hant': ['（唉…）', '真是的'], 'zh-Hans': ['（唉…）', '真是的'], 'de': ['(seufz)', 'na toll']}
# Line starts that vertical and horizontal Japanese / Chinese typesetting avoids (kinsoku).
NO_START = set('、。，．！？」』）〉》】…ーっゃゅょァィゥェォッャュョ～!?,.')


def parse_ruby(markup):
    """'{今日|きょう}は' -> text '今日は', ruby [(0, 2, 'きょう')]."""
    text, ruby, i = '', [], 0
    while i < len(markup):
        if markup[i] == '{':
            j = markup.index('}', i)
            base, reading = markup[i + 1:j].split('|')
            ruby.append((len(text), len(text) + len(base), reading))
            text += base
            i = j + 1
        else:
            text += markup[i]
            i += 1
    return text, ruby


def split_columns(text, ruby, per):
    """Cuts text into columns of at most `per` characters, never inside a ruby span or before a no-start character."""
    spans = [(s, e) for s, e, _ in ruby]
    cuts, start = [], 0
    while len(text) - start > per:
        cut = start + per
        moved = True
        while moved and cut > start + 1:
            moved = False
            for s, e in spans:
                if s < cut < e:
                    cut = s
                    moved = True
            if cut < len(text) and text[cut] in NO_START:
                cut -= 1
                moved = True
        if cut <= start:
            cut = start + per
        cuts.append(cut)
        start = cut
    bounds = [0, *cuts, len(text)]
    return [(bounds[k], bounds[k + 1]) for k in range(len(bounds) - 1)]


def font(kind, weight, size, lang):
    path = (SANS if kind == 'sans' else SERIF).format(weight)
    return ImageFont.truetype(path, size, index=FACE[lang])


class Page:
    def __init__(self, rng, width, height, lang):
        self.rng, self.width, self.height, self.lang = rng, width, height, lang
        self.img = Image.new('L', (width, height), 255)
        self.draw = ImageDraw.Draw(self.img)
        self.blocks = []
        self.taken = []

    # ------------------------------------------------------------------ art
    def panels(self):
        rng = self.rng
        m, gut = 36, rng.randint(14, 24)
        rows = rng.choice([3, 3, 4])
        weights = [rng.uniform(0.8, 1.4) for _ in range(rows)]
        total = self.height - 2 * m - gut * (rows - 1)
        y, out = m, []
        for r in range(rows):
            h = int(total * weights[r] / sum(weights))
            cols = rng.choice([1, 2, 2])
            split = rng.uniform(0.38, 0.62)
            x0, x1 = m, self.width - m
            if cols == 1:
                out.append((x0, y, x1, y + h))
            else:
                mid = int(x0 + (x1 - x0 - gut) * split)
                # right panel first: Japanese pages are read right to left
                out.append((mid + gut, y, x1, y + h))
                out.append((x0, y, mid, y + h))
            y += h + gut
        return out

    def art(self, box):
        rng = self.rng
        x0, y0, x1, y1 = box
        w, h = x1 - x0, y1 - y0
        layer = Image.new('L', (w, h), 255)
        d = ImageDraw.Draw(layer)
        style = rng.random()
        if style < 0.3:  # screentone
            step = rng.randint(5, 8)
            r = rng.uniform(0.8, 1.8)
            ty = rng.randint(0, h // 2)
            for yy in range(ty, h, step):
                for xx in range((yy // step) % 2 * step // 2, w, step):
                    d.ellipse((xx - r, yy - r, xx + r, yy + r), fill=rng.choice([60, 90]))
        if rng.random() < 0.35:  # speed lines
            cx, cy = rng.uniform(0, w), rng.uniform(0, h)
            for _ in range(rng.randint(40, 90)):
                a = rng.uniform(0, 2 * math.pi)
                r0 = rng.uniform(0.25, 0.5) * max(w, h)
                d.line((cx + math.cos(a) * r0, cy + math.sin(a) * r0, cx + math.cos(a) * 2 * max(w, h), cy + math.sin(a) * 2 * max(w, h)), fill=0, width=rng.randint(1, 2))
        for _ in range(rng.randint(4, 12)):  # strokes: hair, folds, scenery
            px, py = rng.uniform(0, w), rng.uniform(0, h)
            pts = []
            a = rng.uniform(0, 2 * math.pi)
            for k in range(rng.randint(6, 18)):
                a += rng.uniform(-0.5, 0.5)
                px += math.cos(a) * rng.uniform(8, 30)
                py += math.sin(a) * rng.uniform(8, 30)
                pts.append((px, py))
            d.line(pts, fill=0, width=rng.randint(1, 4), joint='curve')
        for _ in range(rng.randint(0, 3)):  # shapes: heads, windows, black fills
            cx, cy, r = rng.uniform(0, w), rng.uniform(0, h), rng.uniform(20, 90)
            if rng.random() < 0.5:
                d.ellipse((cx - r, cy - r * rng.uniform(0.7, 1.3), cx + r, cy + r), outline=0, width=rng.randint(2, 4), fill=255 if rng.random() < 0.7 else 0)
            else:
                d.rectangle((cx - r, cy - r / 2, cx + r, cy + r / 2), outline=0, width=rng.randint(2, 3))
        if rng.random() < 0.4:  # hatching
            hx, hy = rng.uniform(0, w * 0.7), rng.uniform(0, h * 0.7)
            for k in range(rng.randint(8, 25)):
                d.line((hx + k * 6, hy, hx + k * 6 + 30, hy + 50), fill=0, width=1)
        self.img.paste(layer, (x0, y0))
        self.draw.rectangle(box, outline=0, width=4)

    # ------------------------------------------------------------------ text
    def free(self, rect, pad=6):
        x0, y0, x1, y1 = rect
        return all(x1 + pad < a or x0 - pad > c or y1 + pad < b or y0 - pad > e for a, b, c, e in self.taken)

    def vertical_block(self, panel, markup, size, face, weight, with_ruby, shape='bubble'):
        rng, lang = self.rng, self.lang
        text, ruby = parse_ruby(markup)
        if not with_ruby:
            ruby = []
        px0, py0, px1, py1 = panel
        track = rng.uniform(0.0, 0.08)
        adv = size * (1 + track)
        pitch = size * (1.55 if ruby else rng.uniform(1.25, 1.45))
        best = None
        for per in range(min(len(text), 9), 2, -1):
            cols = split_columns(text, ruby, per)
            n = max(e - s for s, e in cols)
            tw, th = (len(cols) - 1) * pitch + size, n * adv
            bw, bh = (tw * 1.5 + 30, th * 1.32 + 30) if shape == 'bubble' else (tw + 26, th + 26)
            if bw < (px1 - px0) - 20 and bh < (py1 - py0) - 20:
                best = (cols, tw, th, bw, bh)
                if bh / max(bw, 1) < 2.2:
                    break
        if not best:
            return False
        cols, tw, th, bw, bh = best
        for _ in range(40):
            bx = rng.uniform(px0 + 10, px1 - 10 - bw)
            by = rng.uniform(py0 + 10, py1 - 10 - bh)
            if self.free((bx, by, bx + bw, by + bh)):
                break
        else:
            return False
        self.taken.append((bx, by, bx + bw, by + bh))
        if shape == 'bubble':
            tail = [(bx + bw * rng.uniform(0.3, 0.7), by + bh * 0.9), (bx + bw * rng.uniform(0.2, 0.8), by + bh + rng.uniform(10, 30)), (bx + bw * rng.uniform(0.3, 0.7) + 18, by + bh * 0.88)]
            self.draw.polygon(tail, fill=255, outline=0, width=3)
            self.draw.ellipse((bx, by, bx + bw, by + bh), fill=255, outline=0, width=3)
        else:
            self.draw.rectangle((bx, by, bx + bw, by + bh), fill=255, outline=0, width=3)
        f = font(face, weight, size, lang)
        rf = font(face, 'Regular' if weight != 'Bold' else 'Medium', max(9, round(size * 0.5)), lang)
        right = bx + (bw + tw) / 2 - size
        top = by + (bh - th) / 2
        lines, quads, rubies = [], [], []
        for k, (s, e) in enumerate(cols):
            x = right - k * pitch
            for i, ch in enumerate(text[s:e]):
                self.draw.text((x, top + i * adv), ch, font=f, fill=0, direction='ttb', features=['vert'])
            lines.append(text[s:e])
            y1 = top + (e - s) * adv
            quads.append([[x, top], [x + size, top], [x + size, y1], [x, y1]])
            for rs, re_, reading in ruby:
                if s <= rs < e:
                    ys, ye = top + (rs - s) * adv, top + (re_ - s) * adv
                    rsize = rf.size
                    span = len(reading) * rsize
                    ry = (ys + ye) / 2 - span / 2
                    step = rsize if span <= (ye - ys) + rsize else max(rsize * 0.85, (ye - ys + rsize) / len(reading))
                    for j, ch in enumerate(reading):
                        self.draw.text((x + size + 1, ry + j * step), ch, font=rf, fill=0, direction='ttb', features=['vert'])
                    rubies.append({'line': k, 'start': rs - s, 'end': re_ - s, 'reading': reading})
        xs = [p[0] for q in quads for p in q]
        ys = [p[1] for q in quads for p in q]
        self.blocks.append({'kind': shape, 'box': [min(xs), min(ys), max(xs) + (rf.size + 2 if rubies else 0), max(ys)], 'vertical': True, 'fontSize': size, 'lines': lines, 'linesCoords': quads, 'ruby': rubies})
        return True

    def horizontal_block(self, panel, markup, size, face, weight, with_ruby, shape='bubble'):
        rng, lang = self.rng, self.lang
        text, ruby = parse_ruby(markup)
        if not with_ruby:
            ruby = []
        px0, py0, px1, py1 = panel
        f = font(face, weight, size, lang)
        rf = font(face, 'Regular', max(9, round(size * 0.5)), lang)
        if lang == 'de' and rng.random() < 0.5:
            text = text.upper()  # comic lettering
        lead = size * (1.75 if ruby else rng.uniform(1.3, 1.5))
        best = None
        if lang == 'de':
            words = text.split(' ')
            for per in range(len(text), 5, -1):
                rows, cur = [], ''
                for w in words:
                    if cur and len(cur) + 1 + len(w) > per:
                        rows.append(cur)
                        cur = w
                    else:
                        cur = f'{cur} {w}' if cur else w
                rows.append(cur)
                spans, pos = [], 0
                for r in rows:
                    spans.append((pos, pos + len(r)))
                    pos += len(r) + 1
                tw = max(self.draw.textlength(r, font=f) for r in rows)
                th = (len(rows) - 1) * lead + size
                bw, bh = (tw * 1.35 + 34, th * 1.6 + 30) if shape == 'bubble' else (tw + 26, th + 26)
                if bw < (px1 - px0) - 20 and bh < (py1 - py0) - 20:
                    best = (spans, tw, th, bw, bh)
                    if bw / bh < 2.6:
                        break
        else:
            for per in range(min(len(text), 12), 2, -1):
                spans = split_columns(text, ruby, per)
                tw = max(self.draw.textlength(text[s:e], font=f) for s, e in spans)
                th = (len(spans) - 1) * lead + size
                bw, bh = (tw * 1.35 + 34, th * 1.6 + 30) if shape == 'bubble' else (tw + 26, th + 26)
                if bw < (px1 - px0) - 20 and bh < (py1 - py0) - 20:
                    best = (spans, tw, th, bw, bh)
                    if bw / bh < 2.6:
                        break
        if not best:
            return False
        spans, tw, th, bw, bh = best
        for _ in range(40):
            bx = rng.uniform(px0 + 10, px1 - 10 - bw)
            by = rng.uniform(py0 + 10, py1 - 10 - bh)
            if self.free((bx, by, bx + bw, by + bh)):
                break
        else:
            return False
        self.taken.append((bx, by, bx + bw, by + bh))
        if shape == 'bubble':
            tail = [(bx + bw * 0.4, by + bh * 0.9), (bx + bw * rng.uniform(0.2, 0.8), by + bh + rng.uniform(10, 30)), (bx + bw * 0.55, by + bh * 0.9)]
            self.draw.polygon(tail, fill=255, outline=0, width=3)
            self.draw.ellipse((bx, by, bx + bw, by + bh), fill=255, outline=0, width=3)
        else:
            self.draw.rectangle((bx, by, bx + bw, by + bh), fill=255, outline=0, width=3)
        lines, quads, rubies = [], [], []
        top = by + (bh - th) / 2 + (size * 0.35 if ruby else 0)
        for k, (s, e) in enumerate(spans):
            row = text[s:e]
            lw = self.draw.textlength(row, font=f)
            x = bx + (bw - lw) / 2
            y = top + k * lead
            # Noto CJK's ascent: the ink of a line drawn at y starts about 0.15 em lower.
            self.draw.text((x, y - size * 0.15), row, font=f, fill=0)
            lines.append(row)
            quads.append([[x, y], [x + lw, y], [x + lw, y + size], [x, y + size]])
            for rs, re_, reading in ruby:
                if s <= rs < e:
                    xs = x + self.draw.textlength(text[s:rs], font=f)
                    xe = x + self.draw.textlength(text[s:re_], font=f)
                    rw = self.draw.textlength(reading, font=rf)
                    self.draw.text(((xs + xe) / 2 - rw / 2, y - rf.size - 2 - rf.size * 0.15), reading, font=rf, fill=0)
                    rubies.append({'line': k, 'start': rs - s, 'end': re_ - s, 'reading': reading})
        xs = [p[0] for q in quads for p in q]
        ys = [p[1] for q in quads for p in q]
        self.blocks.append({'kind': shape, 'box': [min(xs), min(ys) - (rf.size + 2 if rubies else 0), max(xs), max(ys)], 'vertical': False, 'fontSize': size, 'lines': lines, 'linesCoords': quads, 'ruby': rubies})
        return True

    def sfx(self, panel, word, kind='sfx'):
        """A sound effect (big, bold, tilted, outlined) or small side text, drawn over the art."""
        rng, lang = self.rng, self.lang
        px0, py0, px1, py1 = panel
        size = rng.randint(54, 90) if kind == 'sfx' else rng.randint(15, 20)
        f = font('sans', 'Black' if kind == 'sfx' else 'Light', size, lang)
        vertical = lang in ('ja', 'zh-Hant') and rng.random() < 0.5
        tmp = Image.new('L', (size * (len(word) + 2), size * (len(word) + 2)), 0)
        td = ImageDraw.Draw(tmp)
        if vertical:
            td.text((size, size // 2), word, font=f, fill=255, direction='ttb', features=['vert'], stroke_width=4 if kind == 'sfx' else 0, stroke_fill=128)
        else:
            td.text((size // 2, size // 2), word, font=f, fill=255, stroke_width=4 if kind == 'sfx' else 0, stroke_fill=128)
        bb = tmp.getbbox()
        if not bb:
            return False
        tmp = tmp.crop(bb)
        if kind == 'sfx':
            tmp = tmp.rotate(rng.uniform(-18, 18), expand=True, resample=Image.BICUBIC)
        w, h = tmp.size
        if w > px1 - px0 - 20 or h > py1 - py0 - 20:
            return False
        for _ in range(30):
            x = rng.uniform(px0 + 10, px1 - 10 - w)
            y = rng.uniform(py0 + 10, py1 - 10 - h)
            if self.free((x, y, x + w, y + h), pad=2):
                break
        else:
            return False
        self.taken.append((x, y, x + w, y + h))
        # 255 = letter (black), 128 = outline (white)
        ink = tmp.point(lambda v: 255 if v > 190 else 0)
        halo = tmp.point(lambda v: 255 if 60 < v <= 190 else 0)
        self.img.paste(255, (int(x), int(y)), halo)
        self.img.paste(0, (int(x), int(y)), ink)
        self.blocks.append({'kind': kind, 'box': [x, y, x + w, y + h], 'vertical': vertical, 'fontSize': size, 'lines': [word], 'linesCoords': [[[x, y], [x + w, y], [x + w, y + h], [x, y + h]]], 'ruby': []})
        return True


    def note(self, panel, word, fonts):
        """W65: a side note written by hand: a handwriting font, small, a little tilted, each letter a
        little off its line, over the art."""
        rng = self.rng
        size = rng.randint(17, 28)
        f = ImageFont.truetype(rng.choice(fonts['note'][self.lang]), size)
        vertical = self.lang in ('ja', 'zh-Hant') and rng.random() < 0.6
        letters = self.letters(word, lambda _: f, vertical, size, lambda: (rng.uniform(-0.05, 0.05) * size, rng.uniform(-0.04, 0.04) * size, 1.0, rng.uniform(-4, 4)))
        return self.place(panel, letters.rotate(rng.uniform(-7, 7), expand=True, resample=Image.BICUBIC), word, 'hand', vertical, size)

    def drawn(self, panel, word, fonts):
        """W65: a sound effect as artists draw them: every letter with its own size, tilt and place, bent
        strokes, solid black or white with a drawn outline."""
        rng = self.rng
        size = rng.randint(56, 110)
        path = rng.choice(fonts['effect'][self.lang])
        vertical = self.lang in ('ja', 'zh-Hant') and rng.random() < 0.6
        im = self.letters(word, lambda k: ImageFont.truetype(path, max(8, int(size * k))), vertical, size, lambda: (rng.uniform(-0.18, 0.18) * size, rng.uniform(-0.1, 0.1) * size, rng.uniform(0.7, 1.35), rng.uniform(-22, 22)), outline=rng.random() < 0.5)
        # bent strokes: rows and columns moved along slow waves
        import numpy as np
        a = np.asarray(im)
        h, w = a.shape
        yy, xx = np.mgrid[0:h, 0:w]
        amp, wave = rng.uniform(2, 5), rng.uniform(45, 90)
        p1, p2 = rng.uniform(0, 6.28), rng.uniform(0, 6.28)
        sx = np.clip(xx + amp * np.sin(yy / wave * 6.28 + p1), 0, w - 1).astype(int)
        sy = np.clip(yy + amp * np.sin(xx / wave * 6.28 + p2), 0, h - 1).astype(int)
        return self.place(panel, Image.fromarray(a[sy, sx]).rotate(rng.uniform(-20, 20), expand=True, resample=Image.BICUBIC), word, 'drawn', vertical, size)

    def letters(self, word, font_of, vertical, size, jitter, outline=False):
        """The word letter by letter: 255 where ink goes, 128 where paper covers the art."""
        side = int(size * (len(word) + 2) * 1.5)
        im = Image.new('L', (side, side) if not vertical else (int(size * 3.2), side), 0)
        at = size
        for ch in word:
            dx, dy, k, turn = jitter()
            f = font_of(k)
            step = f.getlength(ch) if not vertical else size * k
            cell = Image.new('L', (int(size * 2.4), int(size * 2.4)), 0)
            d = ImageDraw.Draw(cell)
            o = (size * 1.2, size * 1.2)
            edge = max(2, size // 22)
            if outline:
                d.text(o, ch, font=f, fill=128, anchor='mm', stroke_width=edge, stroke_fill=255)
            else:
                d.text(o, ch, font=f, fill=255, anchor='mm', stroke_width=edge if size > 40 else 0, stroke_fill=128)
            cell = cell.rotate(turn, resample=Image.BICUBIC)
            c = at + step / 2
            x, y = (im.width / 2 + dx, c + dy) if vertical else (c + dx, size * 1.6 + dy)
            # (the lighter of the two: no letter covers its neighbour's strokes)
            spot = (int(x - cell.width / 2), int(y - cell.height / 2))
            under = im.crop((*spot, spot[0] + cell.width, spot[1] + cell.height))
            im.paste(ImageChops.lighter(under, cell), spot)
            at += step * 1.02
        return im.crop(im.getbbox())

    def place(self, panel, tmp, word, kind, vertical, size):
        rng = self.rng
        px0, py0, px1, py1 = panel
        w, h = tmp.size
        if w > px1 - px0 - 20 or h > py1 - py0 - 20:
            return False
        for _ in range(40):
            x = rng.uniform(px0 + 10, px1 - 10 - w)
            y = rng.uniform(py0 + 10, py1 - 10 - h)
            if self.free((x, y, x + w, y + h), pad=2):
                break
        else:
            return False
        self.taken.append((x, y, x + w, y + h))
        if kind == 'hand':
            # a pen's strokes, smooth; on most pages the art is kept off them a little
            if rng.random() < 0.6:
                self.img.paste(255, (int(x), int(y)), tmp.filter(ImageFilter.MaxFilter(5)).point(lambda v: 255 if v > 60 else 0))
            self.img.paste(0, (int(x), int(y)), tmp.point(lambda v: min(255, int(v * 1.4))))
        else:
            self.img.paste(255, (int(x), int(y)), tmp.point(lambda v: 255 if 60 < v <= 190 else 0))
            self.img.paste(0, (int(x), int(y)), tmp.point(lambda v: 255 if v > 190 else 0))
        self.blocks.append({'kind': kind, 'box': [x, y, x + w, y + h], 'vertical': vertical, 'fontSize': size, 'lines': [word], 'linesCoords': [[[x, y], [x + w, y], [x + w, y + h], [x, y + h]]], 'ruby': []})
        return True


# W65: side notes as authors write them beside a figure, longer than SIDE's sighs.
NOTES = {
    'ja': ['ねむい…', 'またか', 'お腹すいた', '聞いてない', 'さっき食べたのに', '内緒だよ', 'うそつき', 'やれやれ', '本当かな？', 'もう帰りたい'],
    'zh-Hant': ['好睏…', '又來了', '肚子餓了', '根本沒在聽', '這是祕密', '騙人的吧', '好想回家'],
    'zh-Hans': ['好困…', '又来了', '肚子饿了', '根本没在听', '这是秘密', '骗人的吧', '好想回家'],
    'de': ['schon wieder', 'so müde...', 'hört nicht zu', 'psst, geheim', 'ich will heim', 'von wegen!', 'Hunger'],
}
HAND_FONTS = {
    'note': {'ja': ['Yomogi-Regular.ttf', 'KleeOne-Regular.ttf', 'HachiMaruPop-Regular.ttf'], 'zh-Hant': ['LongCang-Regular.ttf', 'MaShanZheng-Regular.ttf'], 'zh-Hans': ['LongCang-Regular.ttf', 'MaShanZheng-Regular.ttf'], 'de': ['PatrickHand-Regular.ttf', 'Kalam-Regular.ttf']},
    'effect': {'ja': ['ReggaeOne-Regular.ttf', 'YuseiMagic-Regular.ttf', 'RocknRollOne-Regular.ttf'], 'zh-Hant': ['MaShanZheng-Regular.ttf'], 'zh-Hans': ['MaShanZheng-Regular.ttf'], 'de': ['Bangers-Regular.ttf']},
}
HAND_SETS = [('hand-ja', 'ja', 'v', 0.6, 8), ('hand-zh', 'zh-Hans', 'h', 0, 4), ('hand-de', 'de', 'h', 0, 4)]


def make_page(rng, lang, mode, ruby_share, pid, hand=None):
    page = Page(rng, 1080, 1520, lang)
    pool = {'ja': JA, 'zh-Hant': ZH_HANT, 'zh-Hans': ZH_HANS, 'de': DE}[lang]
    panels = page.panels()
    for p in panels:
        page.art(p)
    for p in panels:
        for _ in range(rng.choice([1, 1, 2])):
            markup = rng.choice(pool)
            face = rng.choice(['sans', 'sans', 'serif'])
            weight = rng.choice(['Regular', 'Medium', 'Medium', 'Bold'])
            size = rng.randint(20, 32)
            shape = 'caption' if rng.random() < 0.15 else 'bubble'
            with_ruby = rng.random() < ruby_share
            vertical = mode == 'v' or (mode == 'mixed' and rng.random() < 0.7)
            (page.vertical_block if vertical else page.horizontal_block)(p, markup, size, face, weight, with_ruby, shape)
        if hand:
            for _ in range(rng.choice([1, 2])):
                page.note(p, rng.choice(NOTES[lang]), hand)
            if rng.random() < 0.7:
                page.drawn(p, rng.choice(SFX[lang]), hand)
            continue
        if rng.random() < 0.3:
            page.sfx(p, rng.choice(SFX[lang]), 'sfx')
        if rng.random() < 0.15:
            page.sfx(p, rng.choice(SIDE[lang]), 'side')
    # scan-like damage on some pages
    img, scale, ext = page.img, 1.0, 'png'
    roll = rng.random()
    if roll < 0.35:
        scale = rng.uniform(0.7, 0.85)
        img = img.resize((round(img.width * scale), round(img.height * scale)), Image.LANCZOS)
        ext = 'jpg'
    elif roll < 0.6:
        img = img.filter(ImageFilter.GaussianBlur(0.6))
        ext = 'jpg'
    blocks = []
    for b in page.blocks:
        s = lambda v: round(v * scale, 1)
        blocks.append({**b, 'box': [s(v) for v in b['box']], 'linesCoords': [[[s(x), s(y)] for x, y in q] for q in b['linesCoords']], 'fontSize': round(b['fontSize'] * scale)})
    return img, ext, {'id': pid, 'lang': lang, 'width': img.width, 'height': img.height, 'blocks': blocks}


SETS = [
    # id prefix, language, direction mode, share of blocks with furigana, pages
    ('ja-v', 'ja', 'v', 0.6, 14),
    ('ja-h', 'ja', 'mixed', 0.4, 4),
    ('zh-hant-v', 'zh-Hant', 'v', 0, 6),
    ('zh-hans-h', 'zh-Hans', 'h', 0, 6),
    ('de-h', 'de', 'h', 0, 6),
]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', required=True)
    ap.add_argument('--seed', type=int, default=7)
    ap.add_argument('--only')
    ap.add_argument('--count', type=int)
    ap.add_argument('--hand', help='the folder of handwriting fonts: makes the pages of HAND_SETS instead')
    ap.add_argument('--demo', action='store_true', help='the browser check page only')
    a = ap.parse_args()
    if not features.check('raqm'):
        raise SystemExit('Pillow without libraqm: vertical text cannot be drawn')
    os.makedirs(a.out, exist_ok=True)
    index = []
    if a.demo:
        rng = random.Random(a.seed)
        page = Page(rng, 900, 1200, 'ja')
        page.art((30, 30, 870, 1170))
        page.vertical_block((450, 60, 860, 620), '{今日|きょう}は{本当|ほんとう}に{楽|たの}しかったね！', 30, 'sans', 'Medium', True)
        page.vertical_block((40, 60, 440, 620), '{明日|あした}の{朝|あさ}、{駅|えき}で{会|あ}おう。', 30, 'sans', 'Medium', True)
        page.vertical_block((40, 640, 860, 1160), '{猫|ねこ}が{窓|まど}から{飛|と}び{出|だ}した！', 30, 'serif', 'Medium', True)
        truth = {'id': 'demo-ja', 'lang': 'ja', 'width': page.width, 'height': page.height, 'blocks': page.blocks}
        page.img.save(os.path.join(a.out, 'demo-ja.png'), optimize=True)
        json.dump(truth, open(os.path.join(a.out, 'demo-ja.json'), 'w'), ensure_ascii=False, indent=1)
        print(f'demo-ja: {len(page.blocks)} blocks')
        return
    hand = a.hand and {use: {l: [os.path.join(a.hand, n) for n in names] for l, names in by.items()} for use, by in HAND_FONTS.items()}
    for prefix, lang, mode, ruby_share, pages in HAND_SETS if hand else SETS:
        if a.only and prefix not in a.only.split(','):
            continue
        for n in range(a.count or pages):
            rng = random.Random(f'{a.seed}-{prefix}-{n}')
            pid = f'{prefix}-{n:02d}'
            img, ext, truth = make_page(rng, lang, mode, ruby_share, pid, hand)
            name = f'{pid}.{ext}'
            if ext == 'jpg':
                img.save(os.path.join(a.out, name), quality=rng.randint(68, 85))
            else:
                img.save(os.path.join(a.out, name), optimize=True)
            truth['file'] = name
            json.dump(truth, open(os.path.join(a.out, f'{pid}.json'), 'w'), ensure_ascii=False, indent=1)
            index.append({'id': pid, 'file': name, 'lang': lang, 'blocks': len(truth['blocks'])})
            print(f'{pid}: {len(truth["blocks"])} blocks ({ext})')
    json.dump(index, open(os.path.join(a.out, 'index.json'), 'w'), indent=1)


if __name__ == '__main__':
    main()
