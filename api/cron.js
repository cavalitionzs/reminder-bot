const crypto = require('crypto');
const { DateTime } = require('luxon');
const {
  getActiveReminders,
  claimReminder,
  releaseClaim,
  deactivateReminder,
  removeReminder,
} = require('../lib/db');
const { sendChannelMessage } = require('../lib/discord');
const { dueOccurrence, isExpiredOnce } = require('../lib/schedule');

function safeEqual(a, b) {
  // Hash first so both buffers have equal length for timingSafeEqual.
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

// Maintenance schedules and self-promotion announcements are created by commands
// and are removed once they are done.
const isManagedKind = (kind) => /^(maintenance|promo)/.test(String(kind || ''));

// A one-time reminder is finished (sent, or missed for good). Maintenance
// schedules are deleted from the database; regular one-time reminders are
// only switched off. Falls back to switching off if the delete fails.
// Returns true when the row was deleted.
async function finishOneTime(reminder) {
  if (isManagedKind(reminder.kind)) {
    try {
      await removeReminder(reminder.id);
      return true;
    } catch (error) {
      console.error(`Could not delete reminder #${reminder.id}:`, error.message);
    }
  }
  await deactivateReminder(reminder.id).catch(() => {});
  return false;
}

function getProvidedSecret(req) {
  const auth = req.headers.authorization || '';
  if (auth.toLowerCase().startsWith('bearer ')) return auth.slice(7).trim();
  if (req.headers['x-cron-secret']) return String(req.headers['x-cron-secret']);
  try {
    const url = new URL(req.url, 'http://localhost');
    return url.searchParams.get('secret') || '';
  } catch {
    return '';
  }
}

module.exports = async (req, res) => {
  const send = (status, body) => {
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(body));
  };

  if (req.method !== 'GET' && req.method !== 'POST') {
    return send(405, { error: 'Method Not Allowed' });
  }

  // Fail closed: without a configured secret nobody may trigger sends.
  const secret = process.env.CRON_SECRET;
  if (!secret) return send(500, { error: 'CRON_SECRET is not configured' });
  if (!safeEqual(getProvidedSecret(req), secret)) {
    return send(401, { error: 'Unauthorized' });
  }

  const windowMinutes = Math.max(1, Number(process.env.CATCHUP_MINUTES) || 5);
  const nowUtc = DateTime.utc();
  const result = { checked: 0, sent: [], skipped: 0, expired: [], deleted: [], errors: [] };

  try {
    const reminders = await getActiveReminders();
    result.checked = reminders.length;

    for (const reminder of reminders) {
      const due = dueOccurrence(reminder, nowUtc, windowMinutes);
      if (!due) {
        // A one-time reminder that was missed can never fire again: switch it off.
        if (isExpiredOnce(reminder, nowUtc, windowMinutes)) {
          if (await finishOneTime(reminder)) result.deleted.push(reminder.id);
          result.expired.push(reminder.id);
        }
        continue;
      }

      const previous = reminder.last_sent_date
        ? String(reminder.last_sent_date).slice(0, 10)
        : null;
      if (previous === due.localDate) {
        result.skipped++;
        continue;
      }

      // Win the claim first; only the winner sends (prevents duplicates).
      const claimed = await claimReminder(reminder.id, due.localDate);
      if (!claimed) {
        result.skipped++;
        continue;
      }

      try {
        const ts = Math.floor(due.scheduled.toSeconds());
        const base = `${reminder.message}\n🕒 <t:${ts}:F> (<t:${ts}:R>)`;
        const mentions = [];
        // The @everyone "role" has the same id as the server. A <@&id> mention
        // of it does not ping anyone; it must be sent as @everyone.
        const everyone =
          Boolean(reminder.role_id) && String(reminder.role_id) === String(reminder.guild_id);
        if (reminder.role_id) mentions.push(everyone ? '@everyone' : `<@&${reminder.role_id}>`);
        if (reminder.user_id) mentions.push(`<@${reminder.user_id}>`);
        // Maintenance / promo announcements: the mention sits on its own line, then a blank
        // line before the text. Other reminders keep "mention text" on one line.
        const separator = isManagedKind(reminder.kind) ? '\n\n' : ' ';
        const content = mentions.length ? `${mentions.join(' ')}${separator}${base}` : base;

        await sendChannelMessage(reminder.channel_id, {
          content,
          allowed_mentions: {
            parse: everyone ? ['everyone'] : [],
            roles: reminder.role_id && !everyone ? [reminder.role_id] : [],
            users: reminder.user_id ? [reminder.user_id] : [],
          },
        });
        result.sent.push(reminder.id);
        // One-time: done. A maintenance schedule is deleted from the database now
        // that its message is in Discord (never before: a failed send is retried).
        if (reminder.run_date && (await finishOneTime(reminder))) result.deleted.push(reminder.id);
        console.log(`Sent reminder #${reminder.id} for ${due.scheduled.toISO()}`);
      } catch (error) {
        console.error(`Could not send reminder #${reminder.id}:`, error.message);
        result.errors.push({ id: reminder.id, error: error.message });
        // Give the claim back so the next cron call (within the window) retries.
        await releaseClaim(reminder.id, previous).catch(() => {});
      }
    }

    return send(200, result);
  } catch (error) {
    console.error('Cron run failed:', error);
    return send(500, { error: 'Cron run failed', detail: error.message });
  }
};
