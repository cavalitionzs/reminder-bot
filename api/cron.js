const crypto = require('crypto');
const config = require('../lib/config');
const { DateTime } = require('luxon');
const {
  getActiveReminders,
  addAutomatedReminder,
  claimReminder,
  releaseClaim,
  deactivateReminder,
  removeReminder,
  hasDeveloperNoteBeenProcessed,
  claimDeveloperNote,
  markDeveloperNoteSent,
  releaseDeveloperNoteClaim,
  hasSpecialLivestreamBeenProcessed,
  claimSpecialLivestream,
  markSpecialLivestreamSent,
  releaseSpecialLivestreamClaim,
  hasMaintenanceUpdateBeenProcessed,
  claimMaintenanceUpdate,
  markMaintenanceUpdateSent,
  releaseMaintenanceUpdateClaim,
} = require('../lib/db');
const { sendChannelMessage } = require('../lib/discord');
const { dueOccurrence, isExpiredOnce } = require('../lib/schedule');
const { buildAnnouncementPayload } = require('../lib/announce');
const { findLatestDeveloperNote, getDeveloperNoteDetail } = require('../lib/developer_note');
const { findLatestSpecialLivestream, getSpecialLivestreamDetail } = require('../lib/special_livestream');
const { findLatestMaintenanceUpdate, getMaintenanceUpdateDetail } = require('../lib/maintenance_update');
const maintenance = require('../lib/maintenance');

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
  const secret = config.cronSecret;
  if (!secret) return send(500, { error: 'CRON_SECRET is not configured' });
  if (!safeEqual(getProvidedSecret(req), secret)) {
    return send(401, { error: 'Unauthorized' });
  }

  const windowMinutes = config.catchupMinutes;
  const nowUtc = DateTime.utc();
  const result = {
    checked: 0, sent: [], skipped: 0, expired: [], deleted: [], errors: [],
    developerNote: 'not-checked', specialLivestream: 'not-checked', maintenanceUpdate: 'not-checked', maintenanceSchedule: 'not-checked',
    livestreamReminders: [],
  };

  try {
    // Automatically publish a newly discovered Maintenance article from Notices (menuSeq=2).
    const maintenanceUpdateChannel = config.announcementChannelId;
    if (maintenanceUpdateChannel && !config.getBoolean('DISABLE_AUTO_MAINTENANCE_UPDATE')) {
      try {
        const latestArticle = await findLatestMaintenanceUpdate();
        if (await hasMaintenanceUpdateBeenProcessed(latestArticle.id)) {
          result.maintenanceUpdate = 'already-posted';
        } else {
          const update = await getMaintenanceUpdateDetail(latestArticle);
          const claimed = await claimMaintenanceUpdate(update.id);
          if (!claimed) {
            result.maintenanceUpdate = 'already-posted';
          } else {
            // Match the compact, line-by-line layout used by the Developer Note
            // embed. Netmarble's article HTML often contains repeated paragraph
            // breaks; collapse those so Discord does not render large vertical gaps.
            const contentLines = String(update.content || '')
              .replace(/\r\n?/g, '\n')
              .split('\n')
              .map((line) => line.replace(/[\t ]+/g, ' ').trim())
              .filter(Boolean);
            if (contentLines[0] && /^greetings?,\s*star guardians[.!]?$/i.test(contentLines[0])) {
              contentLines.shift();
            }
            const body = contentLines.join('\n');
            const intro = `🌟 Greetings, Star Guardians!\n\nA new Maintenance Update has arrived.\n📅 ${update.date}`;
            const descriptionLimit = 4096;
            const availableBodyLength = Math.max(0, descriptionLimit - intro.length - 2);
            const compactBody = body.length > availableBodyLength
              ? `${body.slice(0, Math.max(0, availableBodyLength - 1)).trimEnd()}…`
              : body;
            const embed = {
              title: String(update.title || 'Maintenance Schedule').slice(0, 256),
              url: update.url,
              description: `${intro}\n\n${compactBody}`,
              color: 0x0077be,
              footer: { text: `The Seven Deadly Sins: Origin · Maintenance Update · Article #${update.id}` },
            };
            try {
              await sendChannelMessage(maintenanceUpdateChannel, {
                // @everyone must be in message content (not only inside the embed)
                // and explicitly allowed so Discord generates a real notification.
                content: '@everyone',
                embeds: [embed],
                allowed_mentions: { parse: ['everyone'] },
              });
              await markMaintenanceUpdateSent(update.id);
              result.maintenanceUpdate = `posted:${update.id}`;
            } catch (sendError) {
              await releaseMaintenanceUpdateClaim(update.id).catch(() => {});
              throw sendError;
            }
          }
        }
      } catch (error) {
        result.maintenanceUpdate = 'error';
        result.errors.push({ task: 'maintenance-update', error: error.message });
        console.error('Automatic Maintenance Update check failed:', error.message);
      }
    } else {
      result.maintenanceUpdate = 'skipped-no-channel';
    }


    // Automatically discover maintenance notices and create the same two
    // reminders as /find schedule: immediate schedule info + maintenance finish.
    const maintenanceChannel = config.announcementChannelId;
    if (maintenanceChannel && config.guildId && !config.getBoolean('DISABLE_AUTO_FIND_SCHEDULE')) {
      try {
        const found = await maintenance.findSchedule();
        if (!found.found) {
          result.maintenanceSchedule = 'no-schedule-found';
        } else {
          const { item } = found;
          const finishMoment = maintenance.momentFromItem(item);
          const finishAt = DateTime.fromISO(`${finishMoment.date}T${finishMoment.time}:00`, { zone: 'utc' });
          if (!finishAt.isValid || finishAt <= nowUtc) {
            result.maintenanceSchedule = 'schedule-already-ended';
          } else {
            const finishKey = `maintenance:${item.article_id}:finish:${finishMoment.date}T${finishMoment.time}`;
            const finishReminder = await addAutomatedReminder({
              guild_id: config.guildId,
              channel_id: maintenanceChannel,
              role_id: config.guildId,
              run_date: finishMoment.date,
              time: finishMoment.time,
              kind: 'maintenance',
              source_key: finishKey,
              message: maintenance.buildFinishAnnouncement(item),
            });

            const infoMoment = maintenance.momentNextMinute(nowUtc.toMillis());
            const infoReminder = await addAutomatedReminder({
              guild_id: config.guildId,
              channel_id: maintenanceChannel,
              role_id: config.guildId,
              run_date: infoMoment.date,
              time: infoMoment.time,
              kind: 'maintenance_info',
              source_key: `maintenance:${item.article_id}:info`,
              message: maintenance.buildInfoAnnouncement(item),
            });
            result.maintenanceSchedule = finishReminder.length || infoReminder.length
              ? `scheduled:${item.article_id}`
              : `already-scheduled:${item.article_id}`;
          }
        }
      } catch (error) {
        result.maintenanceSchedule = 'error';
        result.errors.push({ task: 'maintenance-schedule', error: error.message });
        console.error('Automatic maintenance schedule check failed:', error.message);
      }
    } else {
      result.maintenanceSchedule = 'skipped-no-channel-or-guild';
    }

    // Automatically publish a newly discovered Developer Note. The cron endpoint
    // already runs on the project's external schedule; the DB claim prevents duplicates.
    const developerNoteChannel = config.developerNoteChannelId;
    if (developerNoteChannel && !config.getBoolean('DISABLE_AUTO_DEVELOPER_NOTE')) {
      let note;
      try {
        const latestArticle = await findLatestDeveloperNote();
        if (await hasDeveloperNoteBeenProcessed(latestArticle.id)) {
          result.developerNote = 'already-posted';
        } else {
          note = await getDeveloperNoteDetail(latestArticle);
          const claimed = await claimDeveloperNote(note.id);
          if (!claimed) {
            result.developerNote = 'already-posted';
          } else {
            const highlights = Array.isArray(note.highlights) ? note.highlights.slice(0, 7) : [];
            const gifts = Array.isArray(note.gifts) ? note.gifts.slice(0, 8) : [];
            const fields = [];
            if (highlights.length) {
              fields.push({
                name: '✨ Developer Note Highlights',
                value: highlights.map((item) => `✦ ${item}`).join('\n').slice(0, 1024),
                inline: false,
              });
            }
            if (gifts.length) {
              fields.push({
                name: '🎁 Special Gifts',
                value: gifts.map((item) => `• ${item}`).join('\n').slice(0, 1024),
                inline: false,
              });
            }
            fields.push({
              name: '🔗 Read the full Developer Note',
              value: `[Open Developer Note #${String(note.id)}](${note.url})`,
              inline: false,
            });
            const embed = {
              title: String(note.title || 'Developer Note').slice(0, 256),
              url: note.url,
              description: `🌟 **Greetings, Star Guardians!**\n\nA new Developer Note has arrived.\n📅 ${note.date}`,
              color: 0x2b8ac6,
              footer: { text: 'The Seven Deadly Sins: Origin · Developer Note' },
            };
            if (fields.length) embed.fields = fields;
            try {
              await sendChannelMessage(developerNoteChannel, {
                embeds: [embed],
                allowed_mentions: { parse: [] },
              });
              await markDeveloperNoteSent(note.id);
              result.developerNote = `posted:${note.id}`;
            } catch (sendError) {
              await releaseDeveloperNoteClaim(note.id).catch(() => {});
              throw sendError;
            }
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

    // Automatically publish the newest Version *.* Special Livestream from menuSeq=7.
    const livestreamChannel = config.newsChannelId;
    if (livestreamChannel && !config.getBoolean('DISABLE_AUTO_SPECIAL_LIVESTREAM')) {
      let livestream;
      try {
        const latestArticle = await findLatestSpecialLivestream();
        const alreadyPosted = await hasSpecialLivestreamBeenProcessed(latestArticle.id);
        // Detail is still read for already-announced articles so deployments can
        // backfill missing automatic reminders without reposting the announcement.
        livestream = await getSpecialLivestreamDetail(latestArticle);

          // Create one-time UTC reminders for each published livestream date/time.
          // source_key is unique in PostgreSQL, so repeated cron runs are harmless.
          if (config.guildId && livestreamChannel) {
            for (const slot of livestream.schedule || []) {
              const scheduledAt = DateTime.fromISO(slot.scheduledAt, { zone: 'utc' });
              if (!scheduledAt.isValid || scheduledAt <= nowUtc) continue;
              const sourceKey = `special-livestream:${livestream.id}:${slot.runDate}T${slot.time}`;
              const created = await addAutomatedReminder({
                guild_id: config.guildId,
                channel_id: livestreamChannel,
                run_date: slot.runDate,
                time: slot.time,
                kind: 'auto_livestream',
                source_key: sourceKey,
                message: `🔴 **${livestream.title}**\nOfficial Livestream Schedule\n${slot.sourceText}\n\n🔗 ${livestream.url}`,
              });
              if (created.length) result.livestreamReminders.push(String(created[0].id));
            }
          } else if ((livestream.schedule || []).length) {
            result.errors.push({
              task: 'livestream-reminder',
              error: 'GUILD_ID is required to save automatic livestream reminders.',
            });
          }

        if (alreadyPosted) {
          result.specialLivestream = 'already-posted';
        } else {
          const claimed = await claimSpecialLivestream(livestream.id);
          if (!claimed) {
            result.specialLivestream = 'already-posted';
          } else {
            const fields = [];
            const sectionIcons = {
              'official livestream schedule': '🗓️',
              'key highlights': '✨',
              'special livestream guests': '🎤',
              'special gifts': '🎁',
            };
            for (const section of (livestream.sections || []).slice(0, 5)) {
              const icon = sectionIcons[String(section.title || '').toLowerCase()] || '✦';
              const value = (section.items || []).map((item) => `• ${item}`).join('\n').slice(0, 1024);
              if (value) fields.push({ name: `${icon} ${section.title}`.slice(0, 256), value, inline: false });
            }
            fields.push({
              name: '🔗 Read the full Special Livestream Details',
              value: `[Open Special Livestream #${String(livestream.id)}](${livestream.url})`,
              inline: false,
            });
            const embed = {
              title: String(livestream.title || 'Version Special Livestream').slice(0, 256),
              url: livestream.url,
              description: `🌟 **Greetings, Star Guardians!**\n\nA new Special Livestream announcement has arrived.\n📅 ${livestream.date}`,
              color: 0x2b8ac6,
              footer: { text: 'The Seven Deadly Sins: Origin · Special Livestream' },
              fields,
            };
            try {
              await sendChannelMessage(livestreamChannel, { embeds: [embed], allowed_mentions: { parse: [] } });
              await markSpecialLivestreamSent(livestream.id);
              result.specialLivestream = `posted:${livestream.id}`;
            } catch (sendError) {
              await releaseSpecialLivestreamClaim(livestream.id).catch(() => {});
              throw sendError;
            }
          }
        }
      } catch (error) {
        result.specialLivestream = 'error';
        result.errors.push({ task: 'special-livestream', error: error.message });
        console.error('Automatic Special Livestream check failed:', error.message);
      }
    } else {
      result.specialLivestream = 'skipped-no-channel';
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
