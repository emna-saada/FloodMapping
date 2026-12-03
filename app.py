"""FloodMapping - Jendouba flood platform (Flask + PostgreSQL)."""
import json, os, secrets, time
from collections import defaultdict, deque
from datetime import datetime, timedelta, timezone
from functools import wraps

from flask import (Flask, abort, flash, jsonify, redirect, render_template, request, send_from_directory,
                   session, url_for)
from sqlalchemy import func, inspect, text
from sqlalchemy.exc import IntegrityError
from werkzeug.security import check_password_hash, generate_password_hash

import config
from models import (ActivityLog, Layer, LayerData, LayerGroup, ResultSet, Simulation, User, UserNote, db, iso)
from seed import ensure_admin, seed_data

app = Flask(__name__)
if os.environ.get("RENDER") or os.environ.get("BEHIND_PROXY") == "1":
    # Render (and similar hosts) terminate HTTPS at a proxy: trust its X-Forwarded-* headers.
    from werkzeug.middleware.proxy_fix import ProxyFix
    app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1, x_host=1)


def _secret():
    if config.SECRET_KEY:
        return config.SECRET_KEY
    path = os.path.join(config.BASE_DIR, "database", ".secret_key")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    if not os.path.exists(path):
        with open(path, "w") as fh:
            fh.write(secrets.token_hex(32))
    return open(path).read().strip()


os.makedirs(os.path.join(config.BASE_DIR, "database"), exist_ok=True)
app.config.update(
    SECRET_KEY=_secret(), SQLALCHEMY_DATABASE_URI=config.DATABASE_URL,
    SQLALCHEMY_ENGINE_OPTIONS={"pool_pre_ping": True},
    SESSION_COOKIE_HTTPONLY=True, SESSION_COOKIE_SAMESITE="Lax", SESSION_COOKIE_SECURE=config.SECURE_COOKIES,
    PERMANENT_SESSION_LIFETIME=timedelta(hours=12), MAX_CONTENT_LENGTH=1024 * 1024, JSON_SORT_KEYS=False)
db.init_app(app)


def init_db():
    with app.app_context():
        db.create_all()
        seeded = seed_data()
        admin, generated = ensure_admin()
        if seeded:
            print("[init] Project data loaded into the database.")
        if generated:
            print(f"[init] Administrator '{admin.username}' created with password: {generated}")
            print("[init] Write it down now, or set it with: python manage.py create-admin")
        db.session.remove()
        db.engine.dispose()          # do not share pooled connections with forked gunicorn workers


# ------------------------------------------------------------------ helpers
def current_user():
    uid = session.get("user_id")
    if not uid:
        return None
    u = db.session.get(User, uid)
    if not u or not u.is_active:
        session.clear()
        return None
    return u


def log(event, detail=None, user_id=None):
    try:
        db.session.add(ActivityLog(user_id=user_id or session.get("user_id"), event=event[:40],
                                   detail=(detail or "")[:200] or None, ip=request.remote_addr))
        db.session.commit()
    except Exception:
        db.session.rollback()


def wants_json():
    return request.path.startswith(("/api/", "/data/"))


def login_required(view):
    @wraps(view)
    def wrapped(*a, **kw):
        if not current_user():
            if wants_json():
                return jsonify(error="authentication required"), 401
            flash("Sign in or create a free account to open the interactive map.", "info")
            return redirect(url_for("login", next=request.path))
        return view(*a, **kw)
    return wrapped


def admin_required(view):
    @wraps(view)
    def wrapped(*a, **kw):
        u = current_user()
        if not u or not u.is_admin:
            if wants_json():
                return jsonify(error="administrator only"), 403
            return redirect(url_for("admin_login", next=request.path))
        return view(*a, **kw)
    return wrapped


def csrf_token():
    if "_csrf" not in session:
        session["_csrf"] = secrets.token_hex(16)
    return session["_csrf"]


