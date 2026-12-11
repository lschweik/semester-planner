import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { today, weekStart, daysBetween, addDays } from '../src/time.js';
import { syllabusTasks } from '../src/workload.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const targets = {
  'schedule.json': 'config/schedule.json',
  'workload.json': 'config/workload.json',
  'overrides.json': 'config/overrides.json',
  'tasks.json': 'data/tasks.json',
  'user.json': 'data/user.json',
  'changes.json': 'data/changes.json',
};

const existing = Object.values(targets).filter((t) => fs.existsSync(path.join(root, t)));
if (existing.length) {
  console.error(`Demo files already exist (${existing.join(', ')}). Use a fresh copy to avoid overwriting local data.`);
  process.exit(1);
}

const offset = daysBetween('2026-01-05', weekStart(today()));
const shifted = {};
for (const [name, target] of Object.entries(targets)) {
  const raw = fs.readFileSync(path.join(root, 'examples', name), 'utf8');
  shifted[name] = JSON.parse(raw.replace(/2026-\d{2}-\d{2}/g, (date) => addDays(date, offset)));
}

const canvas = shifted['tasks.json'].tasks;
shifted['tasks.json'].tasks = [...canvas, ...syllabusTasks(canvas, shifted['workload.json'])];

for (const [name, target] of Object.entries(targets)) {
  const file = path.join(root, target);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(shifted[name], null, 2));
}
console.log('Demo data created, shifted to the current week. Run npm start; no Canvas account is needed.');
