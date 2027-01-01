# Refactoring Log (AI-generated code)

Problems found in earlier AI-generated versions (see git history) and how they were corrected.

| # | Problem | Risk | Fix |
|---|---|---|---|
| 1 | Two parallel apps (root and `taskledger/`); CI tested only one | Untested code | Merged into one app |
| 2 | API had no authentication | Anyone could read or delete all tasks | Accounts and per-owner queries |
| 3 | JSON API changes had no CSRF check | Forged requests | CSRF header on all changes |
| 4 | Root app ran with `debug=True` and a `dev-secret` fallback | Code execution, forged sessions | Removed; production requires a strong key |
| 5 | Root app called `.strip()` on any JSON value | Server error on bad input | Type and length validation |
| 6 | SQLite file only | Data lost on redeploy to ephemeral hosting | `DATABASE_URL` with PostgreSQL, SQLite locally |
| 7 | `postgres://` URLs do not name the driver | Database connection failure | URL normalised to `postgresql+psycopg://` |
| 8 | CI had no secret scan, coverage gate or deploy | Leaks and broken code could ship | Added all three |
