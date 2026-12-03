"""Convert GeoTIFF rasters (HEC-RAS depth, velocity, FSI, DEM...) to web overlays.

The dashboard shows rasters as transparent PNG images placed on the map (2D Leaflet
and 3D Cesium). This script reprojects the GeoTIFF to WGS84, colours it and writes
the PNG + its geographic bounds.

SINGLE LAYER
    python tools/tif_to_overlay.py data/source_tiff/fsi.tif --name fsi --cmap RdYlGn_r

TIME SERIES (animation) - one GeoTIFF per time step, sorted by file name
    python tools/tif_to_overlay.py data/source_tiff/q100/ --series q100 \
        --title "100-year scenario" --step-label "h" --vmax 5

Outputs go to data/rasters/ (single) or data/simulations/<series>/ (series).
"""
import argparse, glob, json, os
import numpy as np
import rasterio
from rasterio.warp import calculate_default_transform, reproject, Resampling
from rasterio.crs import CRS
from PIL import Image
import matplotlib
matplotlib.use("Agg")
import matplotlib as mpl

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def read_wgs84(path, max_px=1400):
    """Return (array float32 with NaN as nodata, (west, south, east, north))."""
    with rasterio.open(path) as src:
        dst_crs = CRS.from_epsg(4326)
        tr, w, h = calculate_default_transform(src.crs, dst_crs, src.width, src.height, *src.bounds)
        scale = max(w, h) / max_px
        if scale > 1:
            tr, w, h = calculate_default_transform(src.crs, dst_crs, src.width, src.height,
                                                   *src.bounds, dst_width=int(w / scale), dst_height=int(h / scale))
        out = np.full((h, w), np.nan, dtype="float32")
        reproject(rasterio.band(src, 1), out, src_transform=src.transform, src_crs=src.crs,
                  dst_transform=tr, dst_crs=dst_crs, resampling=Resampling.bilinear,
                  src_nodata=src.nodata, dst_nodata=np.nan)
        west, north = tr * (0, 0)
        east, south = tr * (w, h)
    return out, (west, south, east, north)


def colorize(arr, cmap, vmin, vmax, min_visible=None, alpha=0.85):
    norm = np.clip((arr - vmin) / (vmax - vmin), 0, 1)
    rgba = (mpl.colormaps[cmap](norm) * 255).astype("uint8")
    visible = ~np.isnan(arr)
    if min_visible is not None:
        visible &= arr > min_visible
    rgba[..., 3] = np.where(visible, int(255 * alpha), 0)
    return Image.fromarray(rgba, "RGBA")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("src", help="GeoTIFF file, or folder of GeoTIFFs for --series")
    ap.add_argument("--name", help="output name for a single layer")
    ap.add_argument("--series", help="series id (creates data/simulations/<id>/)")
    ap.add_argument("--title", default=None)
    ap.add_argument("--unit", default="m")
    ap.add_argument("--cmap", default="Blues")
    ap.add_argument("--vmin", type=float, default=None)
    ap.add_argument("--vmax", type=float, default=None)
    ap.add_argument("--min-visible", type=float, default=0.02, help="values <= this are transparent")
    ap.add_argument("--step-label", default="step", help="label for time steps, e.g. 'h'")
    ap.add_argument("--step-hours", type=float, default=1.0, help="hours between frames")
    a = ap.parse_args()

    if a.series:
        files = sorted(glob.glob(os.path.join(a.src, "*.tif")) + glob.glob(os.path.join(a.src, "*.tiff")))
        if not files:
            raise SystemExit("No .tif files found in " + a.src)
        data = [read_wgs84(f) for f in files]
        vmax = a.vmax if a.vmax is not None else float(np.nanpercentile(np.concatenate([d[0][~np.isnan(d[0])] for d in data]), 99.5))
        vmin = a.vmin if a.vmin is not None else 0.0
        out = os.path.join(ROOT, "data", "simulations", a.series)
        os.makedirs(out, exist_ok=True)
        frames = []
        for i, (arr, b) in enumerate(data):
            fn = f"frame_{i:03d}.png"
            colorize(arr, a.cmap, vmin, vmax, a.min_visible).save(os.path.join(out, fn), optimize=True)
            frames.append({"file": fn, "label": f"{a.step_label} {i * a.step_hours:g}"})
        w, s, e, n = data[0][1]
        meta = {"id": a.series, "title": a.title or a.series, "unit": a.unit, "demo": False,
                "bounds": [[s, w], [n, e]], "vmin": vmin, "vmax": vmax, "cmap": a.cmap,
                "legend": [mpl.colors.to_hex(mpl.colormaps[a.cmap](x)) for x in np.linspace(0, 1, 6)],
                "frames": frames, "description": "HEC-RAS output converted from GeoTIFF."}
        json.dump(meta, open(os.path.join(out, "simulation.json"), "w"), indent=2)
        print(f"{len(frames)} frames written to {out}")
        print("Register the series in data/simulations.json (see README).")
    else:
        if not a.name:
            raise SystemExit("--name is required for a single layer")
        arr, (w, s, e, n) = read_wgs84(a.src)
        valid = arr[~np.isnan(arr)]
        vmin = a.vmin if a.vmin is not None else float(np.percentile(valid, 1))
        vmax = a.vmax if a.vmax is not None else float(np.percentile(valid, 99))
        out = os.path.join(ROOT, "data", "rasters", a.name + ".png")
        colorize(arr, a.cmap, vmin, vmax, None).save(out, optimize=True)
        json.dump({"bounds": [[s, w], [n, e]], "vmin": vmin, "vmax": vmax, "cmap": a.cmap,
                   "legend": [mpl.colors.to_hex(mpl.colormaps[a.cmap](x)) for x in np.linspace(0, 1, 6)]},
                  open(os.path.join(ROOT, "data", "rasters", a.name + ".json"), "w"))
        print(f"{out}  bounds=[[{s:.5f},{w:.5f}],[{n:.5f},{e:.5f}]]  range={vmin:.2f}..{vmax:.2f}")
        print("Add it to data/layers.json as type 'raster' (see README).")


if __name__ == "__main__":
    main()
