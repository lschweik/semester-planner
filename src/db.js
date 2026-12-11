// MySQL backend. Opt-in: if MYSQL_* is absent from .env the app keeps using the
// JSON store in src/store.js, so nothing breaks when the server isn't running.
//
// Every statement here is parameterized. Not one string-concatenated value goes
// into a query — task titles come from Canvas and contain apostrophes, brackets,
// and em dashes, and that is exactly the input that turns concatenation into an
// injection. Every statement uses placeholders.
import mysql from 'mysql2/promise';
import { loadEnv } from './canvas.js';

let pool = null;

export function mysqlConfigured(cfg = safeEnv()) {
  return Boolean(cfg?.MYSQL_HOST && cfg?.MYSQL_USER && cfg?.MYSQL_DATABASE);
}

function safeEnv() {
  try { return loadEnv(); } catch { return null; }
}

export function getPool() {
  if (pool) return pool;
  const cfg = loadEnv();
  if (!mysqlConfigured(cfg)) throw new Error('MySQL is not configured in .env');
  pool = mysql.createPool({
    host: cfg.MYSQL_HOST,
    port: Number(cfg.MYSQL_PORT ?? 3306),
    user: cfg.MYSQL_USER,
    password: cfg.MYSQL_PASSWORD ?? '',
    database: cfg.MYSQL_DATABASE,
    waitForConnections: true,
    connectionLimit: 5,
    // Return DATE/TIME as plain strings. Letting the driver build JS Dates
    // reintroduces timezone semantics on columns that deliberately have none.
    dateStrings: true,
    namedPlaceholders: false,
  });
  return pool;
}

export async function ping() {
  const [rows] = await getPool().query('SELECT VERSION() AS v');
  return rows[0].v;
}

export async function closePool() {
  if (pool) { await pool.end(); pool = null; }
}

// ---------- tasks (derived; replaced wholesale on sync) ----------

const TASK_COLS =
  'external_id, course_code, title, points, due_date, kind, estimated_hours, ' +
  'not_before, no_prep, due_inferred, due_corrected, canvas_url';

