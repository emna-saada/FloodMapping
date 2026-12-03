"""Build static/images/hero-poster.jpg: DEM (darkened, with hillshade) + peak flood frame, 16:9."""
import json, os
import numpy as np
from PIL import Image, ImageFilter, ImageEnhance

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
D = os.path.join(ROOT, "data")
dem_meta = json.load(open(os.path.join(D, "rasters", "dem.json")))
sim = json.load(open(os.path.join(D, "simulations", "plan01_depth", "simulation.json")))
dem = Image.open(os.path.join(D, "rasters", "dem.png")).convert("RGBA")
(ds, dw), (dn, de) = dem_meta["bounds"]
(fs, fw), (fn, fe) = sim["bounds"]
W, H = dem.size
px = lambda lon, lat: ((lon - dw) / (de - dw) * W, (dn - lat) / (dn - ds) * H)
# 16:9 window centred on the flood, slightly wider than it
cx, cy = (fw + fe) / 2, (fs + fn) / 2
half_w = (fe - fw) * 0.62
x0, _ = px(cx - half_w, cy); x1, _ = px(cx + half_w, cy)
hpx = (x1 - x0) * 9 / 16
_, ymid = px(cx, cy)
box = (int(x0), int(ymid - hpx / 2), int(x1), int(ymid + hpx / 2))
base = dem.crop(box)
OUT_W = 1600
scale = OUT_W / base.width
base = base.resize((OUT_W, int(base.height * scale)), Image.LANCZOS)
# dark, cool grade
arr = np.asarray(base).astype(float) / 255
rgb, alpha = arr[..., :3], arr[..., 3:4]
lum = rgb.mean(-1, keepdims=True) ** 1.8               # push the valley floor dark
navy = np.array([6, 18, 35]) / 255
tint = np.array([.55, .72, .9])
graded = navy + lum * tint * .9
graded = graded * alpha + navy * (1 - alpha)
img = Image.fromarray((graded.clip(0, 1) * 255).astype("uint8")).filter(ImageFilter.SMOOTH_MORE)
img = ImageEnhance.Contrast(img).enhance(1.15).convert("RGBA")
# flood overlay
peak = next(f for f in sim["frames"] if f.get("stage") == 1.0)
fl = Image.open(os.path.join(D, "simulations", "plan01_depth", peak["file"])).convert("RGBA")
fx0, fy0 = px(fw, fn); fx1, fy1 = px(fe, fs)
pos = (int((fx0 - box[0]) * scale), int((fy0 - box[1]) * scale))
size = (int((fx1 - fx0) * scale), int((fy1 - fy0) * scale))
fl = fl.resize(size, Image.NEAREST)
glow = fl.filter(ImageFilter.GaussianBlur(6))
img.alpha_composite(glow, pos); img.alpha_composite(fl, pos)
os.makedirs(os.path.join(ROOT, "static", "images"), exist_ok=True)
img.convert("RGB").save(os.path.join(ROOT, "static", "images", "hero-poster.jpg"), quality=86)
print("poster", img.size, box)
