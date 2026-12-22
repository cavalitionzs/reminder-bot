// Prints the minimal cron-job.org schedule for the reminders currently in the
// database, so /api/cron is not called every minute.
//   npm run cron-plan
// Re-run it whenever you add or delete reminders.
require('dotenv').config();
const { DateTime } = require('luxon');
const { getActiveReminders } = require('../lib/db');
const { buildPlan, DAY_NAMES } = require('../lib/cronplan');
const config = require('../lib/config');

const WEEK_CALLS = 7 * 24 * 60; // calls per week when running every minute
const list = (a) => a.join(', ');
const names = (days) => list(days.map((d) => DAY_NAMES[d]));
const pad = (n) => String(n).padStart(2, '0');

(async () => {
  const windowMinutes = config.catchupMinutes;
  const reminders = await getActiveReminders();
  const plan = buildPlan(reminders, DateTime.utc(), windowMinutes);

  console.log(`Active reminders: ${reminders.length}   (CATCHUP_MINUTES = ${windowMinutes})`);
  if (!plan.jobs.length) {
    console.log('Nothing is scheduled to fire in the next 7 days, so the cron does not need to run.');
    return;
  }

  console.log('\nSet the cron-job.org job(s) to the timezone UTC, method GET, with the same URL and');
  console.log('Authorization header as before. Choose ONE of the two options:\n');

  console.log(`OPTION A  exact: ${plan.jobs.length} job(s), ${plan.exactCalls} calls/week`);
  plan.jobs.forEach((j, i) => {
    console.log(`  Job ${i + 1}:  days = ${names(j.days)}`);
    console.log(`          hours = ${list(j.hours)}   minutes = ${list(j.minutes.map(pad))}`);
  });

  const s = plan.single;
  console.log(`\nOPTION B  simple: 1 job, ${plan.singleCalls} calls/week (a few harmless extra calls)`);
  console.log(`  Job 1:  days = ${names(s.days)}`);
  console.log(`          hours = ${list(s.hours)}   minutes = ${list(s.minutes.map(pad))}`);

  const saved = (100 * (1 - plan.exactCalls / WEEK_CALLS)).toFixed(1);
  console.log(`\nEvery-minute schedule: ${WEEK_CALLS} calls/week. Option A: ${saved}% fewer.`);
  console.log('Each reminder gets a call at its exact minute plus a backup call a few minutes later.');
  console.log('Re-run this after adding/deleting reminders (and after a daylight-saving change');
  console.log('for reminders in a non-UTC timezone). A reminder with no call near its time is NOT sent.');
})()
  .catch((e) => {
    console.error('Failed:', e.message);
    process.exitCode = 1;
  })
  .finally(() => setTimeout(() => process.exit(), 50));