export async function replaceTasks(tasks) {
  const conn = await getPool().getConnection();
  try {
    await conn.beginTransaction();
    await conn.query('DELETE FROM tasks');
    if (tasks.length) {
      const rows = tasks.map((t) => [
        t.id, t.course ?? null, t.title, t.points ?? 0, t.dueDate ?? null,
        t.source === 'syllabus' ? (t.projected ? 'projected' : 'reading') : 'graded',
        t.hours ?? t.fixedHours ?? null, t.notBefore ?? null,
        t.noPrep ? 1 : 0, t.dueInferred ? 1 : 0, t.dueCorrected ? 1 : 0,
        t.url ?? null,
      ]);
      // One multi-row insert; mysql2 escapes every value in the nested array.
      await conn.query(`INSERT INTO tasks (${TASK_COLS}) VALUES ?`, [rows]);
    }
    await conn.commit();
    return tasks.length;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

/** Tasks with user state already merged, matching the JSON store's shape. */
export async function loadTasks() {
  const [rows] = await getPool().query(
    `SELECT t.*, s.done, s.logged_hours, s.hours_override, s.due_override, s.note
       FROM tasks t
       LEFT JOIN task_state s ON s.task_external_id = t.external_id`,
  );
  return rows.map((r) => ({
    id: r.external_id,
    course: r.course_code,
    title: r.title,
    points: Number(r.points),
    dueDate: r.due_override ?? r.due_date,
    kind: r.kind,
    fixedHours: r.hours_override != null ? Number(r.hours_override) : (r.estimated_hours != null ? Number(r.estimated_hours) : undefined),
    notBefore: r.not_before,
    noPrep: Boolean(r.no_prep),
    dueInferred: Boolean(r.due_inferred),
    dueCorrected: Boolean(r.due_corrected),
    url: r.canvas_url,
    submitted: Boolean(r.done),
    loggedHours: r.logged_hours != null ? Number(r.logged_hours) : undefined,
    userNote: r.note ?? undefined,
    source: r.external_id.startsWith('syllabus:') ? 'syllabus' : 'canvas',
    projected: r.kind === 'projected',
  }));
}

// ---------- user state (never touched by sync) ----------

export async function setTaskState(externalId, patch) {
  const fields = [];
  const values = [];
  for (const [col, val] of [
    ['done', patch.done === undefined ? undefined : (patch.done ? 1 : 0)],
    ['logged_hours', patch.loggedHours],
    ['hours_override', patch.hoursOverride],
    ['due_override', patch.dueOverride || null],
    ['note', patch.note],
  ]) {
    if (val !== undefined) { fields.push(col); values.push(val); }
  }
  if (!fields.length) return;

  const cols = ['task_external_id', ...fields].join(', ');
  const marks = new Array(fields.length + 1).fill('?').join(', ');
  const updates = fields.map((f) => `${f} = VALUES(${f})`).join(', ');
  await getPool().query(
    `INSERT INTO task_state (${cols}) VALUES (${marks}) ON DUPLICATE KEY UPDATE ${updates}`,
    [externalId, ...values],
  );
}

export async function listEvents() {
  const [rows] = await getPool().query(
    'SELECT ext_id AS id, title, date, start_time AS start, end_time AS end, kind, note FROM user_events ORDER BY date, start_time',
  );
  return rows.map((r) => ({ ...r, start: String(r.start).slice(0, 5), end: String(r.end).slice(0, 5) }));
}

export async function insertEvent(e) {
  await getPool().query(
    'INSERT INTO user_events (ext_id, title, date, start_time, end_time, kind, note) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [e.id, e.title, e.date, e.start, e.end, e.kind ?? 'personal', e.note ?? null],
  );
  return e;
}

export async function updateEvent(id, e) {
  const [res] = await getPool().query(
    'UPDATE user_events SET title = ?, date = ?, start_time = ?, end_time = ?, kind = ?, note = ? WHERE ext_id = ?',
    [e.title, e.date, e.start, e.end, e.kind ?? 'personal', e.note ?? null, id],
  );
  return res.affectedRows > 0;
}

export async function deleteEvent(id) {
  const [res] = await getPool().query('DELETE FROM user_events WHERE ext_id = ?', [id]);
  return res.affectedRows > 0;
}

// ---------- reference data ----------

export async function replaceReference({ classes, breaks, athletics, commitments }) {
  const conn = await getPool().getConnection();
  try {
    await conn.beginTransaction();
    await conn.query('DELETE FROM commitments');
    await conn.query('DELETE FROM breaks');
    await conn.query('DELETE FROM courses');

    if (classes.length) {
      await conn.query(
        'INSERT INTO courses (code, title, canvas_id, meets_days, start_time, end_time, is_async) VALUES ?',
        [classes.map((c) => [c.code, c.title, c.canvasId ?? null, JSON.stringify(c.days ?? []), c.start ?? null, c.end ?? null, c.async ? 1 : 0])],
      );
    }
    if (breaks.length) {
      await conn.query('INSERT INTO breaks (start_date, end_date, label) VALUES ?',
        [breaks.map((b) => [b.start, b.end, b.label])]);
    }
    const all = [
      ...athletics.filter((a) => a.start).map((a) => [a.date, a.start, a.end, a.label, a.type, a.assumed ? 1 : 0]),
      ...(commitments ?? []).map((c) => [c.date, c.start, c.end, c.label, 'commitment', c.assumed ? 1 : 0]),
    ];
    if (all.length) {
      await conn.query('INSERT INTO commitments (date, start_time, end_time, label, kind, assumed) VALUES ?', [all]);
    }
    await conn.commit();
    return { courses: classes.length, breaks: breaks.length, commitments: all.length };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}