@app.before_request
def check_csrf():
    if request.method in ("POST", "PATCH", "PUT", "DELETE"):
        sent = request.headers.get("X-CSRF-Token") if request.path.startswith("/api/") else request.form.get("_csrf")
        if not sent or sent != session.get("_csrf"):
            if request.path.startswith("/api/"):
                return jsonify(error="invalid token, reload the page"), 400
            abort(400, "Invalid or missing form token. Reload the page and try again.")


# Simple in-memory brute-force protection for the sign-in forms.
_FAILS = defaultdict(deque)


def too_many_attempts(key):
    q, cutoff = _FAILS[key], time.time() - 600
    while q and q[0] < cutoff:
        q.popleft()
    return len(q) >= 8


@app.context_processor
def inject():
    def asset_exists(rel):
        return os.path.isfile(os.path.join(app.static_folder, rel))
    u = current_user()
    return dict(csrf_token=csrf_token, asset_exists=asset_exists, user=u,
                allow_registration=config.ALLOW_REGISTRATION, year=datetime.now().year)


@app.after_request
def headers(resp):
    resp.headers.setdefault("X-Content-Type-Options", "nosniff")
    resp.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    resp.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
    return resp


def results_dict():
    return {r.key: r.data for r in ResultSet.query.all()}


def load_json(name, default=None):
    try:
        with open(os.path.join(config.DATA_DIR, name), encoding="utf-8") as fh:
            return json.load(fh)
    except (OSError, ValueError):
        return default


def public_summary():
    r = results_dict()
    hy, pj, ex = r.get("hydraulic", {}), r.get("project", {}), r.get("exposure", {})
    sim = Simulation.query.filter_by(published=True).order_by(Simulation.position).first()
    frames = [dict(label=f.get("label"), stage=f.get("stage"), area_km2=f.get("area_km2"), max_depth=f.get("max_depth"))
              for f in (sim.meta.get("frames", []) if sim else [])]
    study = db.session.get(LayerData, "study_area")
    return dict(hydraulic=hy, project=pj, exposure=ex, ahp=r.get("ahp", {}), frames=frames,
                layer_count=Layer.query.filter_by(published=True).count(),
                feature_count=db.session.query(func.coalesce(func.sum(Layer.feature_count), 0)).scalar(),
                study_area_km2=round(sum(f["properties"].get("KM2") or 0 for f in study.geojson["features"]), 1) if study else None)


# ------------------------------------------------------------------ public pages
@app.route("/")
def home():
    return render_template("home.html", page="home", s=public_summary())


@app.route("/method")
def method():
    return render_template("method.html", page="method", s=public_summary(),
                           layers=Layer.query.order_by(Layer.position).all())


@app.route("/results")
def results():
    return render_template("results.html", page="results", s=public_summary())


@app.route("/team")
def team():
    return render_template("team.html", page="team", team=load_json("team.json", {"members": []}))


# old URLs of the first version
app.add_url_rule("/about", "about", lambda: redirect(url_for("method"), 301))
app.add_url_rule("/learn-more", "learn_more", lambda: redirect(url_for("method"), 301))


@app.route("/api/public/summary")
def api_public_summary():
    return jsonify(public_summary())


@app.route("/api/public/preview")
def api_public_preview():
    """Light layers for the homepage teaser map (study limit + main rivers + flood extent image)."""
    out = {}
    for lid in ("study_area", "river_network"):
        d = db.session.get(LayerData, lid)
        if d:
            gj = d.geojson
            if lid == "river_network":
                gj = dict(type="FeatureCollection",
                          features=[f for f in gj["features"] if (f["properties"].get("ORD_STR") or 0) >= 3])
            out[lid] = gj
    sim = Simulation.query.filter_by(published=True).order_by(Simulation.position).first()
    if sim:
        peak = next((f for f in sim.meta["frames"] if f.get("stage") == 1.0), sim.meta["frames"][-1])
        out["flood"] = dict(bounds=sim.meta["bounds"], image=url_for("preview_image", folder=sim.folder, name=peak["file"]))
    return jsonify(out)


