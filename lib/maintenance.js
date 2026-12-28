const checker = require('./maintenance_checker');
const config = require('./config');

const LOOKUP_TIMEOUT_MS = 45000; // must stay below maxDuration in vercel.json

// Maintenance announcement channel, configured through the environment.
const ANNOUNCEMENT_CHANNEL_ID = config.announcementChannelId;
// Discord allows 2000 characters per message. The cron job adds the
// "@everyone " prefix and a timestamp line (~60 chars), so keep a margin.
const MAX_ANNOUNCEMENT_LENGTH = 1800;

// When the announcement is sent: at the END of the maintenance window
// (default, same as the rest of this bot) or at its START.
// Set MAINTENANCE_REMIND_AT=start to change it.
const getRemindAt = () =>
  config.maintenanceRemindAt === 'start' ? 'start' : 'end';

const pad2 = (n) => String(n).padStart(2, '0');

/** { date: "2026-11-19", time: "09:00" } (UTC) for the start or end of a schedule item. */
function momentFromItem(item, mode = getRemindAt()) {
  const d = new Date(mode === 'start' ? item.start_utc : item.end_utc);
  return {
    date: `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`,
    time: `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`,
  };
}

/** "2026-11-19 01:00 - 09:00 UTC" (adds the end date when it is another day). */
function describeWindow(item) {
  const a = momentFromItem(item, 'start');
  const b = momentFromItem(item, 'end');
  return `${a.date} ${a.time} - ${b.date === a.date ? '' : `${b.date} `}${b.time} UTC`;
}

/**
 * Text of the announcement: a bold header (the notice title) followed by the
 * notice content, starting at its first "✦" section (✦ Maintenance Schedule,
 * ✦ Maintenance Compensation, ...). Cut to fit one Discord message.
 */
function buildAnnouncement(item, maxLength = MAX_ANNOUNCEMENT_LENGTH) {
  const head = `**${String(item.title || 'Maintenance Schedule').trim()}**`;
  const lines = String(item.content_text || '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const first = lines.findIndex((l) => l.includes('\u2726'));
  let body = (first >= 0 ? lines.slice(first) : lines).join('\n');
  if (!body) body = `\u2726 Maintenance Schedule\n- ${describeWindow(item)}`; // article text unavailable

  let message = `${head}\n\n${body}`;
  if (message.length > maxLength) {
    const cut = message.slice(0, maxLength - 2);
    const nl = cut.lastIndexOf('\n');
    message = `${(nl > head.length ? cut.slice(0, nl) : cut).trimEnd()}\n\u2026`;
  }
  return message;
}

/** "2026-11-19T09:00:00.000Z" -> "09:00 UTC" */
function formatUtcHour(iso) {
  const d = new Date(iso);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm} UTC`;
}

/**
 * Normalise a user-typed UTC time to "HH:mm", or null if invalid.
 * Accepts "9:00", "09:00", "09:00 UTC" (what /find schedule prints) and a
 * full ISO string such as "2026-11-19T09:00:00.000Z".
 */
function parseUtcTime(input) {
  const s = String(input || '').trim();
  const m =
    s.match(/^(\d{1,2}):(\d{2})\s*(?:utc|z)?$/i) ||
    s.match(/^\d{4}-\d{2}-\d{2}T(\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?Z$/i);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

/**
 * Look up the relevant "Maintenance Schedule" article (ongoing/upcoming,
 * otherwise the latest) using the logic of maintenance_checker.js.
 * Resolves to { found: false } or { found: true, hour: "09:00 UTC", item }.
 * The hour is the END of the maintenance window, same as the checker.
 */
async function findSchedule() {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(
      () => reject(new Error('Timed out while reading the notice site.')),
      LOOKUP_TIMEOUT_MS,
    );
  });
  try {
    const found = await Promise.race([checker.findMaintenanceEnd(false), timeout]);
    if (!found.length) return { found: false };
    const item = found[0];
    return { found: true, hour: formatUtcHour(item.end_utc), item };
  } finally {
    clearTimeout(timer);
  }
}

/** Public page of the notice on the game website (the checker sets item.url). */
function detailUrl(item) {
  if (item.url) return item.url;
  if (item.article_id !== undefined && item.article_id !== null) {
    return `https://7origin.netmarble.com/en/news/2/${item.article_id}`;
  }
  return null;
}

/**
 * The immediate announcement contains ONLY the Maintenance Schedule section.
 * Other article sections (news, new content, events, products, etc.) are not
 * copied into reminders. The article link is retained as an optional source.
 */
function buildInfoAnnouncement(item, maxLength = MAX_ANNOUNCEMENT_LENGTH) {
  const lines = String(item.content_text || '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  const heading = lines.findIndex((line) => /\u2726\s*Maintenance\s+Schedule/i.test(line));
  let scheduleLines = [];
  if (heading >= 0) {
    scheduleLines = [lines[heading]];
    for (let i = heading + 1; i < lines.length && !/^\s*\u2726/.test(lines[i]); i++) {
      scheduleLines.push(lines[i]);
    }
  }
  if (scheduleLines.length <= 1) {
    scheduleLines = ['\u2726 Maintenance Schedule', `- ${describeWindow(item)}`];
  }
  const title = `**${String(item.title || 'Maintenance Schedule').trim()}**`;
  const url = detailUrl(item);
  const footer = url ? `\n\n\ud83d\udd17 Source: <${url}>` : '';
  const base = `\ud83d\udce2 ${title}\n\n${scheduleLines.join('\n')}`;
  const limit = Math.max(100, maxLength - footer.length);
  const trimmed = base.length > limit ? `${base.slice(0, limit - 2).trimEnd()}\n…` : base;
  return `${trimmed}${footer}`;
}

/**
 * Message 2: "the maintenance is over", sent when the maintenance window ends.
 * Header, a short line, and the ✦ Maintenance Compensation section if the notice has one.
 */
function buildFinishAnnouncement(item, maxLength = MAX_ANNOUNCEMENT_LENGTH) {
  const lines = String(item.content_text || '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const start = lines.findIndex((l) => /\u2726\s*Maintenance\s+Compensation/i.test(l));
  let compensation = [];
  if (start >= 0) {
    let end = start + 1;
    while (end < lines.length && !lines[end].includes('\u2726')) end++;
    compensation = lines.slice(start, end);
  }
  const title = String(item.title || 'Maintenance').trim();
  const parts = [
    `\u2705 **Maintenance complete** \u2014 ${title}`,
    '',
    // No time window here: the schedule can be postponed or ended early after this was created.
    'The maintenance has ended. You can log back in now.',
  ];
  if (compensation.length) parts.push('', ...compensation);
  let message = parts.join('\n');
  if (message.length > maxLength) {
    const cut = message.slice(0, maxLength - 2);
    message = `${cut.slice(0, Math.max(cut.lastIndexOf('\n'), 1)).trimEnd()}\n\u2026`;
  }
  return message;
}

/** { date, time } (UTC) of the next full minute, so cron can send it right away. */
function momentNextMinute(nowMs = Date.now()) {
  const d = new Date(Math.floor(nowMs / 60000) * 60000 + 60000);
  return {
    date: `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`,
    time: `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`,
  };
}

module.exports = {
  findSchedule,
  formatUtcHour,
  parseUtcTime,
  ANNOUNCEMENT_CHANNEL_ID,
  getRemindAt,
  momentFromItem,
  describeWindow,
  buildAnnouncement,
  buildInfoAnnouncement,
  detailUrl,
  buildFinishAnnouncement,
  momentNextMinute,
  MAX_ANNOUNCEMENT_LENGTH,
};
