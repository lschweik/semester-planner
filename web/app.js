'use strict';

const DAY_START = 6 * 60;   // grid spans 6:00
const DAY_END = 23 * 60 + 30;
const PX_PER_HOUR = 46;
const pxPerMin = PX_PER_HOUR / 60;

const $ = (s) => document.querySelector(s);
const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};

const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const parse = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return iso(d); };
const mondayOf = (s) => { const d = parse(s); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return iso(d); };
const toMin = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };
const fmtMin = (m) => {
  const h = Math.floor(m / 60), mm = m % 60;
  const ap = h >= 12 ? 'pm' : 'am', h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(mm).padStart(2, '0')}${ap}`;
};
const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const prettyDate = (s) => parse(s).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

let state = null;
let weekStart = mondayOf(iso(new Date()));
let editingEvent = null;
let editingTask = null;

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { t.hidden = true; }, 2600);
}

async function api(path, opts) {
  const res = await fetch(path, { headers: { 'Content-Type': 'application/json' }, ...opts });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `${res.status}`);
  return body;
}

async function load() {
  const start = weekStart;
  const end = addDays(start, 27); // fetch a month so navigation is instant
  state = await api(`/api/state?start=${start}&end=${end}`);
  render();
}

// ---------- rendering ----------

function render() {
  const days = [];
  for (let i = 0; i < 7; i++) {
    const date = addDays(weekStart, i);
    days.push(state.days.find((d) => d.date === date) ?? { date, day: '', busy: [], sessions: [], deadlines: [], capacity: 0, free: [] });
  }

  $('#range').textContent = `${prettyDate(weekStart)} – ${prettyDate(addDays(weekStart, 6))}, ${parse(weekStart).getFullYear()}`;
  $('#synced').textContent = state.syncedAt ? `Canvas synced ${state.syncedAt.slice(0, 10)}` : 'never synced';

  renderHeads(days);
  renderGrid(days);
  renderSide(days);

  const n = (state.changes ?? []).length;
  const badge = $('#changeCount');
  badge.hidden = n === 0;
  badge.textContent = n;
}

function renderHeads(days) {
  const wrap = $('#dayheads');
  wrap.replaceChildren(el('div'));
  const today = iso(new Date());
  for (const d of days) {
    const h = el('div', 'dh' + (d.date === today ? ' dh--today' : ''));
    h.append(el('div', 'dh__dow', d.day || ''), el('div', 'dh__d', String(parse(d.date).getDate())));
    const hrs = d.sessions.reduce((a, s) => a + s.hours, 0);
    h.append(el('div', 'dh__load', hrs ? `${hrs.toFixed(1)}h / ${d.capacity.toFixed(1)}h` : '—'));
    if (d.deadlines.length) {
      const due = el('div', 'dh__due', `${d.deadlines.length} due`);
      due.title = d.deadlines.map((x) => `${x.course} — ${x.title}`).join('\n');
      h.append(due);
    }
    wrap.append(h);
  }
}

function renderGrid(days) {
  const axis = $('#axis');
  axis.replaceChildren();
  for (let m = DAY_START; m < DAY_END; m += 60) {
    axis.append(el('div', 'hr', fmtMin(m)));
  }

  const cols = $('#cols');
  cols.replaceChildren();
  const today = iso(new Date());

  days.forEach((d, idx) => {
    const col = el('div', 'col' + (idx >= 5 ? ' col--weekend' : ''));
    col.dataset.date = d.date;
    for (let m = DAY_START; m < DAY_END; m += 60) col.append(el('div', 'hr'));

    for (const b of d.busy) {
      col.append(block(b.startMin, b.endMin, kindClass(b.kind), b.label, b, 'busy'));
    }
    for (const s of d.sessions) {
      col.append(block(s.startMin, s.endMin, `blk--${s.kind}`, `${s.course} ${s.title}`, s, 'session'));
    }

    if (d.date === today) {
      const now = new Date();
      const m = now.getHours() * 60 + now.getMinutes();
      if (m >= DAY_START && m <= DAY_END) {
        const line = el('div', 'nowline');
        line.style.top = `${(m - DAY_START) * pxPerMin}px`;
        col.append(line);
      }
    }

    col.addEventListener('click', (ev) => {
      if (ev.target.closest('.blk')) return;
      const rect = col.getBoundingClientRect();
      const min = DAY_START + Math.round((ev.clientY - rect.top) / pxPerMin / 15) * 15;
      openEvent(null, d.date, Math.max(DAY_START, Math.min(min, DAY_END - 60)));
    });
    cols.append(col);
  });
}

function kindClass(kind) {
  if (kind === 'class') return 'blk--class';
  if (['training', 'game', 'camp', 'meeting', 'athletics'].includes(kind)) return 'blk--ath';
  return 'blk--personal';
}

function block(startMin, endMin, cls, label, data, type) {
  const b = el('div', `blk ${cls}`);
  if (data.done) b.classList.add('blk--done');
  b.style.top = `${(startMin - DAY_START) * pxPerMin}px`;
  b.style.height = `${Math.max(14, (endMin - startMin) * pxPerMin - 2)}px`;
  b.append(el('div', 'blk__t', `${fmtMin(startMin)}–${fmtMin(endMin)}`), el('div', 'blk__n', label));
  b.title = `${label}\n${fmtMin(startMin)}–${fmtMin(endMin)}`;
  b.addEventListener('click', (e) => {
    e.stopPropagation();
    if (type === 'session') openTask(data);
    else if (data.userEvent) openEvent(data.id);
    else toast(`${label} — fixed commitment, edit it in config/schedule.json`);
  });
  return b;
}

function renderSide(days) {
  const total = days.reduce((a, d) => a + d.sessions.reduce((x, s) => x + s.hours, 0), 0);
  const cap = days.reduce((a, d) => a + d.capacity, 0);
  const graded = days.reduce((a, d) => a + d.sessions.filter((s) => s.kind === 'graded').reduce((x, s) => x + s.hours, 0), 0);
  const due = days.reduce((a, d) => a + d.deadlines.length, 0);

  const dl = $('#summary');
  dl.replaceChildren();
  const rows = [
    ['Scheduled', `${total.toFixed(1)}h`],
    ['Open capacity', `${cap.toFixed(1)}h`],
    ['Graded work', `${graded.toFixed(1)}h`],
    ['Readings', `${(total - graded).toFixed(1)}h`],
    ['Deadlines', String(due)],
  ];
  for (const [k, v] of rows) { dl.append(el('dt', null, k), el('dd', null, v)); }

  // Overdue is a different problem from "won't fit" — an overdue item cannot be
  // scheduled at all, so listing it as a capacity shortfall reads as a bug.
  const t0 = iso(new Date());
  const all = state.unscheduled ?? [];
  const overdue = all.filter((u) => u.due && u.due < t0);
  const wontFit = all.filter((u) => !u.due || u.due >= t0);

  const ul = $('#unscheduled');
  ul.replaceChildren();
  if (!all.length) ul.append(el('li', null, 'Everything fits.'));

  if (overdue.length) {
    const head = el('li', 'mini__head', `${overdue.length} past due — decide what to do`);
    ul.append(head);
    for (const u of overdue.slice(0, 8)) {
      const li = el('li', 'mini--overdue');
      li.append(el('b', null, `${u.course} `), document.createTextNode(u.title));
      li.append(el('div', null, `was due ${prettyDate(u.due)}`));
      ul.append(li);
    }
  }
  if (wontFit.length) {
    ul.append(el('li', 'mini__head', `${wontFit.length} over capacity`));
    for (const u of wontFit.slice(0, 8)) {
      const li = el('li');
      li.append(el('b', null, `${u.course} `), document.createTextNode(u.title));
      li.append(el('div', null, `${u.short.toFixed(1)}h short${u.due ? ` · due ${prettyDate(u.due)}` : ''}`));
      ul.append(li);
    }
  }
}

// ---------- event editing ----------

function openEvent(id, date, startMin) {
  const dlg = $('#evtDlg');
  const f = $('#evtForm');
  $('#evtErr').hidden = true;
  editingEvent = id ?? null;

  if (id) {
    const e = (state.events ?? []).find((x) => x.id === id);
    if (!e) return;
    $('#evtTitle').textContent = 'Edit event';
    f.title.value = e.title; f.date.value = e.date;
    f.start.value = e.start; f.end.value = e.end;
    f.kind.value = e.kind ?? 'personal'; f.note.value = e.note ?? '';
    $('#evtDelete').hidden = false;
  } else {
    $('#evtTitle').textContent = 'New event';
    f.title.value = ''; f.date.value = date;
    f.start.value = hhmm(startMin); f.end.value = hhmm(Math.min(startMin + 60, DAY_END));
    f.kind.value = 'personal'; f.note.value = '';
    $('#evtDelete').hidden = true;
  }
  dlg.showModal();
  f.title.focus();
}

async function saveEvent() {
  const f = $('#evtForm');
  const payload = {
    title: f.title.value.trim(), date: f.date.value,
    start: f.start.value, end: f.end.value,
    kind: f.kind.value, note: f.note.value,
  };
  if (!payload.title) return showEvtErr('Give the event a title.');
  if (payload.end <= payload.start) return showEvtErr('End time must be after the start time.');
  try {
    if (editingEvent) await api(`/api/events/${encodeURIComponent(editingEvent)}`, { method: 'PUT', body: JSON.stringify(payload) });
    else await api('/api/events', { method: 'POST', body: JSON.stringify(payload) });
    $('#evtDlg').close();
    await load();
    toast(editingEvent ? 'Event updated — schedule replanned' : 'Event added — schedule replanned');
  } catch (err) { showEvtErr(err.message); }
}

function showEvtErr(msg) { const p = $('#evtErr'); p.textContent = msg; p.hidden = false; }

async function deleteEvent() {
  if (!editingEvent) return;
  await api(`/api/events/${encodeURIComponent(editingEvent)}`, { method: 'DELETE' });
  $('#evtDlg').close();
  await load();
  toast('Event deleted — schedule replanned');
}

// ---------- task editing ----------

function openTask(s) {
  editingTask = s.taskId;
  $('#taskTitle').textContent = s.title;
  $('#taskMeta').textContent =
    `${s.course} · ${s.start}–${s.end} · ${s.hours.toFixed(2)}h` +
    (s.due ? ` · due ${prettyDate(s.due)}${s.inferred ? ' (inferred)' : ''}` : ' · no due date') +
    (s.kind !== 'graded' ? ` · ${s.kind === 'projected' ? 'projected coursework' : 'weekly reading'}` : '');
  $('#taskLogged').value = ''; $('#taskOverride').value = '';
  $('#taskDue').value = s.due ?? ''; $('#taskNote').value = ''; $('#taskDone').checked = false;
  const link = $('#taskLink');
  link.hidden = !s.url;
  if (s.url) link.href = s.url;
  $('#taskDlg').showModal();
}

async function saveTask() {
  const body = {};
  const logged = $('#taskLogged').value, over = $('#taskOverride').value;
  if (logged !== '') body.loggedHours = Number(logged);
  body.hoursOverride = over === '' ? null : Number(over);
  body.dueOverride = $('#taskDue').value || '';
  body.note = $('#taskNote').value;
  body.done = $('#taskDone').checked;
  try {
    await api(`/api/tasks/${encodeURIComponent(editingTask)}`, { method: 'POST', body: JSON.stringify(body) });
    $('#taskDlg').close();
    await load();
    toast('Saved — schedule replanned');
  } catch (err) { toast(err.message); }
}

// ---------- notifications ----------

async function enableNotifications() {
  if (!('Notification' in window)) return toast('This browser has no notification support.');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') return toast('Notifications blocked. Allow them in the browser site settings.');
  localStorage.setItem('notify', '1');
  $('#notify').textContent = 'Notifications on';
  toast('Notifications on. Keep this tab open.');
  pollReminders();
}

const fired = new Set();
async function pollReminders() {
  if (localStorage.getItem('notify') !== '1' || Notification.permission !== 'granted') return;
  try {
    const { reminders } = await api('/api/reminders?within=35');
    for (const r of reminders) {
      const key = `${r.kind}|${r.at}|${r.title}`;
      if (fired.has(key)) continue;
      fired.add(key);
      new Notification(r.title, { body: r.body, tag: key });
    }
  } catch { /* server may be restarting; try again next tick */ }
}

// ---------- wiring ----------

$('#prev').addEventListener('click', () => { weekStart = addDays(weekStart, -7); load(); });
$('#next').addEventListener('click', () => { weekStart = addDays(weekStart, 7); load(); });
$('#today').addEventListener('click', () => { weekStart = mondayOf(iso(new Date())); load(); });
$('#evtSave').addEventListener('click', saveEvent);
$('#evtCancel').addEventListener('click', () => $('#evtDlg').close());
$('#evtDelete').addEventListener('click', deleteEvent);
$('#taskSave').addEventListener('click', saveTask);
$('#taskCancel').addEventListener('click', () => $('#taskDlg').close());
$('#notify').addEventListener('click', enableNotifications);
$('#chgClose').addEventListener('click', () => $('#chgDlg').close());
$('#showChanges').addEventListener('click', () => {
  const ul = $('#chgList');
  ul.replaceChildren();
  const list = state.changes ?? [];
  if (!list.length) ul.append(el('li', null, 'Nothing has changed since the first sync.'));
  for (const c of list) {
    const li = el('li');
    li.append(el('span', 'when', c.at.slice(0, 16).replace('T', ' ')));
    li.append(document.createTextNode(describeChange(c)));
    ul.append(li);
  }
  $('#chgDlg').showModal();
});

function describeChange(c) {
  switch (c.type) {
    case 'added': return `New: ${c.course} — ${c.title}${c.dueDate ? ` (due ${c.dueDate})` : ' (no due date)'}`;
    case 'due-changed': return `Moved: ${c.course} — ${c.title}: ${c.from ?? 'unset'} → ${c.to ?? 'unset'}`;
    case 'points-changed': return `Points: ${c.course} — ${c.title}: ${c.from} → ${c.to}`;
    case 'renamed': return `Renamed: ${c.course} — ${c.from} → ${c.to}`;
    case 'removed': return `Removed: ${c.course} — ${c.title}`;
    default: return JSON.stringify(c);
  }
}

document.addEventListener('keydown', (e) => {
  if (e.target.matches('input,textarea,select')) return;
  if (e.key === 'ArrowLeft') $('#prev').click();
  if (e.key === 'ArrowRight') $('#next').click();
  if (e.key === 't') $('#today').click();
});

if (localStorage.getItem('notify') === '1' && 'Notification' in window && Notification.permission === 'granted') {
  $('#notify').textContent = 'Notifications on';
}
setInterval(pollReminders, 5 * 60 * 1000);
setInterval(() => { if (!document.hidden) load(); }, 10 * 60 * 1000);

load().catch((e) => toast(`Could not load: ${e.message}`));
