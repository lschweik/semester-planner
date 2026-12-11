import { hhmmToMinutes, dayCodeOf, addDays, daysBetween } from './time.js';

/** Every fixed commitment on a given date, as sorted {start,end,kind,label} blocks. */
export function busyOn(schedule, dateStr) {
  const blocks = [];
  const code = dayCodeOf(dateStr);

  const onBreak = (schedule.breaks ?? []).some(
    (b) => daysBetween(b.start, dateStr) >= 0 && daysBetween(dateStr, b.end) >= 0,
  );

  if (!onBreak) {
    for (const c of schedule.classes) {
      if (c.async || !c.days?.includes(code)) continue;
      blocks.push({
        start: hhmmToMinutes(c.start),
        end: hhmmToMinutes(c.end),
        kind: 'class',
        label: `${c.code} ${c.title}`,
      });
    }
  }

  // Required non-class, non-athletic obligations (ceremonies, field trips) plus
  // anything the user added through the app — both are hard blocks.
  for (const c of [...(schedule.commitments ?? []), ...(schedule.userEvents ?? [])]) {
    if (c.date !== dateStr || !c.start) continue;
    blocks.push({
      start: hhmmToMinutes(c.start), end: hhmmToMinutes(c.end),
      kind: c.kind ?? 'commitment', label: c.label,
      assumed: Boolean(c.assumed), userEvent: Boolean(c.userEvent), id: c.id,
    });
  }

  // Rule: class beats athletics. Athletic blocks are carved around class blocks
  // rather than competing with them, so the overlap never shows up as free time
  // and never gets double-booked.
  const classBlocks = blocks.filter((b) => b.kind === 'class');
  for (const a of schedule.athletics) {
    if (a.date !== dateStr || a.type === 'off' || !a.start) continue;
    const raw = { start: hhmmToMinutes(a.start), end: hhmmToMinutes(a.end) };
    for (const piece of subtractAll(raw, classBlocks)) {
      blocks.push({
        ...piece,
        kind: a.type,
        label: a.label,
        assumed: Boolean(a.assumed),
        trimmed: piece.end - piece.start < raw.end - raw.start,
      });
    }
  }

  return blocks.sort((x, y) => x.start - y.start);
}

/** Remove every cut interval from span; may yield 0, 1, or 2 pieces. */
function subtractAll(span, cuts) {
  let pieces = [span];
  for (const cut of cuts) {
    const next = [];
    for (const p of pieces) {
      if (cut.end <= p.start || cut.start >= p.end) { next.push(p); continue; }
      if (cut.start > p.start) next.push({ start: p.start, end: cut.start });
      if (cut.end < p.end) next.push({ start: cut.end, end: p.end });
    }
    pieces = next;
  }
  return pieces.filter((p) => p.end - p.start >= 15);
}

/** What class attendance costs in missed athletics, for the record. */
export function classOverAthletics(schedule, dateStr) {
  const code = dayCodeOf(dateStr);
  const classBlocks = schedule.classes
    .filter((c) => !c.async && c.days?.includes(code))
    .map((c) => ({ start: hhmmToMinutes(c.start), end: hhmmToMinutes(c.end), label: `${c.code} ${c.title}` }));
  const out = [];
  for (const a of schedule.athletics) {
    if (a.date !== dateStr || a.type === 'off' || !a.start) continue;
    const raw = { start: hhmmToMinutes(a.start), end: hhmmToMinutes(a.end) };
    for (const c of classBlocks) {
      const overlap = Math.min(raw.end, c.end) - Math.max(raw.start, c.start);
      if (overlap > 0) out.push({ date: dateStr, athletic: a.label, klass: c.label, minutes: overlap });
    }
  }
  return out;
}

/** Overlapping fixed commitments — the tool cannot fix these, only surface them. */
export function conflictsOn(schedule, dateStr) {
  const blocks = busyOn(schedule, dateStr);
  const found = [];
  for (let i = 0; i < blocks.length; i++) {
    for (let j = i + 1; j < blocks.length; j++) {
      const overlap = Math.min(blocks[i].end, blocks[j].end) - Math.max(blocks[i].start, blocks[j].start);
      if (overlap > 0) found.push({ date: dateStr, a: blocks[i], b: blocks[j], minutes: overlap });
    }
  }
  return found;
}

export function allConflicts(schedule) {
  const out = [];
  let d = schedule.semester.start;
  while (daysBetween(d, schedule.semester.end) >= 0) {
    out.push(...classOverAthletics(schedule, d));
    d = addDays(d, 1);
  }
  return out;
}

/**
 * Open study windows on a date, after padding around fixed commitments.
 * Physical blocks get a longer trailing buffer than class, so study time does
 * not start the minute a workout ends.
 */
export function freeOn(schedule, dateStr) {
  const p = schedule.studyPrefs;
  const dayStart = hhmmToMinutes(p.earliest);
  const dayEnd = hhmmToMinutes(p.latest);

  const padded = busyOn(schedule, dateStr).map((b) => {
    const physical = ['training', 'game', 'camp'].includes(b.kind);
    return {
      start: b.start - (physical ? 0 : p.bufferBeforeClassMinutes),
      end: b.end + (physical ? p.bufferAfterAthleticsMinutes : p.bufferBeforeClassMinutes),
    };
  });

  // Merge padded busy blocks, then invert.
  padded.sort((a, b) => a.start - b.start);
  const merged = [];
  for (const b of padded) {
    const last = merged[merged.length - 1];
    if (last && b.start <= last.end) last.end = Math.max(last.end, b.end);
    else merged.push({ ...b });
  }

  const free = [];
  let cursor = dayStart;
  for (const b of merged) {
    if (b.start - cursor >= p.minBlockMinutes) free.push({ start: cursor, end: Math.min(b.start, dayEnd) });
    cursor = Math.max(cursor, b.end);
  }
  if (dayEnd - cursor >= p.minBlockMinutes) free.push({ start: cursor, end: dayEnd });

  return free
    .filter((f) => f.end - f.start >= p.minBlockMinutes)
    .map((f) => ({ ...f, minutes: f.end - f.start }));
}

export function capacityOn(schedule, dateStr) {
  const total = freeOn(schedule, dateStr).reduce((s, f) => s + f.minutes, 0);
  return Math.min(total, schedule.studyPrefs.maxHoursPerDay * 60);
}
