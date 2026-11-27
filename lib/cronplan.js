const { DateTime } = require('luxon');

// Works out WHEN the external cron has to call /api/cron, so it does not need
// to run every minute. A reminder is only sent if a call lands inside its
// catch-up window (scheduled time .. scheduled time + CATCHUP_MINUTES), so the
// plan calls at the exact minute of every reminder plus a backup a bit later.

const DAY_NAMES = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const BACKUP_OFFSET_MINUTES = 2; // second call per slot, retries a failed/early first call

/** Every moment (UTC) one reminder fires during the next 7 days. */
function occurrences(reminder, nowUtc, windowMinutes) {
  const [hour, minute] = String(reminder.reminder_time).split(':').map(Number);
  const runDate = reminder.run_date ? String(reminder.run_date).slice(0, 10) : null;
  const daily = reminder.weekday === null || reminder.weekday === undefined;
  const start = nowUtc.setZone(reminder.timezone).startOf('day');
  if (!start.isValid) return [];

  const out = [];
  for (let d = 0; d < 7; d++) {
    const at = start.plus({ days: d }).set({ hour, minute, second: 0, millisecond: 0 });
    if (runDate) {
      // one-time: only that date, and only if it can still fire
      if (at.toISODate() !== runDate || at.plus({ minutes: windowMinutes }) < nowUtc) continue;
    } else if (!daily && at.weekday !== Number(reminder.weekday)) {
      continue; // weekly: that weekday only
    }
    out.push(at.toUTC());
  }
  return out;
}

const byNumber = (a, b) => a - b;
const key = (set) => [...set].sort().join(',');

/**
 * Builds the call schedule (all in UTC) for a list of active reminders.
 * Returns:
 *   offsets     minute offsets used per slot, e.g. [0, 2]
 *   jobs        exact schedule: several cron jobs, zero wasted calls
 *   single      one job covering everything (a few extra harmless calls)
 *   exactCalls / singleCalls   calls per week
 */
function buildPlan(reminders, nowUtc, windowMinutes) {
  const offsets = [0, BACKUP_OFFSET_MINUTES].filter((o) => o < windowMinutes);
  if (!offsets.length) offsets.push(0);

  // weekday (1-7, UTC) -> Set("HH:MM")
  const slots = new Map();
  for (const reminder of reminders) {
    for (const occ of occurrences(reminder, nowUtc, windowMinutes)) {
      for (const off of offsets) {
        const t = occ.plus({ minutes: off });
        if (!slots.has(t.weekday)) slots.set(t.weekday, new Set());
        slots.get(t.weekday).add(t.toFormat('HH:mm'));
      }
    }
  }

  // 1) weekdays with identical call times share a job
  const groups = new Map();
  for (const [weekday, set] of slots) {
    const k = key(set);
    if (!groups.has(k)) groups.set(k, { days: [], times: set });
    groups.get(k).days.push(weekday);
  }

  // 2) inside a group, hours with the same minutes share a job, so
  //    days x hours x minutes is exactly the wanted set of calls
  const jobs = [];
  for (const { days, times } of groups.values()) {
    const minutesByHour = new Map();
    for (const t of times) {
      const [h, m] = t.split(':').map(Number);
      if (!minutesByHour.has(h)) minutesByHour.set(h, new Set());
      minutesByHour.get(h).add(m);
    }
    const hoursByMinutes = new Map();
    for (const [h, ms] of minutesByHour) {
      const k = key([...ms].sort(byNumber).map(String));
      if (!hoursByMinutes.has(k)) hoursByMinutes.set(k, { hours: [], minutes: ms });
      hoursByMinutes.get(k).hours.push(h);
    }
    for (const { hours, minutes } of hoursByMinutes.values()) {
      jobs.push({
        days: [...days].sort(byNumber),
        hours: hours.sort(byNumber),
        minutes: [...minutes].sort(byNumber),
      });
    }
  }
  jobs.sort((a, b) => a.days[0] - b.days[0] || a.hours[0] - b.hours[0]);

  const exactCalls = jobs.reduce((n, j) => n + j.days.length * j.hours.length * j.minutes.length, 0);

  let single = null;
  if (jobs.length) {
    const days = new Set(), hours = new Set(), minutes = new Set();
    for (const j of jobs) {
      j.days.forEach((d) => days.add(d));
      j.hours.forEach((h) => hours.add(h));
      j.minutes.forEach((m) => minutes.add(m));
    }
    single = {
      days: [...days].sort(byNumber),
      hours: [...hours].sort(byNumber),
      minutes: [...minutes].sort(byNumber),
    };
  }
  const singleCalls = single ? single.days.length * single.hours.length * single.minutes.length : 0;

  return { offsets, jobs, single, exactCalls, singleCalls };
}

module.exports = { buildPlan, occurrences, DAY_NAMES };
