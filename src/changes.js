// Detects what instructors changed between syncs.
//
// Canvas gives no change feed, so we snapshot the graded assignments each sync
// and diff. New assignments, moved due dates, changed point values, and removed
// items all get logged with a timestamp so nothing shifts underneath the plan
// without a record.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SNAP = path.join(ROOT, 'data', 'snapshot.json');
const LOG = path.join(ROOT, 'data', 'changes.json');

const key = (t) => t.id;
const shape = (t) => ({ id: t.id, course: t.course, title: t.title, dueDate: t.dueDate, points: t.points });

export function diffAndRecord(canvasTasks) {
  const now = new Date().toISOString();
  const current = canvasTasks.filter((t) => t.source === 'canvas').map(shape);

  if (!fs.existsSync(SNAP)) {
    fs.mkdirSync(path.dirname(SNAP), { recursive: true });
    fs.writeFileSync(SNAP, JSON.stringify({ takenAt: now, tasks: current }, null, 1));
    return { first: true, changes: [] };
  }

  const prev = JSON.parse(fs.readFileSync(SNAP, 'utf8')).tasks ?? [];
  const prevBy = new Map(prev.map((t) => [key(t), t]));
  const curBy = new Map(current.map((t) => [key(t), t]));
  const changes = [];

  for (const t of current) {
    const before = prevBy.get(key(t));
    if (!before) {
      changes.push({ at: now, type: 'added', course: t.course, title: t.title, dueDate: t.dueDate, points: t.points });
      continue;
    }
    if (before.dueDate !== t.dueDate) {
      changes.push({ at: now, type: 'due-changed', course: t.course, title: t.title, from: before.dueDate, to: t.dueDate });
    }
    if (before.points !== t.points) {
      changes.push({ at: now, type: 'points-changed', course: t.course, title: t.title, from: before.points, to: t.points });
    }
    if (before.title !== t.title) {
      changes.push({ at: now, type: 'renamed', course: t.course, from: before.title, to: t.title });
    }
  }
  for (const t of prev) {
    if (!curBy.has(key(t))) {
      changes.push({ at: now, type: 'removed', course: t.course, title: t.title, dueDate: t.dueDate });
    }
  }

  fs.writeFileSync(SNAP, JSON.stringify({ takenAt: now, tasks: current }, null, 1));

  if (changes.length) {
    const log = fs.existsSync(LOG) ? JSON.parse(fs.readFileSync(LOG, 'utf8')) : { entries: [] };
    log.entries.unshift(...changes);
    log.entries = log.entries.slice(0, 500);
    fs.writeFileSync(LOG, JSON.stringify(log, null, 1));
  }
  return { first: false, changes };
}

export function recentChanges(limit = 50) {
  if (!fs.existsSync(LOG)) return [];
  return (JSON.parse(fs.readFileSync(LOG, 'utf8')).entries ?? []).slice(0, limit);
}

export function describe(c) {
  switch (c.type) {
    case 'added': return `NEW  ${c.course}  ${c.title}${c.dueDate ? ` (due ${c.dueDate})` : ' (no due date)'}`;
    case 'due-changed': return `MOVED  ${c.course}  ${c.title}: ${c.from ?? 'unset'} -> ${c.to ?? 'unset'}`;
    case 'points-changed': return `POINTS  ${c.course}  ${c.title}: ${c.from} -> ${c.to}`;
    case 'renamed': return `RENAMED  ${c.course}  ${c.from} -> ${c.to}`;
    case 'removed': return `REMOVED  ${c.course}  ${c.title}`;
    default: return JSON.stringify(c);
  }
}
