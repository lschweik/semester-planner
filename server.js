#!/usr/bin/env node
// Local-only calendar server. Binds 127.0.0.1 — nothing is exposed to the network.
//   node server.js  ->  http://localhost:4785
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildState, upcomingReminders } from './src/state.js';
import { loadUser, saveUser, newId } from './src/store.js';
import { recentChanges } from './src/changes.js';
import { addDays, today } from './src/time.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT ?? 4785);

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml' };

const send = (res, code, body, type = 'application/json') => {
  const data = type.startsWith('application/json') ? JSON.stringify(body) : body;
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(data);
};

const readBody = (req) =>
  new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (c) => {
      raw += c;
      if (raw.length > 1e6) reject(new Error('body too large'));
    });
    req.on('end', () => {
      try { resolve(raw ? JSON.parse(raw) : {}); } catch (e) { reject(e); }
    });
  });

const VALID_TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const VALID_DATE = /^\d{4}-\d{2}-\d{2}$/;

function validateEvent(e) {
  if (!e.title || typeof e.title !== 'string') return 'title is required';
  if (!VALID_DATE.test(e.date ?? '')) return 'date must be YYYY-MM-DD';
  if (!VALID_TIME.test(e.start ?? '')) return 'start must be HH:MM';
  if (!VALID_TIME.test(e.end ?? '')) return 'end must be HH:MM';
  if (e.end <= e.start) return 'end must be after start';
  return null;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const p = url.pathname;

  try {
    // ---- API ----
    if (p === '/api/state') {
      const start = url.searchParams.get('start') ?? today();
      const end = url.searchParams.get('end') ?? addDays(start, 120);
      const s = buildState({ start, end });
      return send(res, 200, {
        from: s.from, to: s.to, syncedAt: s.syncedAt,
        days: s.days,
        events: s.user.events ?? [],
        prefs: s.user.prefs ?? {},
        unscheduled: s.plan.unscheduled.map((t) => ({
          id: t.id, course: t.course, title: t.title, due: t.dueDate, short: t.shortfallMinutes / 60,
        })),
        demand: s.plan.totalDemand / 60,
        capacity: s.plan.totalCapacity / 60,
        changes: recentChanges(25),
      });
    }

    if (p === '/api/events' && req.method === 'POST') {
      const body = await readBody(req);
      const err = validateEvent(body);
      if (err) return send(res, 400, { error: err });
      const user = loadUser();
      const evt = {
        id: newId(), title: body.title.slice(0, 200), date: body.date,
        start: body.start, end: body.end, kind: body.kind ?? 'personal',
        note: (body.note ?? '').slice(0, 1000), createdAt: new Date().toISOString(),
      };
      user.events.push(evt);
      saveUser(user);
      return send(res, 200, { ok: true, event: evt });
    }

    if (p.startsWith('/api/events/') && (req.method === 'PUT' || req.method === 'DELETE')) {
      const id = decodeURIComponent(p.slice('/api/events/'.length));
      const user = loadUser();
      const i = user.events.findIndex((e) => e.id === id);
      if (i === -1) return send(res, 404, { error: 'event not found' });
      if (req.method === 'DELETE') {
        user.events.splice(i, 1);
        saveUser(user);
        return send(res, 200, { ok: true });
      }
      const body = await readBody(req);
      const merged = { ...user.events[i], ...body, id };
      const err = validateEvent(merged);
      if (err) return send(res, 400, { error: err });
      user.events[i] = merged;
      saveUser(user);
      return send(res, 200, { ok: true, event: merged });
    }

    if (p.startsWith('/api/tasks/') && req.method === 'POST') {
      const id = decodeURIComponent(p.slice('/api/tasks/'.length));
      const body = await readBody(req);
      const user = loadUser();
      const st = (user.taskState[id] ??= {});
      if ('done' in body) st.done = Boolean(body.done);
      if ('loggedHours' in body) st.loggedHours = Number(body.loggedHours) || 0;
      if ('hoursOverride' in body) st.hoursOverride = body.hoursOverride === null ? undefined : Number(body.hoursOverride);
      if ('dueOverride' in body) {
        if (body.dueOverride && !VALID_DATE.test(body.dueOverride)) return send(res, 400, { error: 'dueOverride must be YYYY-MM-DD' });
        st.dueOverride = body.dueOverride || undefined;
      }
      if ('note' in body) st.note = String(body.note).slice(0, 1000);
      saveUser(user);
      return send(res, 200, { ok: true, state: st });
    }

    if (p === '/api/prefs' && req.method === 'POST') {
      const body = await readBody(req);
      const user = loadUser();
      user.prefs = { ...user.prefs, ...body };
      saveUser(user);
      return send(res, 200, { ok: true, prefs: user.prefs });
    }

    if (p === '/api/reminders') {
      const s = buildState({ start: today(), end: addDays(today(), 2) });
      return send(res, 200, { reminders: upcomingReminders(s, Number(url.searchParams.get('within') ?? 60)) });
    }

    // ---- static ----
    const file = p === '/' ? 'index.html' : p.replace(/^\/+/, '');
    const full = path.join(ROOT, 'web', file);
    if (!full.startsWith(path.join(ROOT, 'web'))) return send(res, 403, { error: 'forbidden' });
    if (!fs.existsSync(full) || !fs.statSync(full).isFile()) return send(res, 404, { error: 'not found' });
    return send(res, 200, fs.readFileSync(full), MIME[path.extname(full)] ?? 'application/octet-stream');
  } catch (err) {
    console.error(err);
    return send(res, 500, { error: err.message });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Semester planner running at http://127.0.0.1:${PORT}`);
  console.log('Local only — not reachable from the network. Ctrl+C to stop.');
});
