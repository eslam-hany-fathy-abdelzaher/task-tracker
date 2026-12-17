import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import express, { type NextFunction, type Request, type Response } from 'express';
import type { Task, TaskStatus } from './src/types.ts';

const PORT = Number(process.env.PORT) || 3000;
const WORKSPACE_ROOT = path.resolve(process.cwd());

function resolveDatabasePath(rawPath: string | undefined): string {
  const candidate = (rawPath || './tasks.db').trim() || './tasks.db';
  const resolved = path.resolve(WORKSPACE_ROOT, candidate);
  if (
    resolved !== WORKSPACE_ROOT &&
    !resolved.startsWith(WORKSPACE_ROOT + path.sep)
  ) {
    throw new Error('DATABASE_PATH must reside within the project directory.');
  }
  return resolved;
}

const DATABASE_PATH = resolveDatabasePath(process.env.DATABASE_PATH);
const SECRET_KEY =
  (process.env.SECRET_KEY || '').trim() ||
  crypto.randomBytes(32).toString('hex');

fs.mkdirSync(path.dirname(DATABASE_PATH), { recursive: true });

const db = new DatabaseSync(DATABASE_PATH);
db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed')),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
  );
  CREATE TABLE IF NOT EXISTS app_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
`);

const initializedRow = db
  .prepare('SELECT value FROM app_meta WHERE key = ?')
  .get('initialized') as { value: string } | undefined;

if (!initializedRow) {
  const countRow = db
    .prepare('SELECT COUNT(*) as total FROM tasks')
    .get() as { total: number };

  if (countRow.total === 0) {
    const seedStmt = db.prepare(
      'INSERT INTO tasks (title, description, status) VALUES (?, ?, ?)'
    );
    seedStmt.run(
      'Review quarterly roadmap milestones',
      'Confirm engineering deliverables and update target dates with product leads.',
      'pending'
    );
    seedStmt.run(
      'Configure environment and database backup policy',
      'Verify .env exclusions in .gitignore and confirm local SQLite snapshots remain untracked.',
      'completed'
    );
    seedStmt.run(
      'Prepare sprint kickoff notes',
      'Summarize open blockers, assigned owners, and acceptance criteria before Monday standup.',
      'pending'
    );
  }

  db.prepare('INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?)').run(
    'initialized',
    '1'
  );
}

const listTasksStmt = db.prepare(
  'SELECT id, title, description, status, created_at FROM tasks ORDER BY id DESC'
);
const getTaskByIdStmt = db.prepare(
  'SELECT id, title, description, status, created_at FROM tasks WHERE id = ?'
);
const insertTaskStmt = db.prepare(
  'INSERT INTO tasks (title, description, status) VALUES (?, ?, ?)'
);
const updateStatusStmt = db.prepare(
  'UPDATE tasks SET status = ? WHERE id = ?'
);
const deleteTaskStmt = db.prepare('DELETE FROM tasks WHERE id = ?');

function parseTaskId(rawId: string): number | null {
  if (!/^\d+$/.test(rawId)) {
    return null;
  }
  const parsed = Number(rawId);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    return null;
  }
  return parsed;
}

function signSessionToken(sessionId: string): string {
  const sig = crypto
    .createHmac('sha256', SECRET_KEY)
    .update(sessionId)
    .digest('hex');
  return `${sessionId}.${sig}`;
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!cookieHeader) {
    return cookies;
  }
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      const key = part.slice(0, idx).trim();
      const val = part.slice(idx + 1).trim();
      cookies[key] = decodeURIComponent(val);
    }
  }
  return cookies;
}

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '64kb' }));

// Issue a signed HttpOnly workspace session cookie using SECRET_KEY without exposing SECRET_KEY.
app.use((req: Request, res: Response, next: NextFunction) => {
  const cookies = parseCookies(req.headers.cookie);
  const existing = cookies['tl_session'];
  let valid = false;
  if (existing && existing.includes('.')) {
    const [sid, sig] = existing.split('.');
    if (sid && sig) {
      const expected = crypto
        .createHmac('sha256', SECRET_KEY)
        .update(sid)
        .digest('hex');
      const sigBuf = Buffer.from(sig, 'utf8');
      const expBuf = Buffer.from(expected, 'utf8');
      if (sigBuf.length === expBuf.length && crypto.timingSafeEqual(sigBuf, expBuf)) {
        valid = true;
      }
    }
  }

  if (!valid) {
    const token = signSessionToken(crypto.randomUUID());
    const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
    res.cookie('tl_session', token, {
      httpOnly: true,
      secure: isHttps,
      sameSite: isHttps ? 'none' : 'lax',
      path: '/',
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });
  }
  next();
});

app.get('/api/health', (_req: Request, res: Response) => {
  res.json({ ok: true });
});

app.get('/api/tasks', (_req: Request, res: Response) => {
  const tasks = listTasksStmt.all() as unknown as Task[];
  res.json({ tasks });
});

app.post('/api/tasks', (req: Request, res: Response) => {
  const body = req.body as { title?: unknown; description?: unknown };
  if (typeof body?.title !== 'string') {
    res.status(400).json({ error: 'Task title is required.' });
    return;
  }

  const title = body.title.trim();
  if (title.length === 0) {
    res.status(400).json({ error: 'Task title cannot be empty.' });
    return;
  }
  if (title.length > 160) {
    res.status(400).json({ error: 'Task title must be 160 characters or fewer.' });
    return;
  }

  let description = '';
  if (body.description !== undefined && body.description !== null) {
    if (typeof body.description !== 'string') {
      res.status(400).json({ error: 'Task description must be text.' });
      return;
    }
    description = body.description.trim();
    if (description.length > 1000) {
      res
        .status(400)
        .json({ error: 'Task description must be 1000 characters or fewer.' });
      return;
    }
  }

  const result = insertTaskStmt.run(title, description, 'pending');
  const created = getTaskByIdStmt.get(
    Number(result.lastInsertRowid)
  ) as unknown as Task;
  res.status(201).json({ task: created });
});

app.patch('/api/tasks/:id/toggle', (req: Request, res: Response) => {
  const id = parseTaskId(String(req.params.id ?? ''));
  if (id === null) {
    res.status(400).json({ error: 'Invalid task ID.' });
    return;
  }

  const existing = getTaskByIdStmt.get(id) as unknown as Task | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Task not found.' });
    return;
  }

  const nextStatus: TaskStatus =
    existing.status === 'completed' ? 'pending' : 'completed';
  updateStatusStmt.run(nextStatus, id);
  const updated = getTaskByIdStmt.get(id) as unknown as Task;
  res.json({ task: updated });
});

app.delete('/api/tasks/:id', (req: Request, res: Response) => {
  const id = parseTaskId(String(req.params.id ?? ''));
  if (id === null) {
    res.status(400).json({ error: 'Invalid task ID.' });
    return;
  }

  const result = deleteTaskStmt.run(id);
  if (result.changes === 0) {
    res.status(404).json({ error: 'Task not found.' });
    return;
  }

  res.json({ deletedId: id });
});

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(WORKSPACE_ROOT, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`TaskLedger server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
