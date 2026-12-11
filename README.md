# Semester Planner

A local Node.js workload planner. It pulls assignments from Canvas, adds the coursework a syllabus promises but Canvas does not list, then places study sessions in the free time around classes, athletics and personal events. A calendar web app shows the result; the CLI shows the same data in a terminal.

No runtime dependencies are needed for the calendar, CLI or demo. Node 20 or later.

## Try it without Canvas

```
npm run demo
npm start
```

`npm run demo` copies `examples/` into `config/` and `data/`, shifting the fictional dates to the current week. Open http://127.0.0.1:4785, click an empty cell to add an event, and watch the study plan reflow. The demo includes classes, athletics blocks that overlap classes, a commitment, a break, task overrides and a workload model for an async course.

## Setup with your own Canvas account

1. Copy `.env.example` to `.env`.
2. In Canvas: Account, Settings, New Access Token. Put the token in `CANVAS_TOKEN`.
3. Set `CANVAS_BASE_URL` to your school's Canvas site, for example `https://your-school.instructure.com`.
4. Optionally set `CANVAS_TOKEN_EXPIRES` (an ISO date) to get a warning before the token dies.
5. Edit `config/schedule.json` (classes with their Canvas course IDs, athletics, commitments, breaks, study preferences) and `config/workload.json` (weekly hour estimates per course). Start from the files in `examples/`.

`.env`, `config/` and `data/` are gitignored. Sync only reads from Canvas.

## Commands

```
node cli.js sync         fetch Canvas, add syllabus workload, report what changed
node cli.js upcoming     next deadlines
node cli.js conflicts    athletics time lost to class overlap
node cli.js week         fixed commitments and open blocks for a week
node cli.js plan         proposed study plan for a week
node cli.js termcheck    find due dates outside their own course term
node cli.js changes      log of assignment changes between syncs
node cli.js undated      assignments with no due date
npm start                calendar app on 127.0.0.1:4785
npm run remind           Windows toast reminders
```

`tools/install-reminders.ps1` registers a scheduled task that runs the reminder check every 15 minutes.

## Engineering notes

- **Planner feed drops items.** Canvas's `/planner/items` feed can silently omit whole groups of assignments. Sync reads `/courses/:id/assignments` per course instead, following pagination `Link` headers.
- **Due dates and DST.** Canvas returns UTC instants. `src/time.js` converts them to Eastern wall-clock `{ date, minutes }` pairs with `Intl.DateTimeFormat`, so a 23:59 deadline stays on the right day on both sides of a daylight-saving change. Everything downstream works in local date strings and minutes past midnight.
- **Change detection.** Canvas has no change feed. Each sync snapshots the graded assignments and diffs against the last one, logging additions, removals, renames, moved due dates and point changes.
- **Stale term dates.** A course copied from an older shell keeps last year's due dates. `termcheck` flags any assignment due outside its own course term, and `dueCorrections` in `config/overrides.json` replaces the date.
- **Derived versus user data.** Assignments, syllabus workload and the plan are disposable and rebuilt on every sync. Anything the user types (events, completions, hour overrides) lives in `data/user.json`, which sync never writes. It is saved with write-then-rename, and an unreadable file is backed up rather than discarded.
- **Workload model.** Canvas shows only what has been published. `src/workload.js` compares each course's published hours with the weekly estimate in `config/workload.json` and spreads the semester-level shortfall across the weeks that have room, so a single heavy week does not hide a light semester.
- **Scheduling.** Class beats athletics: athletics blocks are cut around class blocks. `src/plan.js` fills free windows by a priority score that weighs due-date pressure against size. Work that does not fit is reported, not dropped.
- **Local only.** The server binds to 127.0.0.1.
- **Windows toasts.** `src/notify.mjs` shells out to Windows PowerShell 5.1 explicitly, because the WinRT toast types are not available in PowerShell 7. The script is passed as base64 so quoting never matters.

## Optional MySQL export

`db/schema.sql`, `src/db.js` and `tools/migrate-to-mysql.mjs` provide a parameterized MySQL path that is separate from the JSON store the app uses. Install the dependencies with `npm ci`, create a database user with your own password, run `db/schema.sql` as an administrator, and fill the `MYSQL_*` values in `.env`. `src/pdftext.mjs` dumps syllabus PDF text for cross-checking and needs the same install.

## Limits

Effort estimates and priorities are heuristics. The time zone is fixed to America/New_York in `src/time.js`. This is a trusted single-user local app.
