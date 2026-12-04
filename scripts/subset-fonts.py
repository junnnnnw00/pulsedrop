# Subset Galmuri (OFL) to Latin + KS X 1001 Hangul (2,350) + kana + symbols, as woff2.
import sys, os
from fontTools import subset
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
cps = set(range(0x20, 0x7F)) | set(range(0xA0, 0x180)) | set(range(0x2000, 0x2070)) | set(range(0x2190, 0x21FF))
cps |= set(range(0x2500, 0x25FF)) | set(range(0x2600, 0x26FF)) | set(range(0x3000, 0x3040)) | set(range(0x3040, 0x3100))
cps |= set(range(0x3130, 0x3190)) | set(range(0xFF00, 0xFFF0))
for c in range(0xAC00, 0xD7A4):
    try:
        chr(c).encode('euc-kr'); cps.add(c)
    except UnicodeEncodeError:
        pass
for name in ['Galmuri11', 'Galmuri11-Bold', 'Galmuri9']:
    src = os.path.join(root, 'node_modules/galmuri/dist', name + '.ttf')
    dst = os.path.join(root, 'src/fonts', name + '.woff2')
    opts = subset.Options(); opts.flavor = 'woff2'; opts.layout_features = ['*']; opts.name_IDs = ['*']; opts.notdef_outline = True
    f = subset.load_font(src, opts)
    s = subset.Subsetter(opts); s.populate(unicodes=sorted(cps)); s.subset(f)
    subset.save_font(f, dst, opts)
    print(name, os.path.getsize(dst) // 1024, 'KB')
