const { Pool, types } = require('pg');
const config = require('./config');

// DATE columns are returned as "YYYY-MM-DD" strings (not Date objects).
types.setTypeParser(1082, (value) => value);

let pool;

function getPool() {
  if (pool) return pool;
  const connectionString = config.databaseUrl;
  if (!connectionString) {
    throw new Error('Missing DATABASE_URL (or POSTGRES_URL).');
  }
  const isLocal = /localhost|127\.0\.0\.1/.test(connectionString);
  pool = new Pool({
    connectionString,
    ssl: isLocal ? false : { rejectUnauthorized: false },
    // Serverless: one connection per function instance is enough.
    max: 1,
    idleTimeoutMillis: 10000,
    connectionTimeoutMillis: 8000,
  });
  return pool;
}

async function query(text, params) {
  const result = await getPool().query(text, params);
  return result.rows;
}

function getActiveReminders() {
  return query(`
    SELECT id, guild_id, channel_id, user_id, role_id, message, weekday, run_date,
           reminder_time, timezone, last_sent_date, kind
    FROM reminders
    WHERE is_active = TRUE
  `);
}

function addReminder(r) {
  return query(
    `INSERT INTO reminders
       (guild_id, channel_id, user_id, role_id, message, weekday, run_date, reminder_time, timezone, kind, created_by_user_id, source_key)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
     RETURNING id`,
    [
      r.guild_id, r.channel_id, r.user_id, r.role_id, r.message,
      r.weekday, r.run_date || null, r.time, r.timezone, r.kind || 'reminder', r.created_by_user_id || null, r.source_key || null,
    ],
  );
}

// Idempotent insertion for reminders generated from external articles.
async function addAutomatedReminder(reminder) {
  const rows = await query(
    `INSERT INTO reminders
       (guild_id, channel_id, role_id, message, weekday, run_date, reminder_time, timezone, kind, source_key)
     SELECT
       $1::varchar(30), $2::varchar(30), $3::varchar(30), $4::text,
       NULL, $5::date, $6::char(5), 'UTC', $7::varchar(20), $8::varchar(160)
     WHERE NOT EXISTS (
       SELECT 1 FROM reminders
       WHERE guild_id = $1::varchar(30)
         AND channel_id = $2::varchar(30)
         AND kind = $7::varchar(20)
         AND run_date = $5::date
         AND reminder_time = $6::char(5)
         AND is_active = TRUE
     )
     ON CONFLICT (source_key) WHERE source_key IS NOT NULL DO NOTHING
     RETURNING id`,
    [reminder.guild_id, reminder.channel_id, reminder.role_id || null, reminder.message, reminder.run_date,
      reminder.time, reminder.kind, reminder.source_key],
  );
  return rows;
}


function hasReminderSourceKey(sourceKey) {
  return query(`SELECT 1 FROM reminders WHERE source_key = $1 LIMIT 1`, [String(sourceKey)])
    .then((rows) => rows.length > 0);
}

function listReminders(guildId) {
  return query(
    `SELECT id, guild_id, channel_id, user_id, role_id, message, weekday, run_date, reminder_time,
            timezone, kind, created_at
     FROM reminders
     WHERE guild_id = $1 AND is_active = TRUE
     ORDER BY weekday, reminder_time`,
    [guildId],
  );
}

async function deleteReminder(id, guildId) {
  const rows = await query(
    `DELETE FROM reminders WHERE id = $1 AND guild_id = $2 RETURNING id`,
    [id, guildId],
  );
  return rows.length;
}

function getReminder(id, guildId) {
  return query(
    `SELECT id, channel_id, created_by_user_id, weekday, run_date, reminder_time, timezone, kind, is_active
     FROM reminders
     WHERE id = $1 AND guild_id = $2`,
    [id, guildId],
  );
}

// Changes a maintenance schedule: always the UTC time, and for a one-time
// schedule optionally its date (run_date + weekday). last_sent_date is cleared
// so the new moment can still fire if it was already sent earlier today.
async function updateMaintenanceTime(id, guildId, time, { run_date = null, weekday = null } = {}) {
  const rows = await query(
    `UPDATE reminders
        SET reminder_time = $3,
            run_date = COALESCE($4::date, run_date),
            weekday = COALESCE($5::smallint, weekday),
            timezone = 'UTC',
            last_sent_date = NULL
      WHERE id = $1 AND guild_id = $2 AND kind = 'maintenance' AND is_active = TRUE
      RETURNING id`,
    [id, guildId, time, run_date, weekday],
  );
  return rows.length;
}

// Switch a reminder off (a one-time reminder after it was sent or missed).
async function deactivateReminder(id) {
  await query(`UPDATE reminders SET is_active = FALSE WHERE id = $1`, [id]);
}

