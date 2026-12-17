import os
import sqlite3
from dotenv import load_dotenv
from flask import Flask, jsonify, render_template, request

load_dotenv()

app = Flask(__name__)
app.config["SECRET_KEY"] = os.getenv("SECRET_KEY", "dev-secret")
DB_PATH = os.getenv("DATABASE_PATH", "tasks.db")


def get_db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def init_db():
    with get_db() as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS tasks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                title TEXT NOT NULL,
                description TEXT DEFAULT '',
                status TEXT NOT NULL DEFAULT 'pending',
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
            """
        )
        conn.commit()


@app.route("/")
def index():
    return render_template("index.html")


@app.route("/api/tasks", methods=["GET"])
def list_tasks():
    with get_db() as conn:
        rows = conn.execute(
            "SELECT id, title, description, status, created_at FROM tasks ORDER BY id DESC"
        ).fetchall()
    return jsonify([dict(row) for row in rows])


@app.route("/api/tasks", methods=["POST"])
def create_task():
    data = request.get_json(silent=True) or {}
    title = (data.get("title") or "").strip()
    description = (data.get("description") or "").strip()

    if not title:
        return jsonify({"error": "Title is required"}), 400

    with get_db() as conn:
        cursor = conn.execute(
            "INSERT INTO tasks (title, description, status) VALUES (?, ?, 'pending')",
            (title, description),
        )
        conn.commit()
        task = conn.execute(
            "SELECT id, title, description, status, created_at FROM tasks WHERE id = ?",
            (cursor.lastrowid,),
        ).fetchone()

    return jsonify(dict(task)), 201


@app.route("/api/tasks/<int:task_id>", methods=["PATCH"])
def update_task(task_id):
    data = request.get_json(silent=True) or {}
    with get_db() as conn:
        existing = conn.execute("SELECT * FROM tasks WHERE id = ?", (task_id,)).fetchone()
        if not existing:
            return jsonify({"error": "Task not found"}), 404

        title = (data.get("title") if "title" in data else existing["title"]).strip()
        description = (
            data.get("description") if "description" in data else existing["description"]
        ).strip()
        status = data.get("status") if "status" in data else existing["status"]

        if not title:
            return jsonify({"error": "Title cannot be empty"}), 400
        if status not in ("pending", "completed"):
            return jsonify({"error": "Invalid status"}), 400

        conn.execute(
            "UPDATE tasks SET title = ?, description = ?, status = ? WHERE id = ?",
            (title, description, status, task_id),
        )
        conn.commit()
        updated = conn.execute(
            "SELECT id, title, description, status, created_at FROM tasks WHERE id = ?",
            (task_id,),
        ).fetchone()

    return jsonify(dict(updated))


@app.route("/api/tasks/<int:task_id>", methods=["DELETE"])
def delete_task(task_id):
    with get_db() as conn:
        deleted = conn.execute("DELETE FROM tasks WHERE id = ?", (task_id,))
        conn.commit()
        if deleted.rowcount == 0:
            return jsonify({"error": "Task not found"}), 404
    return jsonify({"deleted": True, "id": task_id})


init_db()

if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5000, debug=True)
