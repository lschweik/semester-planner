// Single place that assembles "what the schedule looks like right now":
// derived tasks + user edits + user events + the computed plan.
import { loadTasks, loadSchedule } from './canvas.js';
import { loadUser, applyUserState, userCommitments } from './store.js';
import { planRange } from './plan.js';
import { busyOn, capacityOn, freeOn } from './schedule.js';
import { minutesToHhmm, dayCodeOf, DAY_NAME, addDays, daysBetween, today } from './time.js';

export function buildState({ start, end } = {}) {
  const schedule = loadSchedule();
  const user = loadUser();
  schedule.userEvents = userCommitments(user);
  if (user.prefs?.maxHoursPerDay) schedule.studyPrefs.maxHoursPerDay = user.prefs.maxHoursPerDay;

  const { tasks: raw, syncedAt } = loadTasks();
  const tasks = applyUserState(raw, user);

  const from = start ?? today();
  const to = end ?? schedule.semester.end;

  // Never schedule into the past. The view may look back at earlier weeks, but
  // planning always begins today — otherwise the grid fills Monday with work
  // it is Thursday too late to do.
  const planFrom = daysBetween(from, today()) > 0 ? today() : from;
  const plan = planRange(schedule, tasks, planFrom, to);

  const viewDates = [];
  for (let d = from; daysBetween(d, to) >= 0; d = addDays(d, 1)) viewDates.push(d);

  const days = viewDates.map((date) => ({
    date,
    day: DAY_NAME[dayCodeOf(date)],
    capacity: capacityOn(schedule, date) / 60,
    busy: busyOn(schedule, date).map((b) => ({
      start: minutesToHhmm(b.start), end: minutesToHhmm(b.end),
      startMin: b.start, endMin: b.end,
      label: b.label, kind: b.kind, userEvent: Boolean(b.userEvent), id: b.id ?? null,
    })),
    free: freeOn(schedule, date).map((f) => ({ start: minutesToHhmm(f.start), end: minutesToHhmm(f.end), hours: f.minutes / 60 })),
    sessions: plan.sessions
      .filter((s) => s.date === date)
      .map((s) => {
        const t = tasks.find((x) => x.id === s.taskId) ?? {};
        return {
          start: minutesToHhmm(s.start), end: minutesToHhmm(s.end),
          startMin: s.start, endMin: s.end,
          hours: s.minutes / 60, taskId: s.taskId, course: s.course, title: s.title,
          due: s.dueDate, undated: s.undated,
          kind: t.source === 'syllabus' ? (t.projected ? 'projected' : 'reading') : 'graded',
          inferred: Boolean(t.dueInferred), url: t.url ?? null,
        };
      }),
    deadlines: tasks
      .filter((t) => !t.submitted && t.dueDate === date && t.source === 'canvas' && !t.noPrep)
      .map((t) => ({ id: t.id, course: t.course, title: t.title, points: t.points, url: t.url ?? null })),
  }));

  return { from, to, syncedAt, schedule, user, tasks, plan, days };
}

/** Items needing a reminder inside the next `withinMinutes`. */
export function upcomingReminders(state, withinMinutes = 60) {
  const now = new Date();
  const t0 = today();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const out = [];

  const day = state.days.find((d) => d.date === t0);
  if (day) {
    for (const s of day.sessions) {
      const lead = s.startMin - nowMin;
      if (lead >= 0 && lead <= withinMinutes) {
        out.push({ kind: 'session', at: s.start, title: `${s.course} — ${s.title}`, body: `${s.start}–${s.end} (${s.hours.toFixed(1)}h)` });
      }
    }
    for (const b of day.busy) {
      const lead = b.startMin - nowMin;
      if (lead >= 0 && lead <= withinMinutes) {
        out.push({ kind: 'commitment', at: b.start, title: b.label, body: `${b.start}–${b.end}` });
      }
    }
  }

  for (const d of state.days) {
    const away = daysBetween(t0, d.date);
    if (away < 0 || away > 1) continue;
    for (const dl of d.deadlines) {
      out.push({
        kind: 'deadline',
        at: d.date,
        title: `Due ${away === 0 ? 'today' : 'tomorrow'}: ${dl.course}`,
        body: `${dl.title}${dl.points ? ` (${dl.points} pts)` : ''}`,
      });
    }
  }
  return out;
}
