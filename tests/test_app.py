import os

import pytest

from app import create_app, database_url, db, limiter


@pytest.fixture
def app(tmp_path):
    url = os.getenv("TEST_DATABASE_URL") or f"sqlite:///{tmp_path}/test.db"
    app = create_app({"TESTING": True, "SQLALCHEMY_DATABASE_URI": database_url(url),
                      "RATELIMIT_ENABLED": False})
    limiter.enabled = False
    with app.app_context():
        db.create_all()
    yield app
    with app.app_context():
        db.session.remove()
        db.drop_all()


def login(app, name="alice", action="register", password="password123"):
    client = app.test_client()
    token = client.get("/api/session").get_json()["csrf_token"]
    res = client.post(f"/api/{action}", json={"username": name, "password": password},
                      headers={"X-CSRF-Token": token})
    if res.status_code < 300:
        client.environ_base["HTTP_X_CSRF_TOKEN"] = res.get_json()["csrf_token"]
    else:
        client.environ_base["HTTP_X_CSRF_TOKEN"] = token
    return client, res


def test_database_url():
    assert database_url(None) == "sqlite:///tasks.db"
    assert database_url("postgres://u@h/d") == "postgresql+psycopg://u@h/d"
    assert database_url("postgresql://u@h/d") == "postgresql+psycopg://u@h/d"


def test_production_requires_secrets(monkeypatch):
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("SECRET_KEY", "short")
    with pytest.raises(RuntimeError):
        create_app()


def test_pages_and_headers(app):
    client = app.test_client()
    assert client.get("/").status_code == 200
    res = client.get("/health")
    assert res.get_json() == {"status": "ok"}
    assert "default-src 'self'" in res.headers["Content-Security-Policy"]


def test_auth_required_and_csrf(app):
    assert app.test_client().get("/api/tasks").status_code == 401
    assert app.test_client().post("/api/tasks", json={}).status_code == 403


def test_register_login_logout(app):
    assert login(app)[1].status_code == 201
    assert login(app)[1].status_code == 409
    assert login(app, password="short")[1].status_code == 400
    assert login(app, action="login", password="wrong-password")[1].status_code == 401
    client, res = login(app, action="login")
    assert res.status_code == 200
    assert client.get("/api/session").get_json()["user"] == "alice"
    assert client.post("/api/logout").status_code == 204
    assert client.get("/api/tasks").status_code == 401


def test_crud_persists(app):
    client, _ = login(app)
    created = client.post("/api/tasks", json={"title": "Write tests"})
    assert created.status_code == 201
    url = f"/api/tasks/{created.get_json()['task']['id']}"
    assert client.patch(url, json={"status": "completed"}).status_code == 200
    assert client.get("/api/tasks").get_json()["tasks"][0]["status"] == "completed"
    assert client.delete(url).status_code == 204
    assert client.get("/api/tasks").get_json()["tasks"] == []
    assert client.delete(url).status_code == 404


def test_validation(app):
    client, _ = login(app)
    assert client.post("/api/tasks", json={"title": " "}).status_code == 400
    assert client.post("/api/tasks", json={"title": 5}).status_code == 400
    assert client.post("/api/tasks", json=[1]).status_code == 400
    task = client.post("/api/tasks", json={"title": "x"}).get_json()["task"]
    assert client.patch(f"/api/tasks/{task['id']}", json={"status": "bad"}).status_code == 400


def test_users_cannot_touch_each_others_tasks(app):
    alice, _ = login(app)
    bob, _ = login(app, "bob")
    task = alice.post("/api/tasks", json={"title": "private"}).get_json()["task"]
    url = f"/api/tasks/{task['id']}"
    assert bob.get("/api/tasks").get_json()["tasks"] == []
    assert bob.patch(url, json={"title": "hacked"}).status_code == 404
    assert bob.delete(url).status_code == 404


def test_sql_injection_is_stored_as_text(app):
    client, _ = login(app)
    payload = "'; DROP TABLE user_tasks; --"
    client.post("/api/tasks", json={"title": payload})
    assert client.get("/api/tasks").get_json()["tasks"][0]["title"] == payload
