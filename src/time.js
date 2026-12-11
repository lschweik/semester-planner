// Everything downstream reasons in Eastern wall-clock time: a { date, minutes }
// pair where date is 'YYYY-MM-DD' and minutes is minutes past local midnight.
// Canvas hands back UTC instants, so the only conversion we need is UTC -> local
// wall clock, which Intl does correctly across the Nov 1 DST boundary.

const TZ = 'America/New_York';

const FMT = new Intl.DateTimeFormat('en-CA', {
  timeZone: TZ,
  hour12: false,
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit',
  weekday: 'short',
});

const DAY_CODE = { Mon: 'M', Tue: 'T', Wed: 'W', Thu: 'R', Fri: 'F', Sat: 'S', Sun: 'U' };

/** Convert a UTC instant (Date or ISO string) into Eastern wall-clock parts. */
export function toLocal(instant) {
  const d = instant instanceof Date ? instant : new Date(instant);
  const p = {};
  for (const part of FMT.formatToParts(d)) p[part.type] = part.value;
  // 'en-CA' renders midnight as 24, not 00.
  const hour = p.hour === '24' ? 0 : Number(p.hour);
  return {
    date: `${p.year}-${p.month}-${p.day}`,
    minutes: hour * 60 + Number(p.minute),
    day: DAY_CODE[p.weekday],
  };
}

export function hhmmToMinutes(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

export function minutesToHhmm(mins) {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  const ampm = h >= 12 ? 'pm' : 'am';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, '0')}${ampm}`;
}

/** 'YYYY-MM-DD' -> day code, computed calendar-only so it is DST-proof. */
export function dayCodeOf(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const idx = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0=Sun
  return ['U', 'M', 'T', 'W', 'R', 'F', 'S'][idx];
}

export function addDays(dateStr, n) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return dt.toISOString().slice(0, 10);
}

/** Monday of the week containing dateStr. */
export function weekStart(dateStr) {
  const code = dayCodeOf(dateStr);
  const back = { M: 0, T: 1, W: 2, R: 3, F: 4, S: 5, U: 6 }[code];
  return addDays(dateStr, -back);
}

export function daysBetween(a, b) {
  const [ay, am, ad] = a.split('-').map(Number);
  const [by, bm, bd] = b.split('-').map(Number);
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86400000);
}

export function today() {
  return toLocal(new Date()).date;
}

export const DAY_NAME = { M: 'Mon', T: 'Tue', W: 'Wed', R: 'Thu', F: 'Fri', S: 'Sat', U: 'Sun' };
