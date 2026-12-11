// Pushes the current JSON state into MySQL, then verifies it round-trips.
//   node tools/migrate-to-mysql.mjs
//
// Safe to re-run: reference data and tasks are replaced wholesale, while
// user events and task_state are upserted so nothing the user typed is lost.
import { loadTasks as loadJsonTasks, loadSchedule } from '../src/canvas.js';
import { loadUser } from '../src/store.js';
import * as db from '../src/db.js';
import { estimateHours } from '../src/effort.js';

if (!db.mysqlConfigured()) {
  console.error(
    'MySQL is not configured. Add these to .env, then run db/schema.sql as root first:\n' +
      '  MYSQL_HOST=127.0.0.1\n  MYSQL_PORT=3306\n  MYSQL_USER=semester_app\n' +
      '  MYSQL_PASSWORD=...\n  MYSQL_DATABASE=semester_planner',
  );
  process.exit(1);
}

console.log(`Connected to MySQL ${await db.ping()}`);

const schedule = loadSchedule();
const ref = await db.replaceReference({
  classes: schedule.classes,
  breaks: schedule.breaks ?? [],
  athletics: schedule.athletics ?? [],
  commitments: schedule.commitments ?? [],
});
console.log(`Reference: ${ref.courses} courses, ${ref.breaks} breaks, ${ref.commitments} commitments`);

const { tasks } = loadJsonTasks();
const withHours = tasks.map((t) => ({ ...t, hours: estimateHours(t) }));
const n = await db.replaceTasks(withHours);
console.log(`Tasks: ${n} rows`);

// User data last, and never destructively.
const user = loadUser();
let events = 0;
const existing = new Set((await db.listEvents()).map((e) => e.id));
for (const e of user.events ?? []) {
  if (existing.has(e.id)) await db.updateEvent(e.id, e);
  else await db.insertEvent(e);
  events += 1;
}
let states = 0;
for (const [id, st] of Object.entries(user.taskState ?? {})) {
  await db.setTaskState(id, st);
  states += 1;
}
console.log(`User data: ${events} event(s), ${states} task override(s) — upserted, nothing deleted`);

// Verify the round trip rather than trusting the writes.
const back = await db.loadTasks();
const dated = back.filter((t) => t.dueDate).length;
console.log(`Read back: ${back.length} tasks, ${dated} dated`);
await db.closePool();
