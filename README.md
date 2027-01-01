# TaskLedger

Full-stack task tracker: accounts, private per-user tasks, PostgreSQL storage, and GitHub-based deployment to Koyeb.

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

Use the direct, non-pooled Neon connection string for the Koyeb service because the Procfile applies migrations before starting Gunicorn. Keep production migrations reviewed and tested on a separate Neon branch first.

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

## Deploy to Koyeb (free Web Service)

1. In Koyeb, choose **Create Web Service** and select **GitHub**.
2. Install/authorize the Koyeb GitHub App for this repository.
3. Select repository `eslam-hany-fathy-abdelzaher/task-tracker` and branch `feature/capstone-hardening`.
4. Choose **Buildpack** as the builder. The root-level `Procfile` provides the web start command.
5. Select the **Free** instance in **Frankfurt (FRA)**.
6. Configure the exposed port as `8000`, protocol `HTTP`, and set environment variable `PORT=8000`.
7. Set these environment variables:
   - `APP_ENV=production`
   - `SECRET_KEY`: a randomly generated secret with at least 32 characters.
   - `DATABASE_URL`: the direct (non-pooled) PostgreSQL connection string for the Neon development branch.
8. Set the health check path to `/health`, then deploy.

The Procfile runs `flask --app wsgi db upgrade` before starting Gunicorn. Do not put secrets in GitHub or commit a real `.env` file.

The Koyeb Free Instance has 512MB RAM, 0.1 vCPU, 2GB SSD, and scales to zero after one hour without traffic. The first request after inactivity may take longer while the service starts. It is intended for preview and hobby use, not production-critical workloads.

## Validation after deployment

- Open `https://<your-service>.koyeb.app/health` and expect `{"status":"ok"}`.
- Register a test account and create, update, list, and delete a task.
- Confirm the test rows appear in the Neon development branch.
- Do not point the service at the production Neon branch until the full test passes.