@app.route("/preview/<folder>/<name>")
def preview_image(folder, name):
    sim = Simulation.query.filter_by(folder=folder, published=True).first_or_404()
    peak = next((f for f in sim.meta["frames"] if f.get("stage") == 1.0), None)
    if not peak or peak["file"] != name:
        abort(404)
    return send_from_directory(os.path.join(config.DATA_DIR, "simulations", folder), name, max_age=86400)


# ------------------------------------------------------------------ accounts
def _safe_next(default):
    nxt = request.args.get("next", "")
    return nxt if nxt.startswith("/") and not nxt.startswith("//") else default


def _do_login(admin_only):
    ident = request.form.get("username", "").strip()
    pwd = request.form.get("password", "")
    key = (request.remote_addr, "admin" if admin_only else "user")
    if too_many_attempts(key):
        flash("Too many failed attempts. Wait 10 minutes and try again.", "error")
        return None
    u = User.query.filter((User.username == ident) | (User.email == ident.lower())).first()
    ok = u and u.is_active and check_password_hash(u.password_hash, pwd) and (u.is_admin or not admin_only)
    if not ok:
        _FAILS[key].append(time.time())
        log("admin_login_failed" if admin_only else "login_failed", ident[:60])
        flash("This account is not an administrator." if (u and admin_only and not u.is_admin and
              check_password_hash(u.password_hash, pwd)) else "Incorrect username or password.", "error")
        return None
    session.clear()
    session.permanent = True
    session.update(user_id=u.id)
    u.last_login_at = datetime.now(timezone.utc)
    db.session.commit()
    log("admin_login" if admin_only else "login", user_id=u.id)
    return u


@app.route("/login", methods=["GET", "POST"])
def login():
    if request.method == "POST":
        u = _do_login(False)
        if u:
            return redirect(_safe_next(url_for("admin_console") if u.is_admin else url_for("dashboard")))
    return render_template("login.html", page="login")


@app.route("/admin/login", methods=["GET", "POST"])
def admin_login():
    if request.method == "POST":
        if _do_login(True):
            return redirect(_safe_next(url_for("admin_console")))
    return render_template("admin_login.html", page="admin-login")


@app.route("/register", methods=["GET", "POST"])
def register():
    if not config.ALLOW_REGISTRATION:
        abort(404)
    form = {}
    if request.method == "POST":
        form = {k: request.form.get(k, "").strip() for k in ("username", "email", "full_name", "organisation")}
        p, p2 = request.form.get("password", ""), request.form.get("password2", "")
        errors = []
        if not (3 <= len(form["username"]) <= 40) or not form["username"].replace("_", "").replace(".", "").isalnum():
            errors.append("Username: 3 to 40 letters, digits, dots or underscores.")
        if "@" not in form["email"] or "." not in form["email"].split("@")[-1]:
            errors.append("Enter a valid e-mail address.")
        if len(p) < 8:
            errors.append("Password: at least 8 characters.")
        if p != p2:
            errors.append("The two passwords do not match.")
        if not errors:
            try:
                u = User(username=form["username"], email=form["email"].lower(), password_hash=generate_password_hash(p),
                         full_name=form["full_name"][:120] or None, organisation=form["organisation"][:120] or None,
                         role="user")
                db.session.add(u)
                db.session.commit()
                log("register", user_id=u.id)
                flash("Account created. Sign in to open the interactive map.", "success")
                return redirect(url_for("login"))
            except IntegrityError:
                db.session.rollback()
                errors.append("This username or e-mail is already registered.")
        for e in errors:
            flash(e, "error")
    return render_template("register.html", page="register", form=form)


@app.route("/logout", methods=["POST"])
def logout():
    if session.get("user_id"):
        log("logout")
    session.clear()
    flash("You have been signed out.", "info")
    return redirect(url_for("home"))


