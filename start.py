"""Entrypoint with no shell operators, for platforms (e.g. SnapDeploy) that
only accept a simple start command like ``python start.py``.

Runs the database migration in-process, then replaces this process with
gunicorn (equivalent to ``migrate && exec gunicorn ...`` but without relying
on a shell to interpret ``&&``).
"""
import os

from flask_migrate import upgrade

from app import create_app

app = create_app()

with app.app_context():
    upgrade()

port = os.environ.get("PORT", "8000")
os.execvp(
    "gunicorn",
    [
        "gunicorn",
        "--bind", f"0.0.0.0:{port}",
        "--workers", "1",
        "--threads", "4",
        "--timeout", "60",
        "wsgi:app",
    ],
)
