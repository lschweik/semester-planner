import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { estimateHours } from './effort.js';
import { daysBetween } from './time.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function loadWorkload() {
  return JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'workload.json'), 'utf8'));
}

const inWeek = (date, w) => date && daysBetween(w.start, date) >= 0 && daysBetween(date, w.end) >= 0;

/**
 * Semester-level projection. Comparing week by week double-counts: a week
 * holding a 19h paper cannot offset the ten quiet weeks around it, which is how
 * One course first came out at 117h against a syllabus promising ~88h. So compute
 * one semester shortfall per course and pour it only into the weeks that are
 * genuinely light, never past what each week was expected to hold.
 */
function projectShortfall(canvasTasks, wl) {
  const byWeek = new Map();

  for (const [course, spec] of Object.entries(wl.courses)) {
    if (!spec.assignmentHoursPerWeek) continue;
    const weighted = wl.instructionalWeeks.reduce((s, w) => s + (w.load ?? 1), 0);
    const expected = spec.assignmentHoursPerWeek * weighted;
    const actual = canvasTasks
      .filter((t) => t.course === course && !t.noPrep)
      .reduce((s, t) => s + estimateHours(t), 0);

    let gap = Math.max(0, expected - actual);
    if (gap < 0.5) continue;

    // Each light week's room, then share the shortfall across them pro rata.
    const room = wl.instructionalWeeks.map((w) => {
      const dated = canvasTasks
        .filter((t) => t.course === course && !t.noPrep && inWeek(t.dueDate, w))
        .reduce((s, t) => s + estimateHours(t), 0);
      return { week: w.week, room: Math.max(0, spec.assignmentHoursPerWeek * (w.load ?? 1) - dated) };
    });
    const totalRoom = room.reduce((s, r) => s + r.room, 0);
    if (totalRoom <= 0) continue;

    for (const r of room) {
      if (r.room <= 0) continue;
      const share = Math.round(Math.min(r.room, (gap * r.room) / totalRoom) * 4) / 4;
      if (share >= 0.5) byWeek.set(`${course}:${r.week}`, share);
    }
  }
  return byWeek;
}

/**
 * Build the coursework the syllabi describe but Canvas does not carry: weekly
 * readings, plus each course's projected assignment shortfall.
 *
 * The shortfall term is what fixes the drip-fed courses. A course that has
 * published one module all semester shows 3.5h of work in Canvas against a
 * syllabus that promises 3.5h every single week.
 *
 * Both kinds carry `notBefore` set to their own week: weekly readings are done
 * in their week, not front-loaded into September.
 */
export function syllabusTasks(canvasTasks, wl = loadWorkload()) {
  const out = [];
  const projectedByWeek = projectShortfall(canvasTasks, wl);

  for (const [course, spec] of Object.entries(wl.courses)) {
    // Async courses state one semester total instead of a weekly split.
    let readingPerWeek = spec.readingHoursPerWeek;
    let assignPerWeek = spec.assignmentHoursPerWeek;

    if (spec.async && spec.semesterHours) {
      const graded = canvasTasks
        .filter((t) => t.course === course && !t.noPrep)
        .reduce((s, t) => s + estimateHours(t), 0);
      const weeks = wl.instructionalWeeks.reduce((s, w) => s + (w.load ?? 1), 0);
      readingPerWeek = Math.max(0, (spec.semesterHours - graded) / weeks);
      assignPerWeek = 0; // graded work is already itemized from Canvas
    }

    for (const w of wl.instructionalWeeks) {
      const scale = w.load ?? 1;

      const reading = Math.round(readingPerWeek * scale * 4) / 4;
      if (reading >= 0.25) {
        out.push({
          id: `syllabus:${course}:wk${w.week}:reading`,
          course,
          title: `Readings & module work · Wk ${w.week}`,
          points: 0,
          dueDate: w.end,
          dueMinutes: 23 * 60 + 59,
          submitted: false,
          noPrep: false,
          source: 'syllabus',
          notBefore: w.start,
          fixedHours: reading,
        });
      }

      if (!assignPerWeek) continue;
      const gap = projectedByWeek.get(`${course}:${w.week}`) ?? 0;
      if (gap >= 0.5) {
        out.push({
          id: `syllabus:${course}:wk${w.week}:projected`,
          course,
          title: `Projected coursework · Wk ${w.week}`,
          points: 0,
          dueDate: w.end,
          dueMinutes: 23 * 60 + 59,
          submitted: false,
          noPrep: false,
          source: 'syllabus',
          projected: true,
          notBefore: w.start,
          fixedHours: gap,
        });
      }
    }
  }

  return out;
}
