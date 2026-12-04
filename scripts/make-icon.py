# App icon: Winamp-chrome squircle with a black LCD and a classic spectrum. Output: build/icon.png (1024²)
import math, os
from PIL import Image, ImageDraw, ImageFilter
S = 1024
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
img = Image.new('RGBA', (S, S), (0, 0, 0, 0))
m = 100; r = 185
body = Image.new('RGBA', (S, S), (0, 0, 0, 0))
d = ImageDraw.Draw(body)
d.rounded_rectangle((m, m, S - m, S - m), r, fill=(41, 41, 59, 255))
# bevel
d.rounded_rectangle((m, m, S - m, S - m), r, outline=(107, 107, 142, 255), width=10)
d.rounded_rectangle((m + 10, m + 10, S - m - 10, S - m - 10), r - 10, outline=(12, 12, 20, 255), width=8)
shadow = Image.new('RGBA', (S, S), (0, 0, 0, 0))
ImageDraw.Draw(shadow).rounded_rectangle((m, m + 14, S - m, S - m + 14), r, fill=(0, 0, 0, 140))
img.alpha_composite(shadow.filter(ImageFilter.GaussianBlur(18)))
img.alpha_composite(body)
d = ImageDraw.Draw(img)
# gold title stripes
x0, x1 = m + 70, S - m - 70
for y in range(m + 70, m + 150, 8):
    d.rectangle((x0, y, x1, y + 3), fill=(220, 198, 125, 255))
    d.rectangle((x0, y + 4, x1, y + 7), fill=(111, 95, 43, 255))
# LCD
lx0, ly0, lx1, ly1 = m + 70, m + 190, S - m - 70, S - m - 80
d.rectangle((lx0 - 6, ly0 - 6, lx1 + 6, ly1 + 6), fill=(12, 12, 20, 255))
d.rectangle((lx0, ly0, lx1, ly1), fill=(0, 0, 0, 255))
VIS = ['#ef3110', '#ce2910', '#d65a00', '#d68100', '#d69900', '#c6aa00', '#a6b500', '#84c600', '#5ece10', '#29ce10', '#2ab510', '#189410']
heights = [0.55, 0.82, 0.95, 0.7, 0.5, 0.62, 0.78, 0.45, 0.33, 0.52, 0.28, 0.2]
n = len(heights); pad = 34
bw = (lx1 - lx0 - 2 * pad) / n
rows = 22
rh = (ly1 - ly0 - 2 * pad) / rows
for i, h in enumerate(heights):
    bx = lx0 + pad + i * bw
    lit = int(h * rows)
    for rI in range(lit):
        c = VIS[min(len(VIS) - 1, int((1 - rI / rows) * len(VIS)))]
        c = VIS[len(VIS) - 1 - min(len(VIS) - 1, int(rI / rows * len(VIS)))]
        y1 = ly1 - pad - rI * rh
        d.rectangle((bx + 4, y1 - rh + 4, bx + bw - 6, y1), fill=c)
    py = ly1 - pad - min(rows - 1, lit + 1) * rh
    d.rectangle((bx + 4, py - rh + 8, bx + bw - 6, py - 2), fill=(156, 156, 174, 255))
# glow
glow = img.filter(ImageFilter.GaussianBlur(3))
img = Image.alpha_composite(glow, img)
img.save(os.path.join(root, 'build', 'icon.png'))
img.resize((256, 256), Image.LANCZOS).save(os.path.join(root, 'public-icon.png'))
print('ok')
