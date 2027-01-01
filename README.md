# TaskLedger

Full-stack task tracker: accounts, private per-user tasks, PostgreSQL storage, CI/CD to Render.

**Live URL:** _add after the first deploy_

## Architecture (3-tier)
```mermaid
flowchart LR
  B[Frontend: HTML + JavaScript] -- REST/JSON over HTTPS --> A[Backend: Flask API]
  A -- SQLAlchemy ORM --> D[(Database: PostgreSQL / SQLite locally)]
```
A layered monolith was chosen over microservices: one small team, one domain, one deployable unit.

## SDLC (Agile, short iterations)
```mermaid
flowchart LR
  R[Requirements] --> D[Design] --> I[Implementation on feature branches]
  I --> T[CI: lint, security scan, tests] --> P[Deploy to Render] --> M[Maintenance] --> R
```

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
flask --app wsgi run
pytest --cov=app --cov-fail-under=80
```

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

Known limits: rate limits are held in memory (single instance), and there are no schema migrations.

## Deploy
1. Create a free PostgreSQL database (for example on Neon) and copy its connection string.
2. On Render: New > Blueprint > this repository. Enter `DATABASE_URL`.
3. Copy the service's Deploy Hook into the GitHub Actions secret `RENDER_DEPLOY_HOOK_URL`.

See [the refactoring log](docs/REFACTORING_LOG.md).
