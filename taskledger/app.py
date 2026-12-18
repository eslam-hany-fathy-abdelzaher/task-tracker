import os
import secrets
import sqlite3
from pathlib import Path

from dotenv import load_dotenv
from flask import (
    Flask,
    abort,
    g,
    jsonify,
    redirect,
    render_template,
    request,
    session,
    url_for,
)

load_dotenv()

BASE_DIR = Path(__file__).resolve().parent


def resolve_database_path(raw_path: str | None) -> Path:
    candidate = (raw_path or "./tasks.db").strip() or "./tasks.db"
    resolved = (BASE_DIR / candidate).resolve()
    if resolved != BASE_DIR and BASE_DIR not in resolved.parents:
        raise ValueError("DATABASE_PATH must reside within the project directory.")
    return resolved


def resolve_port(raw_port: str | None) -> int:
    try:
        port = int((raw_port or "5000").strip())
    except ValueError:
        return 5000
    if 1 <= port <= 65535:
        return port
    return 5000


DATABASE_PATH = resolve_database_path(os.environ.get("DATABASE_PATH"))

app = Flask(__name__)
app.config["SECRET_KEY"] = (
    os.environ.get("SECRET_KEY", "").strip() or secrets.token_hex(32)
)
app.config["DATABASE_PATH"] = str(DATABASE_PATH)
app.config["SESSION_COOKIE_HTTPONLY"] = True
app.config["SESSION_COOKIE_SAMESITE"] = "Lax"
if os.environ.get("SESSION_COOKIE_SECURE", "").strip().lower() in ("1", "true", "yes"):
    app.config["SESSION_COOKIE_SECURE"] = True


def get_db() -> sqlite3.Connection:
    if "db" not in g:
        DATABASE_PATH.parent.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(app.config["DATABASE_PATH"])
        conn.row_factory = sqlite3.Row
        g.db = conn
    return g.db


@app.teardown_appcontext
def close_db(_exception: BaseException | None) -> None:
    db = g.pop("db", None)
    if db is not None:
        db.close()


