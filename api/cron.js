const crypto = require('crypto');
const { DateTime } = require('luxon');
const {
  getActiveReminders,
  claimReminder,
  releaseClaim,
  deactivateReminder,
  removeReminder,
  claimDeveloperNote,
  markDeveloperNoteSent,
  releaseDeveloperNoteClaim,
} = require('../lib/db');
const { sendChannelMessage } = require('../lib/discord');
const { dueOccurrence, isExpiredOnce } = require('../lib/schedule');
const { buildAnnouncementPayload } = require('../lib/announce');
const { findDeveloperNote } = require('../lib/developer_note');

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
  const result = { checked: 0, sent: [], skipped: 0, expired: [], deleted: [], errors: [], developerNote: 'not-checked' };

  try {
    // Automatically publish a newly discovered Developer Note. The cron endpoint
    // already runs on the project's external schedule; the DB claim prevents duplicates.
    const developerNoteChannel = process.env.DEVELOPER_NOTE_CHANNEL_ID || process.env.ANNOUNCEMENT_CHANNEL_ID;
    if (developerNoteChannel && process.env.DISABLE_AUTO_DEVELOPER_NOTE !== 'true') {
      let note;
      try {
        note = await findDeveloperNote();
        const claimed = await claimDeveloperNote(note.id);
        if (!claimed) {
          result.developerNote = 'already-posted';
        } else {
          const compact = String(note.content || '')
            .replace(/\r/g, '')
            .split('\n')
            .map((line) => line.replace(/[ \t]+/g, ' ').trim())
            .filter(Boolean)
            .join('\n');
          const body = compact.length > 3600 ? `${compact.slice(0, 3590)}…` : compact;
          const description = `📅 ${note.date}\n\n${body || '_No readable article text was returned._'}`;
          try {
            await sendChannelMessage(developerNoteChannel, {
              embeds: [{
                title: note.title.slice(0, 256),
                url: note.url,
                description: description.slice(0, 4096),
                color: 0x2b8ac6,
                footer: { text: 'The Seven Deadly Sins: Origin · Developer Note' },
              }],
              allowed_mentions: { parse: [] },
            });
            await markDeveloperNoteSent(note.id);
            result.developerNote = `posted:${note.id}`;
          } catch (sendError) {
            await releaseDeveloperNoteClaim(note.id).catch(() => {});
            throw sendError;
          }
        }
      } catch (error) {
        result.developerNote = 'error';
        result.errors.push({ task: 'developer-note', error: error.message });
        console.error('Automatic Developer Note check failed:', error.message);
      }
    } else {
      result.developerNote = 'skipped-no-channel';
    }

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
        // Mention on its own line, then the text + time inside a coloured embed.
        await sendChannelMessage(reminder.channel_id, buildAnnouncementPayload(reminder, ts));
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
