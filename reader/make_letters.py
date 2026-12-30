"""Builds public/reader/letters.js: what each letter looks like in the fonts charts are usually set in, as tiny
10 x 12 pictures, so words can be read from PDFs whose letters were turned into drawings (outlined).
python3 make_letters.py > ../public/reader/letters.js   (needs Pillow, numpy and the fonts below)"""
from PIL import Image, ImageDraw, ImageFont
import numpy as np, json
L = '/usr/share/fonts/truetype/liberation/Liberation'
G = '/usr/share/texmf/fonts/opentype/public/tex-gyre/texgyre'
FONTS = [L + 'Serif-Regular.ttf', L + 'Serif-Italic.ttf', L + 'Serif-Bold.ttf', L + 'Serif-BoldItalic.ttf', L + 'Sans-Regular.ttf', L + 'Sans-Bold.ttf', L + 'Sans-Italic.ttf',
         G + 'schola-regular.otf', G + 'schola-italic.otf', G + 'pagella-regular.otf']
# second drawings of the same face (Times comes in several cuts whose e differs the most)
MORE = {0: [G + 'termes-regular.otf'], 1: [G + 'termes-italic.otf'], 2: [G + 'termes-bold.otf'], 4: [G + 'heros-regular.otf'], 5: [G + 'heros-bold.otf']}
CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789.,;:!?'\u2019\u201c\u201d()&/=~\u00a9"
W, H, S = 10, 12, 480
B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
out = []
for face, path in [(i, p) for i, p in enumerate(FONTS)] + [(i, p) for i, ps in MORE.items() for p in ps]:
    f = ImageFont.truetype(path, S)
    rows = [] if face >= len(out) else out[face]
    for ch in CHARS if face >= len(out) else 'abcdefghijklmnopqrstuvwxyzCGJQRSW1234567890':
        im = Image.new('L', (S * 2, S * 2), 0)
        ImageDraw.Draw(im).text((S // 2, S * 3 // 2), ch, font=f, fill=255, anchor='ls')
        a = np.asarray(im) / 255
        ys, xs = np.where(a > .5)
        if not len(ys): continue
        x0, x1, y0, y1 = xs.min(), xs.max() + 1, ys.min(), ys.max() + 1
        cell = a[y0:y1, x0:x1]
        g = np.asarray(Image.fromarray((cell * 255).astype('uint8')).resize((W, H), Image.BOX)) / 255
        q = np.clip((g * 7.999).astype(int), 0, 7).ravel()
        bits = ''.join(B64[q[i] * 8 + q[i + 1]] for i in range(0, W * H, 2))
        # box in thousandths of the type size: left, bottom, right, top (baseline 0, up), then the advance
        rows.append([ch, *[round(1000 * v / S) for v in (x0 - S // 2, S * 3 // 2 - y1, x1 - S // 2, S * 3 // 2 - y0)], round(1000 * f.getlength(ch) / S), bits])
    if face >= len(out): out.append(rows)
print('/* Made by reader/make_letters.py: letters of common chart fonts as 10 x 12 pictures. [letter, left, bottom, right, top, advance, picture] */')
print('export const LETTERS = ' + json.dumps(out, ensure_ascii=False, separators=(',', ':')) + ';')
