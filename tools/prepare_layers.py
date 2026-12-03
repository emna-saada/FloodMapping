"""Reproject vector layers to WGS84 (EPSG:4326), simplify them for the web
and write them to data/layers/<name>.geojson.

Usage (from the project root):
    python tools/prepare_layers.py path/to/layer.json [--crs EPSG:22332] [--tol 30]
"""
import argparse, json, os
from pyproj import Transformer
from shapely.geometry import shape, mapping
from shapely.ops import transform

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "data", "layers")


def strip_z(c):
    return c[:2] if c and isinstance(c[0], (int, float)) else [strip_z(i) for i in c]


def convert(src, crs="EPSG:22332", tol=30.0, decimals=5):
    data = json.load(open(src, encoding="utf-8"))
    tr = Transformer.from_crs(crs, "EPSG:4326", always_xy=True)
    feats = []
    for f in data["features"]:
        g = f.get("geometry")
        if not g:
            continue
        geom = shape(g)
        if tol and geom.geom_type not in ("Point", "MultiPoint"):
            geom = geom.simplify(tol, preserve_topology=True)
        gj = mapping(transform(tr.transform, geom))
        gj = json.loads(json.dumps(gj), parse_float=lambda x: round(float(x), decimals))
        gj["coordinates"] = strip_z(gj["coordinates"])
        feats.append({"type": "Feature", "properties": f.get("properties", {}), "geometry": gj})
    return {"type": "FeatureCollection", "features": feats}


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("src")
    ap.add_argument("--crs", default="EPSG:22332", help="source CRS of the file")
    ap.add_argument("--tol", type=float, default=30.0, help="simplification tolerance in source units (m)")
    a = ap.parse_args()
    name = os.path.splitext(os.path.basename(a.src))[0].lower()
    out = os.path.join(OUT, name + ".geojson")
    fc = convert(a.src, a.crs, a.tol)
    json.dump(fc, open(out, "w", encoding="utf-8"), separators=(",", ":"), ensure_ascii=False)
    print(f"{out}: {len(fc['features'])} features, {os.path.getsize(out)/1e6:.2f} MB")
    print("Now add an entry for it in data/layers.json (see README).")
