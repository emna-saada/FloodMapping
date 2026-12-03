"""Settings. Values come from environment variables or from a local .env file (see .env.example)."""
import os

from dotenv import load_dotenv

BASE_DIR = os.path.abspath(os.path.dirname(__file__))
load_dotenv(os.path.join(BASE_DIR, ".env"))


def _db_url():
    url = os.environ.get("DATABASE_URL", "").strip()
    if not url:
        # Local fallback so the site still starts without PostgreSQL.
        return "sqlite:///" + os.path.join(BASE_DIR, "database", "platform.db").replace("\\", "/")
    # Hosting providers often give postgres:// ; SQLAlchemy + psycopg 3 needs postgresql+psycopg://
    for prefix in ("postgres://", "postgresql://"):
        if url.startswith(prefix):
            return "postgresql+psycopg://" + url[len(prefix):]
    return url


DATABASE_URL = _db_url()
SECRET_KEY = os.environ.get("SECRET_KEY", "")
CESIUM_ION_TOKEN = os.environ.get("CESIUM_ION_TOKEN", "")
ALLOW_REGISTRATION = os.environ.get("ALLOW_REGISTRATION", "1") == "1"

# The single administrator account. It is created (or updated) by `python manage.py create-admin`
# and, on first start, from these variables when the database has no administrator yet.
ADMIN_USERNAME = os.environ.get("ADMIN_USERNAME", "admin")
ADMIN_EMAIL = os.environ.get("ADMIN_EMAIL", "admin@floodmapping.local")
ADMIN_PASSWORD = os.environ.get("ADMIN_PASSWORD", "")

DATA_DIR = os.path.join(BASE_DIR, "data")
SECURE_COOKIES = os.environ.get("SECURE_COOKIES", "0") == "1"
