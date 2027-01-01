# TaskLedger

Full-stack task tracker: accounts, private per-user tasks, PostgreSQL storage, CI/CD to Render.

## Architecture (3-tier)
```mermaid
flowchart LR
  B[Frontend: HTML + JavaScript] -- REST/JSON over HTTPS --> A[Backend: Flask API]
  A -- SQLAlchemy ORM --> D[(Database: PostgreSQL / SQLite locally)]
```

A layered monolith was chosen over microservices: one small team, one domain, one deployable unit.

## API
| Method | Path | Login |
|---|---|---|
| GET | /health, /api/session | no |
| POST | /api/register, /api/login, /api/logout | no |
| GET, POST | /api/tasks | yes |
| PATCH, DELETE | /api/tasks/<id> | yes |

Every POST, PATCH and DELETE needs the `X-CSRF-Token` header returned by `/api/session`.

## Run locally
```bash
pip install -r requirements-dev.txt
cp .env.example .env
flask --app wsgi db upgrade
flask --app wsgi run
pytest --cov=app --cov-fail-under=80
```

## Database migrations
Schema changes are managed with Flask-Migrate (Alembic), not `db.create_all()` at application startup.

- Create a revision: `flask --app wsgi db migrate -m "describe change"`
- Review the generated file under `migrations/versions/`
- Apply migrations: `flask --app wsgi db upgrade`
- Inspect current revision: `flask --app wsgi db current`

Use the direct, non-pooled Neon connection for migrations. Keep the pooled connection for normal application traffic where available.

## Security (OWASP)
| Risk | Control |
|---|---|
| Broken access control | Login required; every task query filtered by owner |
| Injection | ORM parameterised queries |
| XSS | `textContent` only, strict Content-Security-Policy |
| CSRF | Per-session token, SameSite=Strict cookie |
| Authentication failures | Hashed passwords, rate-limited login |
| Secrets | Environment variables, gitleaks in CI |
| Misconfiguration | Production refuses to start without strong settings |
| Vulnerable dependencies | pip-audit in CI |

Known limits: rate limits are held in memory (single instance); use shared storage before scaling to multiple instances.

## Deploy
1. Create a PostgreSQL database and set `DATABASE_URL` on Render.
2. Set `APP_ENV=production` and a strong `SECRET_KEY`.
3. Deploy from the repository. The Render start command runs Alembic migrations before Gunicorn.
4. Keep production migrations reviewed and tested on a separate Neon branch first.
