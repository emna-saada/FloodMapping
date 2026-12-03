"""Administration commands.

    python manage.py init-db                  create the tables and load the project data
    python manage.py seed --force             reload layers / simulations / results from data/
    python manage.py create-admin [username] [email]   create or reset THE administrator account
    python manage.py set-password <username>
    python manage.py list-users
    python manage.py db-info                  show which database is in use
"""
import getpass, sys

from werkzeug.security import generate_password_hash

from app import app
from models import User, db
from seed import ensure_admin, seed_data


def ask_password(prompt="Password (8+ characters): "):
    pwd = getpass.getpass(prompt)
    if len(pwd) < 8:
        sys.exit("Password too short.")
    if getpass.getpass("Repeat: ") != pwd:
        sys.exit("Passwords do not match.")
    return pwd


def main(argv):
    cmd = argv[1] if len(argv) > 1 else ""
    with app.app_context():
        if cmd == "init-db":
            db.create_all()
            print("Data loaded." if seed_data() else "Data already present (use: seed --force).")
        elif cmd == "seed":
            db.create_all()
            seed_data(force="--force" in argv)
            print("Project data reloaded.")
        elif cmd == "create-admin":
            user = argv[2] if len(argv) > 2 else None
            email = argv[3] if len(argv) > 3 else None
            admin, _ = ensure_admin(password=ask_password(), username=user, email=email, reset=True)
            print(f"Administrator ready: {admin.username} <{admin.email}>")
        elif cmd == "set-password" and len(argv) > 2:
            u = User.query.filter_by(username=argv[2]).first()
            if not u:
                sys.exit("No such user.")
            u.password_hash = generate_password_hash(ask_password("New password (8+ characters): "))
            db.session.commit()
            print("Password updated.")
        elif cmd == "list-users":
            for u in User.query.order_by(User.id):
                print(f"{u.id:>4}  {u.username:<20} {u.email:<32} {u.role:<6} {'active' if u.is_active else 'disabled'}")
        elif cmd == "db-info":
            e = db.engine
            print(f"{e.dialect.name}  ->  {e.url.render_as_string(hide_password=True)}")
        else:
            print(__doc__)


if __name__ == "__main__":
    main(sys.argv)
