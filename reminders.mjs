#!/usr/bin/env node
// Fires Windows toasts for upcoming sessions, commitments, and deadlines.
// Works with the browser closed. Two ways to run it:
//   node reminders.mjs --watch    long-running, checks every 10 minutes
//   node reminders.mjs            one shot (for Task Scheduler)
//
// A small on-disk log of what has already fired prevents duplicate toasts
// across separate one-shot runs.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildState, upcomingReminders } from './src/state.js';
import { toast } from './src/notify.mjs';
import { addDays, today } from './src/time.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const SEEN = path.join(ROOT, 'data', 'reminders-seen.json');
const WITHIN = Number(process.env.REMIND_WITHIN ?? 40);

function loadSeen() {
  if (!fs.existsSync(SEEN)) return {};
  try {
    const data = JSON.parse(fs.readFileSync(SEEN, 'utf8'));
    // Drop anything not from today so the file cannot grow without bound.
    return data.date === today() ? data.keys ?? {} : {};
  } catch { return {}; }
}
const saveSeen = (keys) => fs.writeFileSync(SEEN, JSON.stringify({ date: today(), keys }, null, 1));

async function tick() {
  const state = buildState({ start: today(), end: addDays(today(), 2) });
  const seen = loadSeen();
  let fired = 0;

  for (const r of upcomingReminders(state, WITHIN)) {
    const key = `${r.kind}|${r.at}|${r.title}`;
    if (seen[key]) continue;
    await toast(r.title, r.body);
    seen[key] = Date.now();
    fired += 1;
  }
  saveSeen(seen);
  console.log(`${new Date().toLocaleTimeString()}  checked; ${fired} toast(s) fired`);
}

if (process.argv.includes('--watch')) {
  console.log(`Reminder daemon running. Looking ${WITHIN} min ahead, checking every 10 min. Ctrl+C to stop.`);
  await tick();
  setInterval(() => tick().catch(console.error), 10 * 60 * 1000);
} else {
  await tick();
}
