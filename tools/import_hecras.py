"""Import HEC-RAS (RAS Mapper) results into the platform.

Input folder (put your colleague's files there, e.g. data/source_tiff/plan_01/):
    Depth (Max) ... .tif      maximum water depth           (required)
    WSE (Max) ... .tif        maximum water surface elevation (optional)
    *Contour*.shp (+ .dbf .shx .prj)   contour band polygons (optional)
    (.vrt and Plan_01.db files are not needed)

    python tools/import_hecras.py data/source_tiff/plan_01

It creates, ready for the dashboard:
    data/rasters/depth_max.png|json, depth_max_values.png   (map overlay + click values)
    data/rasters/wse_max.png|json,   wse_max_values.png
    data/layers/contour_bands.geojson
    data/simulations/plan01_depth/                          (animation frames, see note)
and updates data/layers.json, data/simulations.json and data/results.json.

NOTE ON THE ANIMATION. "Max" rasters carry no time information. When the WSE (Max) raster is available the
animation is a STAGE-BASED RECONSTRUCTION of the flood process: ground = WSE - depth; a cell floods when the river
stage reaches its height above the nearest river (height above nearest drainage), so water spreads from the channel to
the margins as the stage rises to the peak, then recedes. At the peak the map equals the HEC-RAS maximum depth.
Flat water bodies (reservoirs) are detected and shown as permanent water. It is NOT HEC-RAS time output; for a true
animation export one Depth raster per time step and use tools/tif_to_overlay.py --series.
"""
import argparse, glob, json, os, shutil
import numpy as np
import rasterio
import shapefile
from rasterio.crs import CRS
from scipy import ndimage as ndi
from scipy.stats import rankdata
from rasterio.features import rasterize
from rasterio.warp import calculate_default_transform, reproject, Resampling
from pyproj import Transformer
from shapely.geometry import shape, mapping
from shapely.ops import transform as shp_transform
from PIL import Image
import matplotlib as mpl

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RES = (0.000312, 0.00025)                       # output cell size in degrees (about 28 m)
BREAKS = [0.5, 1, 2, 5, 10]
CLASS_LABELS = ["< 0.5 m", "0.5 - 1 m", "1 - 2 m", "2 - 5 m", "5 - 10 m", "\u2265 10 m"]
CLASS_COLORS = ["#a8dcf5", "#5fb4e8", "#2a86d0", "#1558a8", "#0a2f7a", "#6a1b9a"]
THRESHOLDS = [10, 5, 3, 2, 1.5, 1, 0.75, 0.5, 0.25, 0.1, 0.0]          # fallback reveal (no WSE)
STAGES = [0.05, 0.15, 0.3, 0.45, 0.6, 0.75, 0.9, 1.0, 0.85, 0.7, 0.55, 0.4, 0.25]   # share of peak stage
BODY_CORE_DEPTH, BODY_MIN_KM2, BODY_STD = 10.0, 0.3, 3.0               # reservoir detection
BODY_COLOR = "#8fa7b3"



def hex_rgb(h):
    return [int(h[i:i + 2], 16) for i in (1, 3, 5)]


def to_wgs84(path):
    """Reproject a GeoTIFF to WGS84 (nearest neighbour). Returns grid, transform, native array, cell area m2."""
    with rasterio.open(path) as src:
        dst = CRS.from_epsg(4326)
        tr, w, h = calculate_default_transform(src.crs, dst, src.width, src.height, *src.bounds, resolution=RES)
        out = np.full((h, w), np.nan, "float32")
        reproject(rasterio.band(src, 1), out, src_transform=src.transform, src_crs=src.crs, dst_transform=tr,
                  dst_crs=dst, resampling=Resampling.nearest, src_nodata=src.nodata, dst_nodata=np.nan)
        native = src.read(1, masked=True).astype("float64")
        cell = abs(src.res[0] * src.res[1])
    return out, tr, native, cell