# ------------------------------------------------------------------ dashboard + protected data
@app.route("/dashboard")
@login_required
def dashboard():
    return render_template("dashboard.html", page="dashboard")


@app.route("/api/config")
@login_required
def api_config():
    groups = []
    for g in LayerGroup.query.order_by(LayerGroup.position).all():
        ls = [l.to_client() for l in g.layers if l.published]
        if ls:
            groups.append(dict(name=g.name, layers=ls))
    sims = []
    for s in Simulation.query.filter_by(published=True).order_by(Simulation.position).all():
        m = dict(s.meta)
        m.update(id=s.id, title=s.title, folder=s.folder)
        sims.append(m)
    u = current_user()
    return jsonify(layers=dict(center=[36.557363, 8.63291], zoom=10, groups=groups), simulations=sims,
                   results=results_dict(), cesium_token=config.CESIUM_ION_TOKEN,
                   user=dict(username=u.username, role=u.role))


@app.route("/api/layers/<layer_id>.geojson")
@login_required
def api_layer_geojson(layer_id):
    layer = db.session.get(Layer, layer_id)
    data = db.session.get(LayerData, layer_id)
    if not layer or not layer.published or not data:
        return jsonify(error="unknown layer"), 404
    resp = jsonify(data.geojson)
    resp.headers["Cache-Control"] = "private, max-age=3600"
    return resp


@app.route("/data/<path:filename>")
@login_required
def data_files(filename):
    if not filename.startswith(("rasters/", "simulations/")) or filename.lower().endswith(".tif"):
        abort(404)
    return send_from_directory(config.DATA_DIR, filename, max_age=3600)


@app.route("/api/activity", methods=["POST"])
@login_required
def api_activity():
    body = request.get_json(silent=True) or {}
    log(str(body.get("event", "view"))[:40], str(body.get("detail", ""))[:200])
    return jsonify(ok=True)


@app.route("/api/notes", methods=["GET", "POST"])
@login_required
def api_notes():
    uid = session["user_id"]
    if request.method == "POST":
        b = request.get_json(silent=True) or {}
        note = str(b.get("note", "")).strip()[:500]
        if not note:
            return jsonify(error="empty note"), 400
        try:
            lat, lon = float(b["lat"]), float(b["lon"])
        except (KeyError, TypeError, ValueError):
            lat = lon = None
        db.session.add(UserNote(user_id=uid, lat=lat, lon=lon, note=note))
        db.session.commit()
    notes = UserNote.query.filter_by(user_id=uid).order_by(UserNote.id.desc()).limit(100).all()
    return jsonify(notes=[n.public() for n in notes])


@app.route("/api/notes/<int:nid>", methods=["DELETE"])
@login_required
def api_note_delete(nid):
    n = UserNote.query.filter_by(id=nid, user_id=session["user_id"]).first_or_404()
    db.session.delete(n)
    db.session.commit()
    return jsonify(ok=True)


# ------------------------------------------------------------------ admin console
@app.route("/admin")
@admin_required
def admin_console():
    return render_template("admin.html", page="admin")


@app.route("/api/admin/overview")
@admin_required
def api_admin_overview():
    since = datetime.now(timezone.utc) - timedelta(days=13)
    day = func.date(ActivityLog.created_at)
    per_day = db.session.query(day, ActivityLog.event, func.count()).filter(ActivityLog.created_at >= since) \
        .group_by(day, ActivityLog.event).all()
    series = defaultdict(lambda: defaultdict(int))
    for d, ev, n in per_day:
        series[str(d)][ev] += n
    days = [(since + timedelta(days=i)).date().isoformat() for i in range(14)]
    ev_count = lambda ev: ActivityLog.query.filter_by(event=ev).count()
    engine = db.engine
    return jsonify(
        db=dict(dialect=engine.dialect.name, server=str(engine.url.host or "local file"),
                database=str(engine.url.database).split("/")[-1].split("\\")[-1],
                tables=sorted(inspect(engine).get_table_names())),
        counts=dict(users=User.query.count(), active_users=User.query.filter_by(is_active=True).count(),
                    logins=ev_count("login") + ev_count("admin_login"), failed=ev_count("login_failed") + ev_count("admin_login_failed"),
                    sim_views=ev_count("simulation_view"), notes=UserNote.query.count(),
                    layers=Layer.query.count(), features=db.session.query(func.coalesce(func.sum(Layer.feature_count), 0)).scalar()),
        days=days, logins=[series[d].get("login", 0) + series[d].get("admin_login", 0) for d in days],
        views=[series[d].get("simulation_view", 0) for d in days],
        registrations=[series[d].get("register", 0) for d in days])


