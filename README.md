# FloodMapping · Flood Mapping of Jendouba

Interactive web platform for the Medjerda floodplain in Jendouba (Tunisia). It presents the GIS
work (QGIS / ArcGIS), the HEC-RAS 2D results (Plan 01) and the indices we computed from them, on a
2D map, a 3D globe and a set of result pages. All map data, results, users and activity live in a
**PostgreSQL** database.

| Page | What it shows |
|---|---|
| `/` | Project overview, intro video, key numbers, preview map |
| `/method` | Data, QGIS/ArcGIS processing, AHP weights, HEC-RAS set-up |
| `/results` | Depth classes, hazard, flood progression, land cover, lithology, settlements, dams |
| `/team` | Team and supervision |
| `/dashboard` | Interactive map (sign-in required): layers, 2D/3D flood animation, point depth readout, analysis, field notes |
| `/admin` | Administrator console: users, activity log, layers, notes, database |

## Stack

- **Backend:** Flask 3, Flask-SQLAlchemy, PostgreSQL (psycopg 3). Falls back to SQLite when no `DATABASE_URL` is set.
- **2D map:** Leaflet with cross-faded raster frames and RGB-encoded value rasters for click-to-read depth.
- **3D globe:** CesiumJS (world terrain, Esri imagery, OSM buildings, flood frames draped on the terrain).
- **Charts:** Chart.js.

## Run it locally

Requires Python 3.11+ and a PostgreSQL server (any recent version).

```bash
git clone https://github.com/<owner>/FloodMapping.git
cd FloodMapping
python -m venv .venv
.venv\Scripts\activate          # Windows  (Linux/macOS: source .venv/bin/activate)
pip install -r requirements.txt
```

Create the database:

```sql
CREATE USER flood WITH PASSWORD 'choose-a-password';
CREATE DATABASE floodmapping OWNER flood;
```

Copy `.env.example` to `.env` and fill it in (database URL, secret key, Cesium token, admin account).
Then start the app:

```bash
python app.py                    # http://localhost:5000
```

On first start the app creates the tables, imports everything in `data/` (layers, GeoJSON, simulation
metadata, results) into PostgreSQL and creates the administrator from `ADMIN_*`. If `ADMIN_PASSWORD`
is empty, a random password is generated and printed once in the console.

### Accounts

- **Sign up** at `/register`: regular users can open the map, save notes and view results.
- **Admin** signs in at `/admin/login`. There is exactly one admin account, managed with `manage.py`.

### Management commands

```bash
python manage.py db-info                    # which database is in use, row counts
python manage.py seed --force               # re-import data/ into the database
python manage.py create-admin [user] [email]
python manage.py set-password <user>
python manage.py list-users
```

## Deploy

GitHub Pages only serves static files, so it cannot run Flask or PostgreSQL. The repository is ready
for **Render** (free tier):

1. Push this repository to GitHub.
2. On render.com: **New → Blueprint**, choose the repository. `render.yaml` creates the web service and a PostgreSQL database.
3. Fill in `ADMIN_EMAIL`, `ADMIN_PASSWORD` and `CESIUM_ION_TOKEN` when asked.

The `Procfile` also works on Railway, Heroku-style hosts and similar.

## Project layout

```
app.py              routes, APIs, auth
models.py           SQLAlchemy models (users, layers, layer_data, simulations, result_sets, notes, activity)
seed.py             imports data/ into the database, creates the admin
manage.py           command-line administration
config.py           settings from .env
data/               layers.json + GeoJSON, rasters, simulation frames, results/exposure/project JSON
database/           schema_postgres.sql (reference DDL)
templates/, static/ pages, CSS, JavaScript
tools/              data preparation: GeoTIFF to web overlays, HEC-RAS import, exposure analysis, poster
```

## Data pipeline

1. Raw data from the course (DEM, land cover, lithology, hydrography, localities, dams) cleaned and reprojected in QGIS/ArcGIS (EPSG:22332 to EPSG:4326).
2. HEC-RAS 7.0.2 2D model, 100 m mesh (178,902 cells), design hydrograph peaking at 4,500 m³/s.
3. Maximum depth and WSE rasters exported as GeoTIFF, converted with `tools/import_hecras.py` and `tools/tif_to_overlay.py`.
4. Vector layers exported to GeoJSON (`tools/prepare_layers.py`).
5. Exposure indices computed with `tools/analyze_exposure.py` into `data/exposure.json`.

The animation is a **stage-based reconstruction** of the HEC-RAS maximum depth (water surface lowered
step by step), because ordered time-step depth rasters could not be exported.

## Intro video

Put the screen recording at `static/videos/intro.mp4` (H.264). The home page shows it automatically;
without it a poster image is shown.
