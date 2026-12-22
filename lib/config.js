/**
 * Centralised environment configuration.
 * Values are read lazily so tests can override process.env before each run.
 */
const DEFAULT_TIMEZONE = 'Asia/Jakarta';
const DEFAULT_CATCHUP_MINUTES = 5;

function getString(name, fallback = '') {
  const value = process.env[name];
  return value == null || value === '' ? fallback : String(value).trim();
}

function getBoolean(name, fallback = false) {
  const value = getString(name, fallback ? 'true' : 'false').toLowerCase();
  return value === 'true' || value === '1' || value === 'yes';
}

function getNumber(name, fallback) {
  const value = Number(getString(name));
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

module.exports = {
  getString,
  getBoolean,
  getNumber,
  get discordToken() { return getString('DISCORD_TOKEN'); },
  get discordPublicKey() { return getString('DISCORD_PUBLIC_KEY'); },
  get clientId() { return getString('CLIENT_ID'); },
  get guildId() { return getString('GUILD_ID'); },
  get adminUserId() { return getString('ADMIN_USER_ID'); },
  get viceRoleId() { return getString('VICE_ROLE_ID'); },
  get announcementChannelId() { return getString('ANNOUNCEMENT_CHANNEL_ID'); },
  get selfPromoteChannelId() { return getString('SELF_PROMOTE_CHANNEL_ID'); },
  get bossScheduleChannelId() { return getString('BOSS_SCHEDULE_CHANNEL_ID'); },
  get serverResetChannelId() { return getString('SERVER_RESET_CHANNEL_ID'); },
  get newsChannelId() { return getString('NEWS_CHANNEL_ID'); },
  get developerNoteChannelId() { return getString('DEVELOPER_NOTE_CHANNEL_ID', getString('ANNOUNCEMENT_CHANNEL_ID')); },
  get databaseUrl() { return getString('DATABASE_URL', getString('POSTGRES_URL')); },
  get cronSecret() { return getString('CRON_SECRET'); },
  get catchupMinutes() { return getNumber('CATCHUP_MINUTES', DEFAULT_CATCHUP_MINUTES); },
  get defaultTimezone() { return getString('DEFAULT_TIMEZONE', DEFAULT_TIMEZONE); },
  get maintenanceRemindAt() { return getString('MAINTENANCE_REMIND_AT', 'end').toLowerCase(); },
  get detailUrlTemplate() { return getString('DETAIL_URL_TEMPLATE'); },
  get isVercel() { return getBoolean('VERCEL'); },
};