@app.route("/api/admin/users")
@admin_required
def api_admin_users():
    return jsonify(users=[u.public() for u in User.query.order_by(User.id).all()])


@app.route("/api/admin/users/<int:uid>", methods=["PATCH", "DELETE"])
@admin_required
def api_admin_user(uid):
    u = db.session.get(User, uid) or abort(404)
    if u.is_admin:
        return jsonify(error="the administrator account cannot be changed here (use manage.py)"), 400
    if request.method == "DELETE":
        db.session.delete(u)
        db.session.commit()
        log("admin_delete_user", u.username)
        return jsonify(ok=True)
    b = request.get_json(silent=True) or {}
    if "is_active" in b:
        u.is_active = bool(b["is_active"])
        log("admin_toggle_user", f"{u.username}:{'on' if u.is_active else 'off'}")
    db.session.commit()
    return jsonify(user=u.public())


@app.route("/api/admin/activity")
@admin_required
def api_admin_activity():
    q = ActivityLog.query.order_by(ActivityLog.id.desc())
    ev = request.args.get("event")
    if ev:
        q = q.filter(ActivityLog.event == ev)
    rows = q.limit(min(int(request.args.get("limit", 200)), 1000)).all()
    return jsonify(events=[dict(id=r.id, event=r.event, detail=r.detail, ip=r.ip, created_at=iso(r.created_at),
                                username=r.user.username if r.user else None) for r in rows])


@app.route("/api/admin/layers")
@admin_required
def api_admin_layers():
    out = []
    for l in Layer.query.order_by(Layer.position).all():
        out.append(dict(id=l.id, title=l.title, kind=l.kind, group=l.group.name, feature_count=l.feature_count,
                        published=l.published, visible_default=l.visible_default, three_d=l.three_d,
                        source=l.source, updated_at=iso(l.updated_at)))
    return jsonify(layers=out)


@app.route("/api/admin/layers/<layer_id>", methods=["PATCH"])
@admin_required
def api_admin_layer(layer_id):
    l = db.session.get(Layer, layer_id) or abort(404)
    b = request.get_json(silent=True) or {}
    for k in ("published", "visible_default"):
        if k in b:
            setattr(l, k, bool(b[k]))
    if "title" in b and str(b["title"]).strip():
        l.title = str(b["title"]).strip()[:160]
    db.session.commit()
    log("admin_layer", f"{l.id}:{'pub' if l.published else 'hidden'}")
    return jsonify(ok=True)


@app.route("/api/admin/notes")
@admin_required
def api_admin_notes():
    return jsonify(notes=[n.public() for n in UserNote.query.order_by(UserNote.id.desc()).limit(300).all()])


@app.route("/healthz")
def healthz():
    try:
        db.session.execute(text("SELECT 1"))
        return jsonify(ok=True, db=db.engine.dialect.name)
    except Exception as e:  # pragma: no cover
        return jsonify(ok=False, error=str(e)[:200]), 500


@app.errorhandler(404)
def not_found(_e):
    if wants_json():
        return jsonify(error="not found"), 404
    return render_template("error.html", page="error", code=404, message="This page does not exist."), 404


init_db()

if __name__ == "__main__":
    app.run(debug=os.environ.get("FLASK_DEBUG") == "1", port=int(os.environ.get("PORT", 5000)))
