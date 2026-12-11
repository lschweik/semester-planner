#!/usr/bin/env node
import { loadEnv, fetchTasks, saveTasks, loadTasks, loadSchedule, tokenDaysLeft } from './src/canvas.js';
import { allConflicts, busyOn, freeOn, capacityOn } from './src/schedule.js';
import { planWeek, planRange, renderPlan, renderRange } from './src/plan.js';
import { syllabusTasks } from './src/workload.js';
import { estimateHours } from './src/effort.js';
import { diffAndRecord, recentChanges, describe } from './src/changes.js';
import { loadUser, applyUserState, userCommitments } from './src/store.js';
import { minutesToHhmm, today, weekStart, addDays, DAY_NAME, dayCodeOf, daysBetween } from './src/time.js';

const [cmd, arg] = process.argv.slice(2);
const schedule = loadSchedule();

function requireEnv() {
  try {
    return loadEnv();
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}

function tokenWarning() {
  try {
    const left = tokenDaysLeft(loadEnv());
    if (left !== null && left <= 21) {
      console.log(`\n⚠  Canvas token expires in ${left} day(s). Regenerate it or sync goes dark.`);
    }
  } catch { /* .env not readable; sync will report it properly */ }
}

switch (cmd) {
  case 'sync': {
    const cfg = requireEnv();
    const canvas = await fetchTasks(cfg, schedule.classes);
    const { first, changes } = diffAndRecord(canvas);
    const derived = syllabusTasks(canvas);
    const tasks = [...canvas, ...derived];
    const file = saveTasks(tasks);
    const dated = canvas.filter((t) => t.dueDate).length;
    console.log(`Synced ${canvas.length} Canvas assignments (${dated} dated, ${canvas.length - dated} undated)`);
    console.log(`Added ${derived.length} syllabus-derived items (readings + projected coursework) -> ${file}\n`);
    for (const c of schedule.classes) {
      const cv = canvas.filter((t) => t.course === c.code && !t.noPrep);
      const dv = derived.filter((t) => t.course === c.code);
      const cvH = cv.reduce((s, t) => s + estimateHours(t), 0);
      const dvH = dv.reduce((s, t) => s + estimateHours(t), 0);
      console.log(
        `  ${c.code.padEnd(9)} canvas ${String(cv.length).padStart(2)} items / ${cvH.toFixed(1).padStart(5)}h` +
          `   syllabus ${String(dv.length).padStart(2)} items / ${dvH.toFixed(1).padStart(5)}h` +
          `   total ${(cvH + dvH).toFixed(1).padStart(5)}h`,
      );
    }
    if (first) {
      console.log('\nBaseline snapshot taken. Future syncs will report what instructors change.');
    } else if (changes.length) {
      console.log(`\n⚠  ${changes.length} change(s) since last sync:`);
      for (const c of changes) console.log(`   ${describe(c)}`);
    } else {
      console.log('\nNo changes from any instructor since last sync.');
    }
    tokenWarning();
    break;
  }

  // Catches a course copied from a prior shell that keeps last year's due dates. Any assignment due outside its own course's term is
  // almost certainly a stale-year artifact, not a real deadline.
  case 'termcheck': {
    const cfg = requireEnv();
    const h = { Authorization: `Bearer ${cfg.CANVAS_TOKEN}` };
    const get = async (p) => (await fetch(`${cfg.CANVAS_BASE_URL}${p}`, { headers: h })).json();
    let flagged = 0;

    for (const c of schedule.classes) {
      const course = await get(`/api/v1/courses/${c.canvasId}?include[]=term`);
      const from = course.term?.start_at ? new Date(course.term.start_at) : null;
      const to = course.term?.end_at ? new Date(course.term.end_at) : null;
      if (!from || !to) { console.log(`${c.code.padEnd(9)} term dates unavailable — skipped`); continue; }

      const items = await get(`/api/v1/courses/${c.canvasId}/assignments?per_page=100`);
      const bad = items.filter((a) => {
        if (!a.due_at) return false;
        const d = new Date(a.due_at);
        return d < from || d > to;
      });

      const window = `${course.term.start_at.slice(0, 10)} → ${course.term.end_at.slice(0, 10)}`;
      if (!bad.length) { console.log(`${c.code.padEnd(9)} OK    ${items.filter((a) => a.due_at).length} dated, all inside ${window}`); continue; }

      flagged += bad.length;
      console.log(`${c.code.padEnd(9)} ⚠  ${bad.length} outside term ${window}`);
      for (const a of bad) console.log(`             ${a.due_at.slice(0, 10)}  ${a.name}`);
    }

    console.log(
      flagged
        ? `\n${flagged} assignment(s) dated outside their own term. Add a dueCorrections entry in config/overrides.json for each.`
        : '\nEvery dated assignment falls inside its own course term.',
    );
    break;
  }

  case 'changes': {
    const list = recentChanges(Number(arg ?? 40));
    if (!list.length) { console.log('No recorded changes yet.'); break; }
    for (const c of list) console.log(`${c.at.slice(0, 16).replace('T', ' ')}  ${describe(c)}`);
    break;
  }

  case 'conflicts': {
    const found = allConflicts(schedule);
    if (!found.length) { console.log('No overlapping fixed commitments.'); break; }
    console.log(`Class wins ${found.length} conflict(s). Athletics time given up:\n`);
    let total = 0;
    for (const c of found) {
      total += c.minutes;
      console.log(`${c.date} (${DAY_NAME[dayCodeOf(c.date)]})  miss last ${c.minutes} min of ${c.athletic}  ->  ${c.klass}`);
    }
    console.log(`\nTotal: ${(total / 60).toFixed(1)}h of athletics time missed across the semester.`);
    break;
  }

  case 'week': {
    const start = weekStart(arg ?? today());
    for (let i = 0; i < 7; i++) {
      const d = addDays(start, i);
      console.log(`\n${DAY_NAME[dayCodeOf(d)]} ${d}   (${(capacityOn(schedule, d) / 60).toFixed(1)}h open)`);
      for (const b of busyOn(schedule, d)) {
        console.log(`   BUSY  ${minutesToHhmm(b.start)}–${minutesToHhmm(b.end)}  ${b.label}${b.assumed ? '  (time assumed)' : ''}`);
      }
      for (const f of freeOn(schedule, d)) {
        console.log(`   free  ${minutesToHhmm(f.start)}–${minutesToHhmm(f.end)}  (${(f.minutes / 60).toFixed(1)}h)`);
      }
    }
    break;
  }

  case 'plan': {
    const { tasks, syncedAt } = loadTasks();
    if (!tasks.length) { console.log('No tasks cached. Run: node cli.js sync'); break; }
    const start = weekStart(arg ?? today());
    const plan = planWeek(schedule, tasks, start);
    console.log(`PROPOSED PLAN  week of ${start}   (Canvas synced ${syncedAt ?? 'never'})`);
    console.log(renderPlan(plan, schedule));
    console.log('\nNothing has been written to any calendar. Review, then approve.');
    tokenWarning();
    break;
  }

  case 'undated': {
    const { tasks } = loadTasks();
    const undated = tasks.filter((t) => !t.submitted && !t.dueDate);
    const byCourse = new Map();
    for (const t of undated) {
      if (!byCourse.has(t.course)) byCourse.set(t.course, []);
      byCourse.get(t.course).push(t);
    }
    console.log(`${undated.length} assignment(s) with no due date in Canvas — scheduled ASAP.\n`);
    for (const [course, list] of byCourse) {
      const title = schedule.classes.find((c) => c.code === course)?.title ?? '';
      console.log(`${course} — ${title}  (${list.length} items, ${list.reduce((s, t) => s + t.points, 0)} pts)`);
      for (const t of list) console.log(`   ${String(t.points).padStart(3)}pts  ${t.title}`);
      console.log('');
    }
    break;
  }

  case 'frontload': {
    const { tasks } = loadTasks();
    if (!tasks.length) { console.log('No tasks cached. Run: node cli.js sync'); break; }
    const start = arg ?? today();
    const end = process.argv[4] ?? schedule.semester.end;
    const cap = process.argv[5] ? Number(process.argv[5]) : schedule.studyPrefs.maxHoursPerDay;
    schedule.studyPrefs.maxHoursPerDay = cap;
    const plan = planRange(schedule, tasks, start, end);
    console.log(`FRONT-LOAD PLAN  ${start} -> ${end}   (cap ${cap}h/day)`);
    console.log(renderRange(plan, schedule));
    console.log('\nNothing has been written to any calendar. Review, then approve.');
    tokenWarning();
    break;
  }

  case 'upcoming': {
    const { tasks } = loadTasks();
    const t0 = today();
    const soon = tasks
      .filter((t) => !t.submitted && t.dueDate && daysBetween(t0, t.dueDate) >= 0)
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
      .slice(0, Number(arg ?? 15));
    for (const t of soon) {
      const d = daysBetween(t0, t.dueDate);
      console.log(`${t.dueDate}  ${String(d).padStart(3)}d  ${t.course.padEnd(9)} ${String(t.points).padStart(3)}pts  ${t.title}`);
    }
    break;
  }

  default:
    console.log(`semester-planner

  npm start                     calendar app at http://127.0.0.1:4785
  npm run remind                toast reminders (foreground)

  node cli.js sync              Canvas + syllabus workload; reports what changed
  node cli.js changes [n]       log of instructor-side changes
  node cli.js termcheck         find due dates outside their own course term
  node cli.js upcoming [n]      next n deadlines
  node cli.js undated           assignments with no Canvas due date
  node cli.js conflicts         athletics time given up to class
  node cli.js week [date]       fixed commitments and open blocks
  node cli.js plan [date]       proposed study plan for that week
  node cli.js frontload [start] [end] [hoursPerDay]
`);
}
