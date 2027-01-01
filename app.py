"""TaskLedger: REST API (business tier) on top of SQLAlchemy (data tier)."""
import os
import secrets
from datetime import UTC, datetime
from functools import wraps

from dotenv import load_dotenv
from flask import Flask, g, jsonify, render_template, request, session
from flask_limiter import Limiter
from flask_limiter.util import get_remote_address
from flask_migrate import Migrate
from flask_sqlalchemy import SQLAlchemy
from sqlalchemy import CheckConstraint
from werkzeug.exceptions import HTTPException
from werkzeug.middleware.proxy_fix import ProxyFix
from werkzeug.security import check_password_hash, generate_password_hash

load_dotenv()
db = SQLAlchemy()
migrate = Migrate()
limiter = Limiter(get_remote_address, storage_uri="memory://")


class User(db.Model):
    __tablename__ = "users"
    id = db.Column(db.Integer, primary_key=True)
    username = db.Column(db.String(40), unique=True, nullable=False)
    password_hash = db.Column(db.String(256), nullable=False)


class Task(db.Model):
    __tablename__ = "user_tasks"
    __table_args__ = (
        CheckConstraint("status IN ('pending', 'completed')", name="ck_user_tasks_status"),
    )
    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(db.Integer, db.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    title = db.Column(db.String(160), nullable=False)
    description = db.Column(db.String(1000), nullable=False, default="")
    status = db.Column(db.String(10), nullable=False, default="pending")
    created_at = db.Column(db.DateTime(timezone=True), nullable=False, default=lambda: datetime.now(UTC))
    updated_at = db.Column(db.DateTime(timezone=True), nullable=False, default=lambda: datetime.now(UTC), onupdate=lambda: datetime.now(UTC))

    def to_dict(self):
        return {
            "id": self.id,
            "title": self.title,
            "description": self.description,
            "status": self.status,
            "created_at": self.created_at.isoformat(),
            "updated_at": self.updated_at.isoformat(),
        }


def database_url(raw):
    """Hosted providers hand out postgres:// URLs; SQLAlchemy needs the driver name."""
    url = (raw or "").strip() or "sqlite:///tasks.db"
    for prefix in ("postgres://", "postgresql://"):
        if url.startswith(prefix):
            return "postgresql+psycopg://" + url[len(prefix):]
    return url


def error(message, code):
    return jsonify({"error": message}), code


def json_body():
    data = request.get_json(silent=True)
    return data if isinstance(data, dict) else {}


def clean_text(value, limit, required=False):
    if not isinstance(value, str):
        return None
    value = value.strip()
    if len(value) > limit or (required and not value) or "\x00" in value:
        return None
    return value


def login_required(view):
    @wraps(view)
    def wrapper(*args, **kwargs):
        user = db.session.get(User, session.get("user_id", 0))
        if user is None:
            return error("Authentication required.", 401)
        g.user = user
        return view(*args, **kwargs)
    return wrapper


def create_app(config=None):
    app = Flask(__name__)
    production = os.getenv("APP_ENV") == "production"
    secret = os.getenv("SECRET_KEY", "").strip()
    if production and (len(secret) < 32 or not os.getenv("DATABASE_URL")):
        raise RuntimeError("Production needs DATABASE_URL and a SECRET_KEY of 32+ characters.")
    app.config.update(
        SECRET_KEY=secret or secrets.token_hex(32),
        SQLALCHEMY_DATABASE_URI=database_url(os.getenv("DATABASE_URL")),
        SQLALCHEMY_ENGINE_OPTIONS={"pool_pre_ping": True},
        SESSION_COOKIE_HTTPONLY=True,
        SESSION_COOKIE_SAMESITE="Strict",
        SESSION_COOKIE_SECURE=production,
        MAX_CONTENT_LENGTH=16 * 1024,
    )
    app.config.update(config or {})
    if production:
        app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1)
    db.init_app(app)
    migrate.init_app(app, db)
    limiter.init_app(app)
    register_routes(app)
    return app


