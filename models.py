"""Database models (SQLAlchemy). Works on PostgreSQL (production) and SQLite (local fallback)."""
from datetime import datetime, timezone

from flask_sqlalchemy import SQLAlchemy
from sqlalchemy import JSON
from sqlalchemy.dialects.postgresql import JSONB

db = SQLAlchemy()
JSONType = JSON().with_variant(JSONB(), "postgresql")


def now():
    return datetime.now(timezone.utc)


class User(db.Model):
    __tablename__ = "users"
    id = db.Column(db.Integer, primary_key=True)
    username = db.Column(db.String(40), unique=True, nullable=False, index=True)
    email = db.Column(db.String(254), unique=True, nullable=False, index=True)
    password_hash = db.Column(db.String(256), nullable=False)
    full_name = db.Column(db.String(120))
    organisation = db.Column(db.String(120))
    role = db.Column(db.String(10), nullable=False, default="user")          # 'admin' | 'user'
    is_active = db.Column(db.Boolean, nullable=False, default=True)
    created_at = db.Column(db.DateTime(timezone=True), nullable=False, default=now)
    last_login_at = db.Column(db.DateTime(timezone=True))

    @property
    def is_admin(self):
        return self.role == "admin"

    def public(self):
        return dict(id=self.id, username=self.username, email=self.email, full_name=self.full_name,
                    organisation=self.organisation, role=self.role, is_active=self.is_active,
                    created_at=iso(self.created_at), last_login_at=iso(self.last_login_at))


class ActivityLog(db.Model):
    __tablename__ = "activity_log"
    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(db.Integer, db.ForeignKey("users.id", ondelete="SET NULL"), index=True)
    event = db.Column(db.String(40), nullable=False, index=True)
    detail = db.Column(db.String(200))
    ip = db.Column(db.String(64))
    created_at = db.Column(db.DateTime(timezone=True), nullable=False, default=now, index=True)
    user = db.relationship("User", lazy="joined")


class UserNote(db.Model):
    __tablename__ = "user_notes"
    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(db.Integer, db.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    lat = db.Column(db.Float)
    lon = db.Column(db.Float)
    note = db.Column(db.String(500), nullable=False)
    created_at = db.Column(db.DateTime(timezone=True), nullable=False, default=now)
    user = db.relationship("User", lazy="joined")

    def public(self):
        return dict(id=self.id, lat=self.lat, lon=self.lon, note=self.note, created_at=iso(self.created_at),
                    username=self.user.username if self.user else None)


class LayerGroup(db.Model):
    __tablename__ = "layer_groups"
    id = db.Column(db.Integer, primary_key=True)
    name = db.Column(db.String(120), unique=True, nullable=False)
    position = db.Column(db.Integer, nullable=False, default=0)
    layers = db.relationship("Layer", back_populates="group", order_by="Layer.position")


class Layer(db.Model):
    """Catalogue entry of a map layer. Vector features live in LayerData, raster images on disk."""
    __tablename__ = "layers"
    id = db.Column(db.String(60), primary_key=True)
    group_id = db.Column(db.Integer, db.ForeignKey("layer_groups.id", ondelete="CASCADE"), nullable=False)
    title = db.Column(db.String(160), nullable=False)
    kind = db.Column(db.String(10), nullable=False)               # 'vector' | 'raster'
    geometry = db.Column(db.String(10))                           # point | line | polygon
    file = db.Column(db.String(200))
    meta_file = db.Column(db.String(200))
    description = db.Column(db.Text)
    source = db.Column(db.String(200))
    config = db.Column(JSONType, nullable=False, default=dict)     # style, fields, category, popup_title, unit...
    visible_default = db.Column(db.Boolean, nullable=False, default=False)
    three_d = db.Column(db.Boolean, nullable=False, default=True)
    published = db.Column(db.Boolean, nullable=False, default=True)
    position = db.Column(db.Integer, nullable=False, default=0)
    feature_count = db.Column(db.Integer)
    updated_at = db.Column(db.DateTime(timezone=True), nullable=False, default=now, onupdate=now)
    group = db.relationship("LayerGroup", back_populates="layers")

    def to_client(self):
        d = dict(self.config or {})
        d.update(id=self.id, title=self.title, type=self.kind, geometry=self.geometry, file=self.file,
                 meta=self.meta_file, description=self.description, source=self.source,
                 visible=self.visible_default, three_d=self.three_d, feature_count=self.feature_count)
        return d


class LayerData(db.Model):
    """GeoJSON FeatureCollection of a vector layer (JSONB on PostgreSQL)."""
    __tablename__ = "layer_data"
    layer_id = db.Column(db.String(60), db.ForeignKey("layers.id", ondelete="CASCADE"), primary_key=True)
    geojson = db.Column(JSONType, nullable=False)
    crs_source = db.Column(db.String(20), default="EPSG:22332")
    imported_at = db.Column(db.DateTime(timezone=True), nullable=False, default=now)


class Simulation(db.Model):
    __tablename__ = "simulations"
    id = db.Column(db.String(60), primary_key=True)
    title = db.Column(db.String(160), nullable=False)
    folder = db.Column(db.String(120), nullable=False)
    meta = db.Column(JSONType, nullable=False)                     # frames, classes, bounds, notices
    published = db.Column(db.Boolean, nullable=False, default=True)
    position = db.Column(db.Integer, nullable=False, default=0)


class ResultSet(db.Model):
    """Named analysis results (hydraulic statistics, AHP weights, exposure, project facts)."""
    __tablename__ = "result_sets"
    key = db.Column(db.String(40), primary_key=True)
    data = db.Column(JSONType, nullable=False)
    updated_at = db.Column(db.DateTime(timezone=True), nullable=False, default=now, onupdate=now)


def iso(dt):
    return dt.isoformat() if dt else None
