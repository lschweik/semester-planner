import { freeOn, capacityOn } from './schedule.js';
import { estimateHours, priority } from './effort.js';
import { addDays, daysBetween, minutesToHhmm, weekStart, dayCodeOf, DAY_NAME } from './time.js';

// Floor for a scheduled session. Below this it is not worth a calendar entry.
const MIN_SESSION = 20;

// Undated work is ranked as though due in this many days: soon enough to be
// worked off promptly, never urgent enough to displace a real deadline.
const UNDATED_AS_DAYS = 5;

function prepare(tasks, opts = {}) {
  const logged = opts.logged ?? {};
  return tasks
    .filter((t) => !t.submitted && !t.noPrep)
    .map((t) => {
      const hours = estimateHours(t, logged);
      // Graded work gets a realistic runway rather than unlimited front-loading.
      // Without this the allocator drafts November's papers in September, on
      // material not yet taught and assignments not yet released. Bigger items
      // earn a longer runway, capped at four weeks.
      let notBefore = t.notBefore;
      if (!notBefore && t.dueDate) {
        const lead = Math.min(28, Math.max(10, Math.round(hours * 2)));
        notBefore = addDays(t.dueDate, -lead);
      }
      return { ...t, hours, notBefore, undated: t.dueDate == null };
    });
}

/**
 * Allocate work across an arbitrary date range, earliest-deadline-first.
 * Greedy and deliberately eager: it packs work as early as capacity allows,
 * which is what front-loading means.
 */
export function planRange(schedule, tasks, startDate, endDate, opts = {}) {
  const days = [];
  for (let d = startDate; daysBetween(d, endDate) >= 0; d = addDays(d, 1)) days.push(d);

  const all = prepare(tasks, opts);
  const inScope = all
    .filter((t) => t.undated || daysBetween(t.dueDate, endDate) >= 0)
    .filter((t) => t.undated || daysBetween(startDate, t.dueDate) >= -1)
    .map((t) => {
      const daysUntil = t.undated ? UNDATED_AS_DAYS : daysBetween(startDate, t.dueDate);
      return { ...t, daysUntil, score: priority(t, startDate, t.hours, daysUntil) };
    })
    .sort((a, b) => b.score - a.score);

  const remaining = new Map(inScope.map((t) => [t.id, Math.round(t.hours * 60)]));
  const sessions = [];
  const p = schedule.studyPrefs;

  for (const date of days) {
    let dayBudget = capacityOn(schedule, date);
    for (const block of freeOn(schedule, date)) {
      let cursor = block.start;
      while (block.end - cursor >= MIN_SESSION && dayBudget >= MIN_SESSION) {
        const avail = Math.min(block.end - cursor, dayBudget);

        // Placeable if we can give a full block OR finish the task outright.
        // Without the second clause anything under minBlockMinutes never schedules.
        let next = null;
        let slot = 0;
        for (const t of inScope) {
          const left = remaining.get(t.id) ?? 0;
          if (left < MIN_SESSION) continue;
          if (!t.undated && daysBetween(date, t.dueDate) < 0) continue; // past due
          if (t.notBefore && daysBetween(t.notBefore, date) < 0) continue; // not released yet
          const want = Math.min(left, p.maxBlockMinutes, avail);
          if (want >= Math.min(p.minBlockMinutes, left)) { next = t; slot = want; break; }
        }
        if (!next) break;

        sessions.push({
          date, start: cursor, end: cursor + slot, minutes: slot,
          taskId: next.id, course: next.course, title: next.title,
          dueDate: next.dueDate, undated: next.undated,
        });
        remaining.set(next.id, remaining.get(next.id) - slot);
        cursor += slot + 10;
        dayBudget -= slot;
      }
    }
  }

  const unscheduled = inScope
    .filter((t) => (remaining.get(t.id) ?? 0) >= MIN_SESSION)
    .map((t) => ({ ...t, shortfallMinutes: remaining.get(t.id) }));

  return {
    startDate, endDate, days, sessions, unscheduled, inScope,
    totalCapacity: days.reduce((s, d) => s + capacityOn(schedule, d), 0),
    totalDemand: inScope.reduce((s, t) => s + t.hours * 60, 0),
  };
}

export function planWeek(schedule, tasks, weekStartDate, opts = {}) {
  return planRange(schedule, tasks, weekStartDate, addDays(weekStartDate, 6), opts);
}

export function renderPlan(plan, schedule) {
  const lines = [];
  const byDay = new Map();
  for (const s of plan.sessions) {
    if (!byDay.has(s.date)) byDay.set(s.date, []);
    byDay.get(s.date).push(s);
  }

  for (const date of plan.days) {
    const cap = capacityOn(schedule, date);
    const sessions = byDay.get(date) ?? [];
    const used = sessions.reduce((s, x) => s + x.minutes, 0);
    lines.push(`\n${DAY_NAME[dayCodeOf(date)]} ${date}  —  ${(used / 60).toFixed(1)}h of ${(cap / 60).toFixed(1)}h open`);
    if (!sessions.length) lines.push('   (nothing scheduled)');
    for (const s of sessions) {
      const due = s.undated ? ' [UNDATED — asap]' : ` [due ${s.dueDate}]`;
      lines.push(`   ${minutesToHhmm(s.start)}–${minutesToHhmm(s.end)}  ${s.course.padEnd(9)} ${s.title}${due}`);
    }
  }
  lines.push(...renderTail(plan));
  return lines.join('\n');
}

/** Week-level rollup: readable across a multi-week front-load. */
export function renderRange(plan, schedule) {
  const lines = [];
  const weeks = new Map();
  for (const s of plan.sessions) {
    const w = weekStart(s.date);
    if (!weeks.has(w)) weeks.set(w, new Map());
    const bucket = weeks.get(w);
    const key = `${s.course}|${s.title}|${s.undated ? 'U' : s.dueDate}`;
    bucket.set(key, (bucket.get(key) ?? 0) + s.minutes);
  }

  for (const [w, bucket] of [...weeks.entries()].sort()) {
    const capacity = Array.from({ length: 7 }, (_, i) => capacityOn(schedule, addDays(w, i)))
      .reduce((a, b) => a + b, 0);
    const used = [...bucket.values()].reduce((a, b) => a + b, 0);
    lines.push(`\n═══ Week of ${w}   ${(used / 60).toFixed(1)}h scheduled / ${(capacity / 60).toFixed(1)}h open`);
    for (const [key, mins] of [...bucket.entries()].sort((a, b) => b[1] - a[1])) {
      const [course, title, due] = key.split('|');
      const tag = due === 'U' ? 'undated' : `due ${due}`;
      lines.push(`   ${(mins / 60).toFixed(1).padStart(4)}h  ${course.padEnd(9)} ${title}  (${tag})`);
    }
  }
  lines.push(...renderTail(plan));
  return lines.join('\n');
}

function renderTail(plan) {
  const lines = [];
  if (plan.unscheduled.length) {
    lines.push('\nCOULD NOT FIT:');
    for (const t of plan.unscheduled) {
      const tag = t.undated ? 'undated' : `due ${t.dueDate}`;
      lines.push(`   ${t.course.padEnd(9)} ${t.title} — ${(t.shortfallMinutes / 60).toFixed(1)}h short (${tag})`);
    }
  }
  lines.push(
    `\nRange capacity ${(plan.totalCapacity / 60).toFixed(1)}h · estimated demand ${(plan.totalDemand / 60).toFixed(1)}h`,
  );
  return lines;
}
