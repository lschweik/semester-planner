// First-pass effort model. Points are the base signal; title keywords adjust it.
// These are guesses until real time logs exist — `logged.json` overrides per task,
// and the multipliers should be retuned once a few weeks of actuals are in.

const KEYWORD_RULES = [
  [/final (draft|project|paper)/i, 1.6],
  [/first draft|1st draft|research paper/i, 1.35],
  [/revised draft|2nd draft|final draft/i, 0.8],
  [/case analysis|brief|portfolio|proposal/i, 1.15],
  [/section$|introduction|conclusion|background|history|current trends/i, 1.0],
  [/weekly progress report|summary/i, 0.55],
  [/lesson review/i, 0.4],
  [/module quiz|quiz/i, 0.7],
  [/lab:|live lab|activity:/i, 0.8],
  [/deliberation|discussion/i, 0.7],
  [/presentation/i, 1.2],
];

function baseHours(points) {
  if (points >= 250) return 12;
  if (points >= 150) return 8;
  if (points >= 100) return 5.5;
  if (points >= 50) return 3;
  if (points >= 25) return 1.75;
  if (points >= 10) return 1;
  return 0.5;
}

export function estimateHours(task, logged = {}) {
  if (logged[task.id]?.hours) return logged[task.id].hours;
  // Syllabus-derived work carries its hours directly; points mean nothing there.
  if (task.fixedHours != null) return task.fixedHours;
  let h = baseHours(task.points ?? 0);
  for (const [re, mult] of KEYWORD_RULES) {
    if (re.test(task.title)) { h *= mult; break; }
  }
  return Math.round(h * 4) / 4; // quarter-hour resolution
}

/**
 * Urgency score: due-date pressure weighted by size. Undated tasks get a
 * floor so they surface at all — some courses leave most assignments undated.
 */
export function priority(task, todayStr, hours, daysUntil) {
  // Undated tasks get a synthetic daysUntil from the caller. Do NOT branch on
  // dueDate here — an earlier version did, which made a big undated task
  // outrank work due in two days.
  const d = Math.max(daysUntil, 0);
  // Steep decay so an imminent small task outranks a large one due later.
  // At /7 a 15pt report due tomorrow lost to a 100pt assignment due in two days.
  const pressure = 1 / (1 + d / 3);
  const weight = Math.min(task.points ?? 0, 400) / 400;
  const base = pressure * (0.55 + 0.45 * weight);
  // Slight haircut so a real deadline always breaks a tie against undated work.
  return task.dueDate == null ? base * 0.9 : base;
}
