"""Load the project data (layer catalogue, GeoJSON, simulations, results) into the database.

The files in data/ stay the source of truth for the GIS team: edit them, then run
`python manage.py seed --force` to reload the database.
"""
import json, os, secrets

from werkzeug.security import generate_password_hash

import config
from models import Layer, LayerData, LayerGroup, ResultSet, Simulation, User, db

DESCRIPTIONS = {
    "study_area": "Administrative limit of the Jendouba Governorate (about 3,096 km²), the master extent of the project.",
    "river_network": "Medjerda and its tributaries with Strahler order, from the national hydrographic network.",
    "dams": "Existing and planned dams with storage capacity, mean inflow and operating levels.",
    "depth_max": "Maximum water depth reached in each cell during the Plan 01 flood (HEC-RAS 2D). Click to read the value.",
    "wse_max": "Maximum water-surface elevation (m a.s.l.) during the Plan 01 flood (HEC-RAS 2D).",
    "contour_bands": "Depth bands exported from RAS Mapper (the 5 m to maximum band covers the deepest flooded area).",
    "localities": "Main towns and villages of the governorate.",
    "infrastructure": "Watershed management works (soil and water conservation schemes).",
    "lulc": "Land use / land cover classes, also used to assign Manning's roughness in HEC-RAS.",
    "lithology": "Geological formations, used as the permeability factor of the susceptibility analysis.",
    "dem": "Digital elevation model of the governorate (23 to 924 m a.s.l.), base of the hydraulic terrain.",
}


def _json(path, default=None):
    try:
        with open(os.path.join(config.DATA_DIR, path), encoding="utf-8") as fh:
            return json.load(fh)
    except (OSError, ValueError):
        return default


def seed_data(force=False):
    """Import layers, GeoJSON, simulations and results. Skips if already present unless force=True."""
    if Layer.query.first() and not force:
        return False
    if force:
        for model in (LayerData, Layer, LayerGroup, Simulation, ResultSet):
            model.query.delete()
        db.session.flush()

    cat = _json("layers.json", {"groups": []})
    lpos = 0
    for gpos, g in enumerate(cat["groups"]):
        group = LayerGroup(name=g["name"], position=gpos)
        db.session.add(group)
        db.session.flush()
        for d in g["layers"]:
            lpos += 1
            extra = {k: v for k, v in d.items() if k not in
                     ("id", "title", "type", "geometry", "file", "meta", "visible", "three_d")}
            layer = Layer(id=d["id"], group_id=group.id, title=d["title"], kind=d["type"], geometry=d.get("geometry"),
                          file=d.get("file"), meta_file=d.get("meta"), config=extra,
                          description=DESCRIPTIONS.get(d["id"]),
                          source="HEC-RAS 7.0.2 - Plan 01" if d["id"] in ("depth_max", "wse_max", "contour_bands")
                          else "Course dataset (processed in QGIS / ArcGIS)",
                          visible_default=bool(d.get("visible")), three_d=d.get("three_d", True) is not False,
                          position=lpos)
            gj = _json(os.path.join("layers", d["file"])) if d["type"] == "vector" else None
            if gj:
                layer.feature_count = len(gj.get("features", []))
            db.session.add(layer)
            db.session.flush()
            if gj:
                db.session.add(LayerData(layer_id=d["id"], geojson=gj))

    for pos, s in enumerate(_json("simulations.json", {"simulations": []})["simulations"]):
        meta = _json(os.path.join("simulations", s["folder"], "simulation.json"))
        if meta:
            db.session.add(Simulation(id=s["id"], title=s.get("title", meta.get("title")), folder=s["folder"],
                                      meta=meta, position=pos))

    results = _json("results.json", {})
    project = _json("project.json", {})
    if results.get("hydraulic"):
        db.session.add(ResultSet(key="hydraulic", data=results["hydraulic"]))
    if project.get("ahp"):
        db.session.add(ResultSet(key="ahp", data=project["ahp"]))
    if project:
        db.session.add(ResultSet(key="project", data=project))
    exposure = _json("exposure.json")
    if exposure:
        db.session.add(ResultSet(key="exposure", data=exposure))
    db.session.commit()
    return True


def ensure_admin(password=None, username=None, email=None, reset=False):
    """Create the single administrator account, or update it when reset=True. Returns (user, generated_pw)."""
    username = username or config.ADMIN_USERNAME
    email = (email or config.ADMIN_EMAIL).lower()
    admin = User.query.filter_by(role="admin").first()
    generated = None
    if admin and not reset:
        return admin, None
    pw = password or config.ADMIN_PASSWORD
    if not pw:
        pw = generated = secrets.token_urlsafe(12)
    if admin:
        admin.username, admin.email = username, email
        admin.password_hash = generate_password_hash(pw)
        admin.is_active = True
    else:
        clash = User.query.filter((User.username == username) | (User.email == email)).first()
        if clash:
            clash.role, clash.password_hash, clash.is_active = "admin", generate_password_hash(pw), True
            admin = clash
        else:
            admin = User(username=username, email=email, password_hash=generate_password_hash(pw),
                         role="admin", full_name="Platform administrator")
            db.session.add(admin)
    db.session.commit()
    return admin, generated
