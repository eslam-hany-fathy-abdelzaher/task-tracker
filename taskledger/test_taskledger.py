import gc
import importlib
from pathlib import Path
import pytest


@pytest.fixture
def taskledger_app(monkeypatch):
    import app as app_module

    test_db = app_module.BASE_DIR / "test_pytest_tasks.db"

    monkeypatch.setenv("DATABASE_PATH", "./test_pytest_tasks.db")
    monkeypatch.setenv("SECRET_KEY", "test-secret-key-for-pytest")

    app_module = importlib.reload(app_module)
    app_module.init_db()
    app_module.app.config["TESTING"] = True

    yield app_module

    gc.collect()
    for suffix in ("", "-wal", "-shm"):
        p = Path(f"{test_db}{suffix}")
        if p.exists():
            try:
                p.unlink()
            except PermissionError:
                pass


def test_unit_resolve_port_valid_and_fallback(taskledger_app):
    assert taskledger_app.resolve_port("8080") == 8080
    assert taskledger_app.resolve_port("invalid") == 5000
    assert taskledger_app.resolve_port("70000") == 5000


def test_unit_resolve_database_path_inside_project(taskledger_app):
    resolved = taskledger_app.resolve_database_path("./custom_test.db")
    assert resolved.parent == taskledger_app.BASE_DIR
    assert resolved.name == "custom_test.db"


def test_unit_resolve_database_path_blocks_traversal(taskledger_app):
    with pytest.raises(ValueError):
        taskledger_app.resolve_database_path("../outside.db")


def test_unit_serialize_task_shape(taskledger_app):
    with taskledger_app.app.app_context():
        conn = taskledger_app.get_db()
        conn.execute(
            "INSERT INTO tasks (title, description, status) VALUES (?, ?, ?)",
            ("Unit Task", "Details", "pending"),
        )
        conn.commit()
        row = conn.execute("SELECT * FROM tasks WHERE title = ?", ("Unit Task",)).fetchone()
        data = taskledger_app.serialize_task(row)

    assert set(data.keys()) == {"id", "title", "description", "status", "created_at"}
    assert data["title"] == "Unit Task"
    assert data["status"] == "pending"


def test_unit_api_rejects_empty_title(taskledger_app):
    client = taskledger_app.app.test_client()
    res = client.post("/api/tasks", json={"title": "   ", "description": "desc"})
    assert res.status_code == 400
    assert "error" in res.get_json()


def test_integration_api_crud_persistence(taskledger_app):
    client = taskledger_app.app.test_client()

    create_res = client.post(
        "/api/tasks",
        json={"title": "Write PyTest suite", "description": "Verify DB CRUD"},
    )
    assert create_res.status_code == 201
    created = create_res.get_json()["task"]
    task_id = created["id"]
    assert created["status"] == "pending"

    list_res = client.get("/api/tasks")
    assert list_res.status_code == 200
    tasks = list_res.get_json()["tasks"]
    assert any(t["id"] == task_id and t["title"] == "Write PyTest suite" for t in tasks)

    toggle_res = client.patch(f"/api/tasks/{task_id}/toggle")
    assert toggle_res.status_code == 200
    assert toggle_res.get_json()["task"]["status"] == "completed"

    delete_res = client.delete(f"/api/tasks/{task_id}")
    assert delete_res.status_code == 200
    assert delete_res.get_json()["deletedId"] == task_id

    after_delete = client.get("/api/tasks").get_json()["tasks"]
    assert all(t["id"] != task_id for t in after_delete)


def test_integration_form_flow_with_csrf_and_db(taskledger_app):
    client = taskledger_app.app.test_client()

    page_res = client.get("/")
    assert page_res.status_code == 200
    with client.session_transaction() as sess:
        csrf_token = sess["csrf_token"]

    post_res = client.post(
        "/tasks",
        data={
            "title": "Form Task",
            "description": "Created via HTML form",
            "csrf_token": csrf_token,
        },
        follow_redirects=True,
    )
    assert post_res.status_code == 200
    assert b"Form Task" in post_res.data

    with taskledger_app.app.app_context():
        row = taskledger_app.get_db().execute(
            "SELECT id, status FROM tasks WHERE title = ?", ("Form Task",)
        ).fetchone()
        assert row is not None
        task_id = row["id"]

    client.post(f"/tasks/{task_id}/toggle", data={"csrf_token": csrf_token})
    with taskledger_app.app.app_context():
        updated = taskledger_app.get_db().execute(
            "SELECT status FROM tasks WHERE id = ?", (task_id,)
        ).fetchone()
        assert updated["status"] == "completed"

    client.post(f"/tasks/{task_id}/delete", data={"csrf_token": csrf_token})
    with taskledger_app.app.app_context():
        deleted = taskledger_app.get_db().execute(
            "SELECT id FROM tasks WHERE id = ?", (task_id,)
        ).fetchone()
        assert deleted is None