def register_routes(app):
    @app.before_request
    def csrf_protect():
        if request.method in ("POST", "PATCH", "DELETE"):
            sent = request.headers.get("X-CSRF-Token", "").encode()
            expected = session.get("csrf", "").encode()
            if not expected or not secrets.compare_digest(sent, expected):
                return error("Invalid CSRF token.", 403)

    @app.after_request
    def security_headers(response):
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "no-referrer"
        response.headers["Content-Security-Policy"] = "default-src 'self'; frame-ancestors 'none'"
        if app.config["SESSION_COOKIE_SECURE"]:
            response.headers["Strict-Transport-Security"] = "max-age=31536000"
        return response

    @app.errorhandler(HTTPException)
    def http_error(exc):
        return error(exc.name, exc.code)

    @app.get("/")
    def index():
        return render_template("index.html")

    @app.get("/health")
    def health():
        db.session.execute(db.text("SELECT 1"))
        return jsonify({"status": "ok"})

    @app.get("/api/session")
    def get_session():
        session.setdefault("csrf", secrets.token_urlsafe(32))
        user = db.session.get(User, session.get("user_id", 0))
        return jsonify({"csrf_token": session["csrf"], "user": user.username if user else None})

    def start_session(user):
        session.clear()
        session["user_id"] = user.id
        session["csrf"] = secrets.token_urlsafe(32)
        return jsonify({"user": user.username, "csrf_token": session["csrf"]})

    @app.post("/api/register")
    @limiter.limit("5 per minute")
    def register():
        data = json_body()
        username = clean_text(data.get("username"), 40, required=True)
        password = data.get("password")
        if not username or not isinstance(password, str) or not 8 <= len(password) <= 128:
            return error("Username and an 8-128 character password are required.", 400)
        if User.query.filter_by(username=username).first():
            return error("Username is taken.", 409)
        user = User(username=username, password_hash=generate_password_hash(password))
        db.session.add(user)
        db.session.commit()
        return start_session(user), 201

    @app.post("/api/login")
    @limiter.limit("5 per minute")
    def login():
        data = json_body()
        user = User.query.filter_by(username=str(data.get("username", "")).strip()).first()
        if not user or not check_password_hash(user.password_hash, str(data.get("password", ""))):
            app.logger.warning("Failed login from %s", request.remote_addr)
            return error("Wrong username or password.", 401)
        return start_session(user)

    @app.post("/api/logout")
    def logout():
        session.clear()
        return "", 204

    def own_task(task_id):
        return Task.query.filter_by(id=task_id, user_id=g.user.id).first()

    @app.get("/api/tasks")
    @login_required
    def list_tasks():
        tasks = Task.query.filter_by(user_id=g.user.id).order_by(Task.id.desc()).all()
        return jsonify({"tasks": [t.to_dict() for t in tasks]})

    @app.post("/api/tasks")
    @login_required
    def create_task():
        data = json_body()
        title = clean_text(data.get("title"), 160, required=True)
        description = clean_text(data.get("description", ""), 1000)
        if title is None or description is None:
            return error("Invalid title or description.", 400)
        task = Task(user_id=g.user.id, title=title, description=description)
        db.session.add(task)
        db.session.commit()
        return jsonify({"task": task.to_dict()}), 201

    @app.patch("/api/tasks/<int:task_id>")
    @login_required
    def update_task(task_id):
        task = own_task(task_id)
        if task is None:
            return error("Task not found.", 404)
        data = json_body()
        title = clean_text(data.get("title", task.title), 160, required=True)
        description = clean_text(data.get("description", task.description), 1000)
        status = data.get("status", task.status)
        if title is None or description is None or status not in ("pending", "completed"):
            return error("Invalid task data.", 400)
        task.title, task.description, task.status = title, description, status
        db.session.commit()
        return jsonify({"task": task.to_dict()})

    @app.delete("/api/tasks/<int:task_id>")
    @login_required
    def delete_task(task_id):
        task = own_task(task_id)
        if task is None:
            return error("Task not found.", 404)
        db.session.delete(task)
        db.session.commit()
        return "", 204