def init_db() -> None:
    DATABASE_PATH.parent.mkdir(parents=True, exist_ok=True)
    with sqlite3.connect(str(DATABASE_PATH)) as conn:
        conn.execute("PRAGMA journal_mode = WAL;")
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS tasks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                title TEXT NOT NULL,
                description TEXT NOT NULL DEFAULT '',
                status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed')),
                created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
            );
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS app_meta (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );
            """
        )
        conn.commit()


@app.after_request
def set_security_headers(response):
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    response.headers.setdefault(
        "Content-Security-Policy",
        "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; img-src 'self' data:;",
    )
    return response


def ensure_csrf_token() -> str:
    token = session.get("csrf_token")
    if not token:
        token = secrets.token_urlsafe(32)
        session["csrf_token"] = token
    return token


def verify_csrf_token() -> None:
    submitted = request.form.get("csrf_token", "")
    expected = session.get("csrf_token", "")
    if not expected or not secrets.compare_digest(submitted, expected):
        abort(403)


def serialize_task(row: sqlite3.Row) -> dict[str, object]:
    return {
        "id": row["id"],
        "title": row["title"],
        "description": row["description"],
        "status": row["status"],
        "created_at": row["created_at"],
    }


@app.route("/", methods=["GET"])
def index():
    status_filter = request.args.get("status", "all")
    if status_filter not in ("all", "pending", "completed"):
        status_filter = "all"

    db = get_db()
    if status_filter == "all":
        rows = db.execute(
            "SELECT id, title, description, status, created_at FROM tasks ORDER BY id DESC"
        ).fetchall()
    else:
        rows = db.execute(
            "SELECT id, title, description, status, created_at FROM tasks WHERE status = ? ORDER BY id DESC",
            (status_filter,),
        ).fetchall()

    counts_row = db.execute(
        """
        SELECT
            COUNT(*) AS total,
            SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending,
            SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed
        FROM tasks
        """
    ).fetchone()

    return render_template(
        "index.html",
        tasks=[serialize_task(r) for r in rows],
        status_filter=status_filter,
        counts={
            "total": counts_row["total"] or 0,
            "pending": counts_row["pending"] or 0,
            "completed": counts_row["completed"] or 0,
        },
        csrf_token=ensure_csrf_token(),
    )


@app.route("/tasks", methods=["POST"])
def create_task_form():
    verify_csrf_token()
    title = (request.form.get("title") or "").strip()
    description = (request.form.get("description") or "").strip()
    if title and len(title) <= 160 and len(description) <= 1000:
        db = get_db()
        db.execute(
            "INSERT INTO tasks (title, description, status) VALUES (?, ?, 'pending')",
            (title, description),
        )
        db.commit()
    return redirect(url_for("index"))


@app.route("/tasks/<int:task_id>/toggle", methods=["POST"])
def toggle_task_form(task_id: int):
    verify_csrf_token()
    db = get_db()
    row = db.execute("SELECT status FROM tasks WHERE id = ?", (task_id,)).fetchone()
    if row is not None:
        next_status = "completed" if row["status"] == "pending" else "pending"
        db.execute("UPDATE tasks SET status = ? WHERE id = ?", (next_status, task_id))
        db.commit()
    return redirect(url_for("index", status=request.args.get("status", "all")))


@app.route("/tasks/<int:task_id>/delete", methods=["POST"])
def delete_task_form(task_id: int):
    verify_csrf_token()
    db = get_db()
    db.execute("DELETE FROM tasks WHERE id = ?", (task_id,))
    db.commit()
    return redirect(url_for("index", status=request.args.get("status", "all")))


@app.route("/api/tasks", methods=["GET"])
def api_list_tasks():
    db = get_db()
    rows = db.execute(
        "SELECT id, title, description, status, created_at FROM tasks ORDER BY id DESC"
    ).fetchall()
    return jsonify({"tasks": [serialize_task(r) for r in rows]})


@app.route("/api/tasks", methods=["POST"])
def api_create_task():
    payload = request.get_json(silent=True) or {}
    raw_title = payload.get("title")
    raw_description = payload.get("description", "")

    if not isinstance(raw_title, str) or not raw_title.strip():
        return jsonify({"error": "Task title is required."}), 400

    title = raw_title.strip()
    if len(title) > 160:
        return jsonify({"error": "Task title must be 160 characters or fewer."}), 400

    if raw_description is None:
        raw_description = ""
    if not isinstance(raw_description, str):
        return jsonify({"error": "Task description must be text."}), 400

    description = raw_description.strip()
    if len(description) > 1000:
        return jsonify({"error": "Task description must be 1000 characters or fewer."}), 400

    db = get_db()
    cursor = db.execute(
        "INSERT INTO tasks (title, description, status) VALUES (?, ?, 'pending')",
        (title, description),
    )
    db.commit()
    row = db.execute(
        "SELECT id, title, description, status, created_at FROM tasks WHERE id = ?",
        (cursor.lastrowid,),
    ).fetchone()
    return jsonify({"task": serialize_task(row)}), 201


@app.route("/api/tasks/<int:task_id>/toggle", methods=["PATCH"])
def api_toggle_task(task_id: int):
    db = get_db()
    row = db.execute("SELECT status FROM tasks WHERE id = ?", (task_id,)).fetchone()
    if row is None:
        return jsonify({"error": "Task not found."}), 404

    next_status = "completed" if row["status"] == "pending" else "pending"
    db.execute("UPDATE tasks SET status = ? WHERE id = ?", (next_status, task_id))
    db.commit()
    updated = db.execute(
        "SELECT id, title, description, status, created_at FROM tasks WHERE id = ?",
        (task_id,),
    ).fetchone()
    return jsonify({"task": serialize_task(updated)})


@app.route("/api/tasks/<int:task_id>", methods=["DELETE"])
def api_delete_task(task_id: int):
    db = get_db()
    cursor = db.execute("DELETE FROM tasks WHERE id = ?", (task_id,))
    db.commit()
    if cursor.rowcount == 0:
        return jsonify({"error": "Task not found."}), 404
    return jsonify({"deletedId": task_id})


init_db()

if __name__ == "__main__":
    app.run(host="0.0.0.0", port=resolve_port(os.environ.get("PORT")))