// Remove a reminder row for good (used for one-time maintenance schedules
// once they were sent, or can no longer be sent).
async function removeReminder(id) {
  const rows = await query(`DELETE FROM reminders WHERE id = $1 RETURNING id`, [id]);
  return rows.length;
}

// Atomically "claim" a reminder for a local date. Returns true only for the
// invocation that wins, so two overlapping cron calls can never both send.
async function claimReminder(id, localDate) {
  const rows = await query(
    `UPDATE reminders
        SET last_sent_date = $2
      WHERE id = $1 AND last_sent_date IS DISTINCT FROM $2::date
      RETURNING id`,
    [id, localDate],
  );
  return rows.length > 0;
}

// Undo a claim when sending failed, so the next cron call can retry.
async function releaseClaim(id, previousDate) {
  await query(`UPDATE reminders SET last_sent_date = $2 WHERE id = $1`, [
    id,
    previousDate || null,
  ]);
}

// Check the article ledger before downloading the full article body.
async function hasDeveloperNoteBeenProcessed(articleId) {
  const rows = await query(`SELECT 1 FROM developer_note_posts WHERE article_id = $1 LIMIT 1`, [String(articleId)]);
  return rows.length > 0;
}

// Atomically reserve a Developer Note ID so overlapping cron runs cannot post duplicates.
async function claimDeveloperNote(articleId) {
  const rows = await query(
    `INSERT INTO developer_note_posts (article_id, status) VALUES ($1, 'sending')
     ON CONFLICT (article_id) DO NOTHING RETURNING article_id`,
    [String(articleId)],
  );
  return rows.length > 0;
}

async function markDeveloperNoteSent(articleId) {
  await query(`UPDATE developer_note_posts SET status = 'sent', sent_at = NOW() WHERE article_id = $1`, [String(articleId)]);
}

async function releaseDeveloperNoteClaim(articleId) {
  await query(`DELETE FROM developer_note_posts WHERE article_id = $1 AND status = 'sending'`, [String(articleId)]);
}

// Separate namespace/table: menuSeq=7 article IDs must not collide with menuSeq=3.
async function hasSpecialLivestreamBeenProcessed(articleId) {
  const rows = await query(`SELECT 1 FROM special_livestream_posts WHERE article_id = $1 LIMIT 1`, [String(articleId)]);
  return rows.length > 0;
}

async function claimSpecialLivestream(articleId) {
  const rows = await query(
    `INSERT INTO special_livestream_posts (article_id, status) VALUES ($1, 'sending')
     ON CONFLICT (article_id) DO NOTHING RETURNING article_id`,
    [String(articleId)],
  );
  return rows.length > 0;
}
async function markSpecialLivestreamSent(articleId) {
  await query(`UPDATE special_livestream_posts SET status = 'sent', sent_at = NOW() WHERE article_id = $1`, [String(articleId)]);
}
async function releaseSpecialLivestreamClaim(articleId) {
  await query(`DELETE FROM special_livestream_posts WHERE article_id = $1 AND status = 'sending'`, [String(articleId)]);
}


// Separate ledger for Notices maintenance articles (menuSeq=2).
async function hasMaintenanceUpdateBeenProcessed(articleId) {
  const rows = await query(`SELECT 1 FROM maintenance_update_posts WHERE article_id = $1 LIMIT 1`, [String(articleId)]);
  return rows.length > 0;
}
async function claimMaintenanceUpdate(articleId) {
  const rows = await query(
    `INSERT INTO maintenance_update_posts (article_id, status)
     VALUES ($1, 'sending')
     ON CONFLICT (article_id) DO NOTHING RETURNING article_id`,
    [String(articleId)],
  );
  return rows.length > 0;
}
async function markMaintenanceUpdateSent(articleId) {
  await query(`UPDATE maintenance_update_posts SET status = 'sent', sent_at = NOW() WHERE article_id = $1`, [String(articleId)]);
}
async function releaseMaintenanceUpdateClaim(articleId) {
  await query(`DELETE FROM maintenance_update_posts WHERE article_id = $1 AND status = 'sending'`, [String(articleId)]);
}

module.exports = {
  getActiveReminders,
  addReminder,
  addAutomatedReminder,
  hasReminderSourceKey,
  listReminders,
  deleteReminder,
  getReminder,
  updateMaintenanceTime,
  deactivateReminder,
  removeReminder,
  claimReminder,
  releaseClaim,
  hasDeveloperNoteBeenProcessed,
  claimDeveloperNote,
  markDeveloperNoteSent,
  releaseDeveloperNoteClaim,
  hasMaintenanceUpdateBeenProcessed,
  claimMaintenanceUpdate,
  markMaintenanceUpdateSent,
  releaseMaintenanceUpdateClaim,
  hasSpecialLivestreamBeenProcessed,
  claimSpecialLivestream,
  markSpecialLivestreamSent,
  releaseSpecialLivestreamClaim,
};
