import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { toLocal } from './time.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function loadEnv() {
  const envFile = path.join(ROOT, '.env');
  if (!fs.existsSync(envFile)) throw new Error('.env not found. Copy .env.example to .env and fill it in.');
  const raw = fs.readFileSync(envFile, 'utf8');
  const cfg = {};
  for (const line of raw.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)$/);
    if (m) cfg[m[1]] = m[2].trim();
  }
  if (!cfg.CANVAS_BASE_URL || !cfg.CANVAS_TOKEN) {
    throw new Error('CANVAS_BASE_URL and CANVAS_TOKEN must be set in .env');
  }
  cfg.CANVAS_BASE_URL = cfg.CANVAS_BASE_URL.replace(/\/+$/, '');
  return cfg;
}

/** Days until the token dies, so the CLI can nag before it strands us. */
export function tokenDaysLeft(cfg) {
  if (!cfg.CANVAS_TOKEN_EXPIRES) return null;
  const ms = new Date(cfg.CANVAS_TOKEN_EXPIRES).getTime() - Date.now();
  return Math.floor(ms / 86400000);
}

async function getAll(cfg, urlPath) {
  const headers = { Authorization: `Bearer ${cfg.CANVAS_TOKEN}` };
  let url = `${cfg.CANVAS_BASE_URL}${urlPath}`;
  const out = [];
  while (url) {
    const res = await fetch(url, { headers });
    if (!res.ok) throw new Error(`Canvas ${res.status} on ${url.replace(cfg.CANVAS_TOKEN, 'REDACTED')}`);
    out.push(...(await res.json()));
    url = null;
    const link = res.headers.get('link');
    if (link) {
      for (const part of link.split(',')) {
        const m = part.match(/<([^>]+)>;\s*rel="next"/);
        if (m) url = m[1];
      }
    }
  }
  return out;
}

/**
 * Pull assignments per course rather than trusting /planner/items.
 * The planner feed can silently omit whole assignment groups (a course with
 * six papers worth 300 points showed none of them), so per-course is the
 * source of truth here.
 */
export async function fetchTasks(cfg, courses) {
  const tasks = [];
  for (const c of courses) {
    if (c.async === undefined && !c.canvasId) continue;
    const items = await getAll(cfg, `/api/v1/courses/${c.canvasId}/assignments?per_page=100`);
    for (const a of items) {
      if (/roll call attendance/i.test(a.name)) continue;
      const due = a.due_at ? toLocal(a.due_at) : null;
      // Graded, but earned by showing up — no prep time to schedule.
      const noPrep = /class participation|attendance/i.test(a.name);
      tasks.push({
        id: `canvas:${c.canvasId}:${a.id}`,
        course: c.code,
        courseTitle: c.title,
        title: a.name,
        points: a.points_possible ?? 0,
        dueDate: due?.date ?? null,
        dueMinutes: due?.minutes ?? null,
        submitted: Boolean(a.has_submitted_submissions) || Boolean(a.submission?.submitted_at),
        noPrep,
        source: 'canvas',
        url: a.html_url ?? null,
      });
    }
  }
  return applyOverrides(labelDuplicates(tasks));
}

/**
 * Apply syllabus/module-derived corrections from config/overrides.json.
 * Keys are task ids (canvas:<courseId>:<assignmentId>).
 */
function applyOverrides(tasks) {
  const file = path.join(ROOT, 'config', 'overrides.json');
  if (!fs.existsSync(file)) return tasks;
  const ov = JSON.parse(fs.readFileSync(file, 'utf8'));

  return tasks.map((t) => {
    const next = { ...t };
    if (ov.titles?.[t.id]) next.title = ov.titles[t.id];
    if (ov.dueDates?.[t.id] && !t.dueDate) {
      next.dueDate = ov.dueDates[t.id];
      next.dueMinutes = 23 * 60 + 59;
      next.dueInferred = true;
    }
    // Unlike dueDates, corrections replace a date Canvas already has — for
    // assignments carrying a stale year from a copied course shell.
    if (ov.dueCorrections?.[t.id]) {
      next.dueDate = ov.dueCorrections[t.id];
      next.dueMinutes = 23 * 60 + 59;
      next.dueCorrected = true;
    }
    // noPrep keys are "COURSE|Title" against the original Canvas title.
    const key = `${t.course}|${t.title}`;
    if (ov.noPrep?.[key]) {
      next.noPrep = true;
      next.noPrepReason = ov.noPrep[key];
    }
    return next;
  });
}

/**
 * Some courses ship several assignments named literally "Assignment" or
 * "Assignment Copy N". They are genuinely separate work, so they need labels
 * that tell them apart in a plan. Suffix collisions with the Canvas id.
 */
function labelDuplicates(tasks) {
  const counts = new Map();
  for (const t of tasks) {
    const key = `${t.course}|${t.title}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return tasks.map((t) => {
    const key = `${t.course}|${t.title}`;
    if (counts.get(key) < 2) return t;
    const canvasId = t.id.split(':').pop();
    return { ...t, title: `${t.title} #${canvasId}`, ambiguousTitle: true };
  });
}

export function saveTasks(tasks) {
  const dir = path.join(ROOT, 'data');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'tasks.json');

  // Preserve anything hand-entered; Canvas ids always win on re-sync.
  let manual = [];
  if (fs.existsSync(file)) {
    const prev = JSON.parse(fs.readFileSync(file, 'utf8'));
    manual = (prev.tasks ?? []).filter((t) => t.source === 'manual');
  }
  fs.writeFileSync(file, JSON.stringify({ syncedAt: new Date().toISOString(), tasks: [...tasks, ...manual] }, null, 2));
  return file;
}

export function loadTasks() {
  const file = path.join(ROOT, 'data', 'tasks.json');
  if (!fs.existsSync(file)) return { syncedAt: null, tasks: [] };
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

export function loadSchedule() {
  return JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'schedule.json'), 'utf8'));
}