def crop(arr, tr, pad=12):
    ys, xs = np.where(~np.isnan(arr))
    y0, y1 = max(ys.min() - pad, 0), min(ys.max() + pad + 1, arr.shape[0])
    x0, x1 = max(xs.min() - pad, 0), min(xs.max() + pad + 1, arr.shape[1])
    west, north = tr * (x0, y0)
    east, south = tr * (x1, y1)
    return (y0, y1, x0, x1), [[south, west], [north, east]]


def class_rgba(arr, alpha=225):
    idx = np.digitize(arr, BREAKS)
    pal = np.array([hex_rgb(c) for c in CLASS_COLORS], dtype="uint8")
    rgba = np.zeros(arr.shape + (4,), "uint8")
    rgba[..., :3] = pal[idx]
    rgba[..., 3] = np.where(np.isnan(arr), 0, alpha)
    return rgba


def values_png(arr, scale, path):
    """Encode values as 24-bit RGB (value*scale+1; 0 = no data) so the browser can read them on click."""
    v = np.where(np.isnan(arr), 0, np.round(np.nan_to_num(arr) * scale) + 1).astype("uint32")
    rgb = np.stack([(v >> 16) & 255, (v >> 8) & 255, v & 255], -1).astype("uint8")
    Image.fromarray(rgb, "RGB").save(path, optimize=True)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("folder", help="folder with the HEC-RAS exports")
    ap.add_argument("--plan", default="Plan 01", help="name shown in the dashboard")
    ap.add_argument("--sim-id", default="plan01_depth")
    ap.add_argument("--keep-demo", action="store_true", help="keep the illustrative demo scenario")
    a = ap.parse_args()

    def find(*pats):
        for p in pats:
            hit = sorted(f for f in glob.glob(os.path.join(a.folder, p)) if not f.lower().endswith(".vrt"))
            if hit:
                return hit[0]
    depth_f = find("Depth*.tif", "depth*.tif", "Depth*.tiff")
    wse_f = find("WSE*.tif", "wse*.tif", "WSE*.tiff")
    shp_f = find("*Contour*.shp", "*contour*.shp")
    if not depth_f:
        raise SystemExit("No 'Depth (Max)' .tif found in " + a.folder)
    rdir, ldir = (os.path.join(ROOT, "data", d) for d in ("rasters", "layers"))
    sdir = os.path.join(ROOT, "data", "simulations", a.sim_id)
    for d in (rdir, ldir, sdir):
        os.makedirs(d, exist_ok=True)

    # ---------------- depth
    print("Depth:", os.path.basename(depth_f))
    grid, tr, native, cell = to_wgs84(depth_f)
    (y0, y1, x0, x1), bounds = crop(grid, tr)
    g = grid[y0:y1, x0:x1]
    Image.fromarray(class_rgba(g), "RGBA").save(os.path.join(rdir, "depth_max.png"), optimize=True)
    values_png(g, 100, os.path.join(rdir, "depth_max_values.png"))
    classes = [{"label": l, "color": c} for l, c in zip(CLASS_LABELS, CLASS_COLORS)]
    wet = native.compressed()
    max_d = float(wet.max())
    json.dump({"bounds": bounds, "vmin": 0, "vmax": 10, "classes": classes, "values": "depth_max_values.png",
               "value_scale": 100, "value_label": "Maximum depth", "unit": "m", "decimals": 2,
               "legend_title": "Maximum water depth"}, open(os.path.join(rdir, "depth_max.json"), "w"), indent=1)

    # ---------------- WSE grid (needed for the stage-based animation)
    wg = wtr = wnat = None
    if wse_f:
        print("WSE:", os.path.basename(wse_f))
        wg, wtr, wnat, _ = to_wgs84(wse_f)

    # ---------------- animation frames
    notice = ("Reconstructed flood progression: derived from the HEC-RAS maximum depth and water-surface rasters "
              "(cells flood in order of their height above the nearest river as the stage rises to the peak, then recedes). The peak equals the HEC-RAS maximum; "
              "intermediate steps are not HEC-RAS time output.")
    frames, extra = [], {}
    bodies_km2 = 0.0
    if wg is not None:
        valid = ~np.isnan(grid)
        mid_lat = (bounds[0][0] + bounds[1][0]) / 2
        px_area = (RES[0] * 111320 * np.cos(np.radians(mid_lat))) * (RES[1] * 110950)
        body = np.zeros(grid.shape, bool)
        lab, n = ndi.label(np.nan_to_num(grid, nan=0) >= BODY_CORE_DEPTH)
        for i in range(1, n + 1):
            m = lab == i
            if m.sum() * px_area / 1e6 >= BODY_MIN_KM2 and np.nanstd(wg[m]) < BODY_STD:
                level = np.nanmedian(wg[m])
                l2, _ = ndi.label(valid & (np.abs(wg - level) < 1.0))
                ids = np.unique(l2[m]); ids = ids[ids > 0]
                body |= np.isin(l2, ids)
        ground = wg - grid
        rv = json.load(open(os.path.join(ldir, "river_network.geojson"), encoding="utf-8"))
        rcells = rasterize([(shape(f["geometry"]), 1) for f in rv["features"]], out_shape=grid.shape,
                           transform=tr, all_touched=True).astype(bool)
        seeds = rcells & valid & ~body
        if seeds.sum() < 20:
            seeds = valid & ~body & (ground <= np.nanpercentile(ground[valid & ~body], 2))
        dist, (iy, ix) = ndi.distance_transform_edt(~seeds, return_indices=True)
        hand = np.where(valid, np.clip(ground - ground[iy, ix], 0, None), np.nan)
        free = valid & ~body
        arr = np.full(grid.shape, np.nan)
        pct = rankdata(hand[free] + 1e-3 * dist[free]) / free.sum()              # 0..1 order of arrival (height above nearest river)
        arr[free] = 0.02 + 0.93 * pct
        arr[body] = 1.001                                          # permanent water: always full
        arr[~valid] = np.nan
        A, Bd = arr[y0:y1, x0:x1], body[y0:y1, x0:x1]
        km2_px = float(wet.size * cell / 1e6) / max(int(valid.sum()), 1)
        bodies_km2 = float(Bd.sum() * km2_px)
        values_png(A, 1000, os.path.join(sdir, "arrival.png"))
        for i, st in enumerate(STAGES):
            ratio = np.clip((st - A) / (1 - A), 0, 1)
            d = np.where(np.isnan(A), np.nan, np.where(Bd, g, g * ratio))
            d = np.where(d > 0.02, d, np.nan)
            rgba = class_rgba(d)
            rgba[Bd & ~np.isnan(d)] = hex_rgb(BODY_COLOR) + [225]
            Image.fromarray(rgba, "RGBA").save(os.path.join(sdir, f"frame_{i:03d}.png"), optimize=True)
            fl = ~Bd & ~np.isnan(d)
            phase = "Peak stage - maximum extent" if st == 1.0 else ("Rising" if i < STAGES.index(1.0) else "Receding") + f" - {int(st * 100)} % of peak stage"
            frames.append({"file": f"frame_{i:03d}.png", "label": phase, "stage": st,
                           "area_km2": round(float(fl.sum() * km2_px), 2),
                           "max_depth": round(float(np.nanmax(d[fl])) if fl.any() else 0.0, 2)})
        classes = classes + [{"label": "Permanent water body (assumed)", "color": BODY_COLOR}]
        extra = {"arrival": "arrival.png", "arrival_scale": 1000}
        print("  water bodies detected: %.2f km2; cells ordered by height above the nearest river" % bodies_km2)
    else:
        notice = ("HEC-RAS maximum-depth envelope. Without the WSE raster the animation only reveals the flooded cells from "
                  "the deepest to the shallowest; it does not represent simulated time.")
        for i, thr in enumerate(THRESHOLDS):
            gi = np.where(g >= thr, g, np.nan) if thr > 0 else g
            Image.fromarray(class_rgba(gi), "RGBA").save(os.path.join(sdir, f"frame_{i:03d}.png"), optimize=True)
            sel = wet[wet >= thr] if thr > 0 else wet
            frames.append({"file": f"frame_{i:03d}.png", "label": (f"Depth \u2265 {thr:g} m" if thr > 0 else "All flooded cells"),
                           "min_depth": thr, "area_km2": round(float(sel.size * cell / 1e6), 2), "max_depth": round(max_d, 2)})
    shutil.copy(os.path.join(rdir, "depth_max_values.png"), os.path.join(sdir, "values.png"))
    sim_meta = {"id": a.sim_id, "title": f"{a.plan} - flood progression (HEC-RAS based)", "unit": "m", "demo": False,
                "bounds": bounds, "vmin": 0, "vmax": 10, "classes": classes, "frames": frames,
                "values": "values.png", "value_scale": 100, "value_label": "Maximum depth", "decimals": 2,
                "legend_title": "Water depth", "notice": notice,
                "description": f"{a.plan}: maximum depth over the whole event, animated as a stage-based reconstruction."}
    sim_meta.update(extra)
    json.dump(sim_meta, open(os.path.join(sdir, "simulation.json"), "w"), indent=1)

    # ---------------- WSE
    wse_layer = None
    if wse_f:
        (a0, a1, b0, b1), wb = crop(wg, wtr)
        w = wg[a0:a1, b0:b1]
        vals = wnat.compressed()
        vmin, vmax = float(np.percentile(vals, 2)), float(np.percentile(vals, 98))
        cmap = mpl.colormaps["viridis"]
        rgba = (cmap(np.clip((w - vmin) / (vmax - vmin), 0, 1)) * 255).astype("uint8")
        rgba[..., 3] = np.where(np.isnan(w), 0, 225)
        Image.fromarray(rgba, "RGBA").save(os.path.join(rdir, "wse_max.png"), optimize=True)
        values_png(w, 10, os.path.join(rdir, "wse_max_values.png"))
        json.dump({"bounds": wb, "vmin": round(vmin, 1), "vmax": round(vmax, 1),
                   "legend": [mpl.colors.to_hex(cmap(x)) for x in np.linspace(0, 1, 6)], "values": "wse_max_values.png",
                   "value_scale": 10, "value_label": "Maximum water surface elevation", "unit": "m a.s.l.", "decimals": 1,
                   "legend_title": "Water surface elevation (m a.s.l.)"}, open(os.path.join(rdir, "wse_max.json"), "w"), indent=1)
        wse_layer = True

    # ---------------- contour band polygons
    contour_layer = None
    if shp_f:
        print("Contours:", os.path.basename(shp_f))
        sf = shapefile.Reader(shp_f)
        crs = "EPSG:22332"
        prj = shp_f[:-4] + ".prj"
        if os.path.exists(prj) and "Carthage" not in open(prj).read():
            print("  WARNING: .prj is not Carthage UTM 32N; assuming", crs, "- check the result")
        tr_ = Transformer.from_crs(crs, "EPSG:4326", always_xy=True)
        feats = []
        for sr in sf.shapeRecords():
            geom = shape(sr.shape.__geo_interface__).simplify(5, preserve_topology=True)
            gj = mapping(shp_transform(tr_.transform, geom))
            gj = json.loads(json.dumps(gj), parse_float=lambda x: round(float(x), 5))
            p = sr.record.as_dict()
            p["Area_km2"] = round(float(p.get("Area", 0)) / 1e6, 3)
            feats.append({"type": "Feature", "properties": p, "geometry": gj})
        json.dump({"type": "FeatureCollection", "features": feats}, open(os.path.join(ldir, "contour_bands.geojson"), "w"),
                  separators=(",", ":"))
        contour_layer = True

    # ---------------- layers.json
    lp = os.path.join(ROOT, "data", "layers.json")
    cfg = json.load(open(lp, encoding="utf-8"))
    layers = [{"id": "depth_max", "title": "Maximum water depth", "type": "raster", "file": "depth_max.png",
               "meta": "depth_max.json", "opacity": 0.85, "visible": False, "three_d": True}]
    if wse_layer:
        layers.append({"id": "wse_max", "title": "Maximum water surface elevation", "type": "raster", "file": "wse_max.png",
                       "meta": "wse_max.json", "opacity": 0.8, "visible": False, "three_d": True})
    if contour_layer:
        layers.append({"id": "contour_bands", "title": "Depth contour band (HEC-RAS)", "type": "vector",
                       "file": "contour_bands.geojson", "geometry": "polygon", "visible": False, "three_d": True,
                       "style": {"color": "#6a1b9a", "weight": 1.5, "fillColor": "#6a1b9a", "fillOpacity": 0.35},
                       "popup_title": "Depth band",
                       "fields": {"Name": "Band", "RangeMin": "From (m)", "RangeMax": "To (m)", "Area_km2": "Area (km2)"}})
    name = f"Flood results ({a.plan}, HEC-RAS)"
    cfg["groups"] = [g for g in cfg["groups"] if not g["name"].startswith("Flood results")]
    cfg["groups"].insert(1, {"name": name, "layers": layers})
    json.dump(cfg, open(lp, "w", encoding="utf-8"), indent=2)

    # ---------------- simulations.json
    sims = [{"id": a.sim_id, "title": f"{a.plan} - flood progression (HEC-RAS based)", "folder": a.sim_id}]
    if a.keep_demo and os.path.isdir(os.path.join(ROOT, "data/simulations/demo_hand")):
        sims.append({"id": "demo_hand", "title": "Demonstration scenario (illustrative)", "folder": "demo_hand"})
    elif os.path.isdir(os.path.join(ROOT, "data/simulations/demo_hand")):
        shutil.rmtree(os.path.join(ROOT, "data/simulations/demo_hand"))
    json.dump({"simulations": sims}, open(os.path.join(ROOT, "data", "simulations.json"), "w"), indent=2)

    # ---------------- results.json (hydraulic summary)
    rp = os.path.join(ROOT, "data", "results.json")
    res = json.load(open(rp, encoding="utf-8")) if os.path.exists(rp) else {}
    edges = [0] + BREAKS + [1e9]
    if wg is not None:
        km2 = float(wet.size * cell / 1e6) / max(int(valid.sum()), 1)
        gg = g[~Bd & ~np.isnan(g)]
        area_fl, mx, mean = float(gg.size * km2), float(gg.max()), float(gg.mean())
        cls = [round(float(((gg >= edges[i]) & (gg < edges[i + 1])).sum() * km2), 2) for i in range(len(CLASS_LABELS))]
        note = ("Flood-plain statistics exclude detected permanent water bodies (%.2f km2, flat water surface, depth up to %.1f m). "
                "Single maximum-depth raster: the animation is a reconstruction, not HEC-RAS time output." % (bodies_km2, max_d))
    else:
        area_fl, mx, mean = float(wet.size * cell / 1e6), max_d, float(wet.mean())
        cls = [round(float(((wet >= edges[i]) & (wet < edges[i + 1])).sum() * cell / 1e6), 2) for i in range(len(CLASS_LABELS))]
        note = "Single maximum-depth raster (no time steps); very deep cells may be reservoirs - check them."
    res["hydraulic"] = {"title": f"{a.plan} - HEC-RAS maximum depth (flood plain)", "flooded_area_km2": round(area_fl, 2),
                        "max_depth_m": round(mx, 2), "mean_depth_m": round(mean, 2),
                        "depth_classes": [{"name": CLASS_LABELS[i], "color": CLASS_COLORS[i], "area_km2": cls[i]} for i in range(len(CLASS_LABELS))],
                        "note": note}
    json.dump(res, open(rp, "w", encoding="utf-8"), indent=2)
    print("Done: flood area (excl. water bodies) %.2f km2, max depth %.2f m" % (area_fl, mx))


if __name__ == "__main__":
    main()
