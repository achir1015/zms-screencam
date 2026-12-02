"""產生程式圖示：web/assets/icon.png（1024）、icon-256.png、icon-180.png、icon-512.png、packaging/icon.ico。

資料助秘系列的圓角方塊（深藍到青綠漸層）；中間是一台螢幕，裡面是一張簡報（長條圖），
右上角紅色「● REC」錄影燈、右下角講師影像（圓形人像）；上方「簡報與螢幕錄影」標題列，左下角「資料助秘」標籤。
字型用內附的 Noto Sans TC（思源黑體，OFL）。用法：python tools/make_icon.py（需要 Pillow）
"""
import os

from PIL import Image, ImageDraw, ImageFilter, ImageFont

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
S = 1024


def lerp(a, b, t):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))


def font(size, weight="Black"):
    for p in (os.path.join(HERE, "tools", "fonts", "NotoSansTC-VF.ttf"), r"C:\Windows\Fonts\msjhbd.ttc"):
        try:
            f = ImageFont.truetype(p, size)
            try:
                f.set_variation_by_name(weight)
            except Exception:
                pass
            return f
        except Exception:
            continue
    return ImageFont.load_default()


def shadow(img, draw_fn, blur=18, alpha=120, offset=(10, 16)):
    sh = Image.new("RGBA", img.size, (0, 0, 0, 0))
    draw_fn(ImageDraw.Draw(sh), offset, (0, 0, 0, alpha))
    return Image.alpha_composite(img, sh.filter(ImageFilter.GaussianBlur(blur)))


def main():
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    grad = Image.new("RGBA", (S, S))
    gd = ImageDraw.Draw(grad)
    for y in range(S):
        gd.line([(0, y), (S, y)], fill=lerp((18, 52, 110), (10, 140, 140), y / S) + (255,))
    mask = Image.new("L", (S, S), 0)
    ImageDraw.Draw(mask).rounded_rectangle([40, 40, S - 40, S - 40], radius=220, fill=255)
    img.paste(grad, (0, 0), mask)
    gloss = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    ImageDraw.Draw(gloss).ellipse([-200, -520, S + 200, 420], fill=(255, 255, 255, 32))
    img = Image.alpha_composite(img, Image.composite(gloss, Image.new("RGBA", (S, S)), mask))

    # 螢幕（外框＋支架）
    def monitor(d, o, f=None):
        d.rounded_rectangle([170 + o[0], 300 + o[1], 854 + o[0], 760 + o[1]], radius=36, fill=f or (30, 36, 48, 255))
        d.polygon([(450 + o[0], 760 + o[1]), (574 + o[0], 760 + o[1]), (600 + o[0], 840 + o[1]), (424 + o[0], 840 + o[1])], fill=f or (30, 36, 48, 255))
        d.rounded_rectangle([370 + o[0], 830 + o[1], 654 + o[0], 862 + o[1]], radius=14, fill=f or (30, 36, 48, 255))
    img = shadow(img, lambda d, o, f: monitor(d, o, f), blur=22, alpha=130)
    d = ImageDraw.Draw(img)
    monitor(d, (0, 0))
    # 螢幕內的簡報：白底、標題列、長條圖
    d.rounded_rectangle([200, 330, 824, 730], radius=16, fill=(250, 252, 255, 255))
    d.rectangle([200, 330, 824, 398], fill=(255, 170, 40, 255))
    d.rounded_rectangle([200, 330, 824, 398], radius=16, fill=(255, 170, 40, 255))
    d.rectangle([200, 370, 824, 398], fill=(255, 170, 40, 255))
    d.rounded_rectangle([236, 352, 520, 376], radius=12, fill=(255, 255, 255, 230))
    bars = [(260, 610, (52, 152, 219)), (340, 540, (46, 204, 113)), (420, 470, (155, 89, 182)), (500, 560, (52, 152, 219))]
    for x, top, col in bars:
        d.rounded_rectangle([x, top, x + 56, 700], radius=10, fill=col + (255,))
    d.line([(240, 702), (600, 702)], fill=(120, 130, 150, 255), width=6)
    # 講師影像（圓形人像）
    cx, cy, r = 700, 612, 96
    d.ellipse([cx - r - 8, cy - r - 8, cx + r + 8, cy + r + 8], fill=(255, 255, 255, 255))
    d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=(60, 120, 200, 255))
    face = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    fd = ImageDraw.Draw(face)
    fd.ellipse([cx - 38, cy - 62, cx + 38, cy + 14], fill=(255, 224, 196, 255))
    fd.ellipse([cx - 78, cy + 22, cx + 78, cy + 170], fill=(240, 240, 245, 255))
    cm = Image.new("L", (S, S), 0)
    ImageDraw.Draw(cm).ellipse([cx - r, cy - r, cx + r, cy + r], fill=255)
    img.paste(face, (0, 0), Image.composite(face, Image.new("RGBA", (S, S)), cm).split()[3])
    d = ImageDraw.Draw(img)
    # REC 錄影燈
    img = shadow(img, lambda dd, o, fl: dd.rounded_rectangle([610 + o[0], 258 + o[1], 880 + o[0], 352 + o[1]], radius=46, fill=fl), blur=12, alpha=110)
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([610, 258, 880, 352], radius=46, fill=(229, 57, 53, 255), outline=(255, 255, 255, 255), width=6)
    d.ellipse([636, 281, 684, 329], fill=(255, 255, 255, 255))
    d.text((782, 304), "REC", font=font(60), fill=(255, 255, 255, 255), anchor="mm")

    # 標題列「簡報與螢幕錄影」
    img = shadow(img, lambda dd, o, fl: dd.rounded_rectangle([120 + o[0], 96 + o[1], 904 + o[0], 226 + o[1]], radius=50, fill=fl), blur=14, alpha=90)
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([120, 96, 904, 226], radius=50, fill=(16, 40, 90, 255), outline=(120, 210, 255, 255), width=6)
    d.text((512, 158), "簡報與螢幕錄影", font=font(90), fill=(255, 255, 255, 255), anchor="mm")
    # 左下「資料助秘」
    d.rounded_rectangle([96, 878, 470, 966], radius=34, fill=(255, 255, 255, 240))
    d.text((283, 920), "資料助秘", font=font(56), fill=(16, 60, 120, 255), anchor="mm")

    os.makedirs(os.path.join(HERE, "web", "assets"), exist_ok=True)
    img.save(os.path.join(HERE, "web", "assets", "icon.png"))
    img.resize((256, 256), Image.LANCZOS).save(os.path.join(HERE, "web", "assets", "icon-256.png"))
    img.resize((180, 180), Image.LANCZOS).save(os.path.join(HERE, "web", "assets", "icon-180.png"))
    img.resize((512, 512), Image.LANCZOS).save(os.path.join(HERE, "web", "assets", "icon-512.png"))
    os.makedirs(os.path.join(HERE, "packaging"), exist_ok=True)
    img.save(os.path.join(HERE, "packaging", "icon.ico"), sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
    print("ok")


if __name__ == "__main__":
    main()
