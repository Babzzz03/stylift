# python3 scripts/make-dark-hero.py web/site/assets/img/hero-glow.webp web/site/assets/img/hero-glow-dark.webp
# The site's hero picture for dark mode: the light art's glowing edges stay glowing (an inverted copy turned them
# into dark lines), its blue glass panels become deep blue on navy.
import sys
from PIL import Image, ImageFilter, ImageChops, ImageMath, ImageDraw
src = Image.open(sys.argv[1]).convert("RGB")
R = src.split()[0].filter(ImageFilter.GaussianBlur(1.6))               # (the webp's block noise smoothed away)
w, h = R.size
d = ImageChops.invert(R).filter(ImageFilter.GaussianBlur(3)).convert("F")           # blueness: 0 white … ~120 deep blue
hp = ImageChops.subtract(R, R.filter(ImageFilter.GaussianBlur(14))).convert("F")    # thin glowing edges and lines
hp2 = ImageChops.subtract(R, R.filter(ImageFilter.GaussianBlur(40))).convert("F")   # their soft halo
# the art's own rounded border, near the picture's sides: no glow there
edge = Image.new("L", (w, h), 0)
ImageDraw.Draw(edge).rectangle([60, 60, w - 61, h + 100], fill=255)
edge = edge.filter(ImageFilter.GaussianBlur(30)).convert("F")
# and no blue at the very top, where the art's rounded corners are
top = Image.new("L", (w, h), 0)
ImageDraw.Draw(top).rectangle([0, 70, w, h + 100], fill=255)
top = top.filter(ImageFilter.GaussianBlur(24)).convert("F")
def ch(base, body, glow, glow2):
    def f(a):
        mx, mn = a["max"], a["min"]
        g = mn(mx(a["hp"] - 2.5, 0) / 11.0, 1.0) * glow + mn(mx(a["hp2"] - 5, 0) / 26.0, 1.0) * glow2
        v = (mx(a["d"] - 22, 0) / 96.0) * body * a["t"] / 255.0 + g * a["e"] / 255.0 + base
        return a["convert"](mn(mx(v, 0), 255), "L")
    return ImageMath.lambda_eval(f, d=d, hp=hp, hp2=hp2, e=edge, t=top)
out = Image.merge("RGB", [ch(0, 30, 105, 34), ch(0, 52, 140, 50), ch(0, 160, 225, 105)]).filter(ImageFilter.GaussianBlur(1.3))
out.save(sys.argv[2], quality=84, method=6)
