"""Uygulama ve arka plan simgelerini, bir de pencere içindeki logoyu üretir.

Kullanım: python3 icons.py <kaynak-klasörü> <resources-klasörü>
Kaynakta tasarımın katmanları durur: birlesik.jpg, levha.webp, kutu.webp (2000x2000).
"""
import sys
from pathlib import Path
from PIL import Image, ImageChops, ImageDraw, ImageFilter

source, out = map(Path, sys.argv[1:3])
plate = Image.open(source / "levha.webp").convert("RGBA")
full = Image.open(source / "birlesik.jpg").convert("RGBA")
box = Image.open(source / "kutu.webp").convert("RGBA")

# Birleşik görselin ışıkları levhanın içinde, levhanın gölgesi ve kenarı dışında kalır.
inside = plate.getchannel("A").point(lambda a: max(0, (a - 200) * 255 // 55))
icon = Image.composite(full, plate, inside)
icon.putalpha(plate.getchannel("A"))


def cut(image, side, size):
    left = (2000 - side) // 2
    return image.crop((left, left, left + side, left + side)).resize((size, size), Image.LANCZOS)


cut(icon, 1500, 1024).save(out / "icon.png")  # Mac: levha 1024'ün 824'ü
flat = icon.copy()
flat.putalpha(inside)
cut(flat, 1250, 1024).save(out / "icon-win.png")  # Windows: gölgesiz, kenar boşluğu dar


# Pencere içi logo: yalnız kutu. Işığı kare kenarda kesilmesin diye dışa doğru söner.
SIDE = 1160
logo = box.crop((1002 - SIDE // 2, 1022 - SIDE // 2, 1002 + SIDE // 2, 1022 + SIDE // 2))
fade = Image.new("L", logo.size)
ImageDraw.Draw(fade).rounded_rectangle((45, 45, SIDE - 45, SIDE - 45), 200, fill=255)
logo.putalpha(ImageChops.multiply(logo.getchannel("A"), fade.filter(ImageFilter.GaussianBlur(20))))
logo.resize((144, 144), Image.LANCZOS).save(out.parent / "src/renderer/src/logo.png", optimize=True)

S = 24  # büyük çizip küçültme payı
LEFT, FRONT, RIGHT = (2.1, 7.1), (9, 10.9), (15.9, 7.1)
DOWN = 5.5


def stroke(draw, points, width, fill):
    points = [(x * S, y * S) for x, y in points]
    draw.line(points, fill=fill, width=round(width * S), joint="curve")
    r = width * S / 2
    for x, y in points:
        draw.ellipse((x - r, y - r, x + r, y + r), fill=fill)


def arrow(draw, width, fill):
    stroke(draw, [(9, 1.5), (9, 7.2)], width, fill)
    stroke(draw, [(6.5, 4.9), (9, 7.4), (11.5, 4.9)], width, fill)


def low(p):
    return p[0], p[1] + DOWN


def template(size):
    """Mac menü çubuğu: tek renk, sistem açık ve koyu görünüme göre boyar."""
    image = Image.new("RGBA", (18 * S, 18 * S))
    draw = ImageDraw.Draw(image)
    black = (0, 0, 0, 255)
    stroke(draw, [(5.6, 5.2), LEFT, low(LEFT), low(FRONT), low(RIGHT), RIGHT, (12.4, 5.2)], 1.45, black)
    stroke(draw, [LEFT, FRONT, RIGHT], 1.45, black)
    stroke(draw, [FRONT, low(FRONT)], 1.45, black)
    arrow(draw, 1.45, black)
    return image.resize((size, size), Image.LANCZOS)


def gradient(a, b, size):
    ramp = Image.linear_gradient("L").rotate(45, expand=False).resize((size, size))
    return Image.composite(Image.new("RGB", (size, size), b), Image.new("RGB", (size, size), a), ramp).convert("RGBA")


def colored(size):
    """Windows tepsisi: açık ve koyu görev çubuğunda da seçilen renkli kutu."""
    side = 18 * S
    image = Image.new("RGBA", (side, side))

    def face(points, a, b):
        mask = Image.new("L", (side, side))
        draw = ImageDraw.Draw(mask)
        draw.polygon([(x * S, y * S) for x, y in points], fill=255)
        stroke(draw, [*points, points[0]], 1.6, 255)
        image.paste(gradient(a, b, side), (0, 0), mask)

    face([LEFT, (9, 3.6), RIGHT, FRONT], (118, 40, 150), (70, 30, 140))
    draw = ImageDraw.Draw(image)
    face([LEFT, FRONT, low(FRONT), low(LEFT)], (255, 158, 92), (240, 52, 128))
    face([FRONT, RIGHT, low(RIGHT), low(FRONT)], (190, 70, 240), (92, 60, 235))
    arrow(draw, 2.0, (255, 170, 50, 255))
    return image.resize((size, size), Image.LANCZOS)


template(18).save(out / "tepsiTemplate.png")
template(36).save(out / "tepsiTemplate@2x.png")
for scale in ("", "@1.25x", "@1.5x", "@2x", "@3x"):
    factor = float(scale[1:-1]) if scale else 1
    colored(round(16 * factor)).save(out / f"tepsi{scale}.png")

if len(sys.argv) > 3:  # karşılaştırma tablosu
    sheet = Image.new("RGB", (1240, 760), (128, 128, 128))
    for i, (bg, size) in enumerate((((246, 246, 248), 300), ((28, 29, 33), 300))):
        draw = ImageDraw.Draw(sheet)
        draw.rectangle((0, i * 380, 1240, i * 380 + 380), fill=bg)
        x = 20
        for im in (cut(icon, 1500, 256), cut(flat, 1250, 256)):
            sheet.paste(im, (x, i * 380 + 60), im)
            x += 270
        small = box.crop((560, 510, 1440, 1510)).resize((16, 18), Image.LANCZOS)
        for im in (template(18), colored(16), small, cut(flat, 1250, 32), cut(flat, 1250, 16)):
            if i and im.size == (18, 18):
                im = Image.composite(Image.new("RGBA", im.size, (255, 255, 255, 255)), Image.new("RGBA", im.size), im.getchannel("A"))
            sheet.paste(im, (x, i * 380 + 20), im)
            big = im.resize((im.width * 6, im.height * 6), Image.NEAREST) if im.width < 30 else im.resize((128, 128), Image.LANCZOS)
            sheet.paste(big, (x, i * 380 + 70), big)
            x += 132
    sheet.save(sys.argv[3])
