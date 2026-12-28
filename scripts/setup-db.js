require('dotenv').config();
const { Pool } = require('pg');
const config = require('../lib/config');

const url = config.databaseUrl;
if (!url) throw new Error('Set DATABASE_URL in .env');

const pool = new Pool({
  connectionString: url,
  ssl: /localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: false },
});

const sql = `
CREATE TABLE IF NOT EXISTS reminders (
  id BIGSERIAL PRIMARY KEY,
  guild_id VARCHAR(30) NOT NULL,
  channel_id VARCHAR(30) NOT NULL,
  user_id VARCHAR(30),
  role_id VARCHAR(30),
  message TEXT NOT NULL,
  -- 1-7 = weekly on that weekday, NULL = daily (run_date set = one-time)
  weekday SMALLINT CHECK (weekday BETWEEN 1 AND 7),
  reminder_time CHAR(5) NOT NULL
    CHECK (reminder_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  timezone VARCHAR(64) NOT NULL DEFAULT 'Asia/Jakarta',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  last_sent_date DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- For tables created by the older version of this project:
ALTER TABLE reminders ADD COLUMN IF NOT EXISTS role_id VARCHAR(30);

-- Daily reminders store weekday as NULL (also upgrades older tables).
ALTER TABLE reminders ALTER COLUMN weekday DROP NOT NULL;

-- One-time reminders store their date here (NULL = repeating).
ALTER TABLE reminders ADD COLUMN IF NOT EXISTS run_date DATE;

-- 'reminder' = /reminder add, 'maintenance' = /maintenance_schedule
ALTER TABLE reminders ADD COLUMN IF NOT EXISTS kind VARCHAR(20) NOT NULL DEFAULT 'reminder';

-- Original creator, used to authorize creator-only deletion in the designated channel.
ALTER TABLE reminders ADD COLUMN IF NOT EXISTS created_by_user_id VARCHAR(30);

-- Stable source key prevents the same article schedule from being inserted twice.
ALTER TABLE reminders ADD COLUMN IF NOT EXISTS source_key VARCHAR(160);
CREATE UNIQUE INDEX IF NOT EXISTS idx_reminders_source_key ON reminders (source_key) WHERE source_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_reminders_active
  ON reminders (is_active, guild_id, weekday, reminder_time);

-- Prevent automatic Developer Note announcements from being duplicated.
CREATE TABLE IF NOT EXISTS developer_note_posts (
  article_id VARCHAR(40) PRIMARY KEY,
  status VARCHAR(16) NOT NULL DEFAULT 'sending',
  sent_at TIMESTAMPTZ
);

-- Prevent duplicate automatic Version Special Livestream announcements (menuSeq=7).
CREATE TABLE IF NOT EXISTS special_livestream_posts (
  article_id VARCHAR(40) PRIMARY KEY,
  status VARCHAR(16) NOT NULL DEFAULT 'sending',
  sent_at TIMESTAMPTZ
);

-- Prevent duplicate automatic Maintenance Update announcements (Notices, menuSeq=2).
CREATE TABLE IF NOT EXISTS maintenance_update_posts (
  article_id VARCHAR(40) PRIMARY KEY,
  status VARCHAR(16) NOT NULL DEFAULT 'sending',
  sent_at TIMESTAMPTZ
);
`;

pool
  .query(sql)
  .then(() => console.log('Table "reminders" is ready (with role_id, kind, run_date, nullable weekday, and created_by_user_id).'))
  .catch((e) => {
    console.error('Failed:', e.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
