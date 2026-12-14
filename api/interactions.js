const { DateTime, IANAZone } = require('luxon');
const {
  verifySignature,
  getRawBody,
  editOriginalResponse,
} = require('../lib/discord');
const {
  addReminder,
  listReminders,
  deleteReminder,
  getReminder,
  updateMaintenanceTime,
} = require('../lib/db');
const {
  findSchedule,
  parseUtcTime,
  ANNOUNCEMENT_CHANNEL_ID,
  momentFromItem,
  describeWindow,
  buildInfoAnnouncement,
  buildFinishAnnouncement,
  momentNextMinute,
} = require('../lib/maintenance');
const { resolveRecurrence } = require('../lib/schedule');
const { runInBackground } = require('../lib/background');
const { canUse, DENIED_MESSAGE, isAuthorized } = require('../lib/permissions');
const { buildHelpEmbed } = require('../lib/help');
const { buildPromoMessage } = require('../lib/promote');
const { colorFor } = require('../lib/announce');
const { findDeveloperNote } = require('../lib/developer_note');

const EPHEMERAL = 64; // MessageFlags.Ephemeral
const DAY_NAMES = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
// How a reminder repeats: run_date set = one-time, weekday NULL = daily,
// weekday 1-7 = weekly (see lib/schedule.js).
const fullDay = (weekday) =>
  DateTime.fromObject({ weekday: Number(weekday) }).setLocale('en').toFormat('cccc');
const isDaily = (r) => (r.weekday === null || r.weekday === undefined) && !r.run_date;
const dayLabel = (r) =>
  r.run_date
    ? `${fullDay(r.weekday)} ${String(r.run_date).slice(0, 10)} (one-time)`
    : isDaily(r)
      ? 'Every day'
      : `Every ${fullDay(r.weekday)}`;
const DEFAULT_MAINTENANCE_MESSAGE = '🔧 Maintenance schedule reminder';

function reply(content) {
  // Ephemeral command responses are informational: display mentions without
  // triggering a ping. In particular, @everyone is rendered as plain text.
  return { type: 4, data: { content, flags: EPHEMERAL, allowed_mentions: { parse: [] } } };
}

function optionsMap(options = []) {
  const map = {};
  for (const o of options) map[o.name] = o.value;
  return map;
}

// Display the special @everyone role as plain text in command confirmations
// and lists. A role mention token for the guild ID can otherwise be rendered
// inconsistently by clients; actual scheduled pings are handled in announce.js.
function roleDisplay(roleId, guildId) {
  if (!roleId) return '';
  return String(roleId) === String(guildId) ? '@everyone' : `<@&${roleId}>`;
}

async function handleReminder(interaction) {
  const defaultTimezone = process.env.DEFAULT_TIMEZONE || 'Asia/Jakarta';

  if (!interaction.guild_id) {
    return reply('This command can only be used in a server.');
  }

  const sub = interaction.data.options && interaction.data.options[0];
  if (!sub) return reply('Unknown command.');
  const opts = optionsMap(sub.options);
  const guildId = interaction.guild_id;
  const userId =
    (interaction.member && interaction.member.user && interaction.member.user.id) ||
    (interaction.user && interaction.user.id);

  if (sub.name === 'help') {
    return {
      type: 4,
      data: { flags: EPHEMERAL, embeds: [buildHelpEmbed()], allowed_mentions: { parse: [] } },
    };
  }

  if (sub.name === 'add') {
    const time = opts.time;
    const timezone = opts.timezone || defaultTimezone;
    const mention = opts.mention === true;

    if (!TIME_RE.test(time || '')) {
      return reply('Invalid time. Use 24-hour HH:mm, e.g. 02:00 or 18:30.');
    }
    if (!IANAZone.isValidZone(timezone)) {
      return reply(`Invalid timezone: ${timezone}. Example: Asia/Jakarta`);
    }
    const recurrence = resolveRecurrence(opts.weekday, opts.date, time, timezone);
    if (recurrence.error) return reply(recurrence.error);

    const inserted = await addReminder({
      guild_id: guildId,
      channel_id: opts.channel,
      created_by_user_id: userId,
      user_id: mention ? userId : null,
      role_id: opts.role || null,
      message: opts.message,
      weekday: recurrence.weekday,
      run_date: recurrence.run_date,
      time,
      timezone,
    });

    return reply(
      `Reminder **#${inserted[0].id}** created: **${dayLabel(recurrence)} ${time}** (${timezone}) in <#${opts.channel}>` +
        `${opts.role ? `, mentioning ${roleDisplay(opts.role, guildId)}` : ''}` +
        `${mention ? ', mentioning you' : ''}.`,
    );
  }

  if (sub.name === 'list') {
    const rows = await listReminders(guildId);
    if (!rows.length) return reply('No active reminders in this server yet.');

    // A Discord embed has only one border colour. Group reminders by their
    // destination channel so each channel can have its own colour in the list.
    const groups = new Map();
    for (const r of rows) {
      // Keep non-regular announcement kinds separate so their established
      // maintenance/promotion colours remain intact in the list.
      const channelId = String(r.channel_id || '');
      const kind = String(r.kind || 'reminder');
      const key = `${channelId}:${kind}`;
      if (!groups.has(key)) groups.set(key, { channelId, kind, rows: [] });
      groups.get(key).rows.push(r);
    }

    const embeds = [...groups.values()].slice(0, 10).map(({ channelId, kind, rows: channelRows }) => {
      const lines = channelRows.map(
        (r) =>
          `**#${r.id}**${r.kind === 'maintenance' ? ' 🔧' : r.kind === 'maintenance_info' ? ' 📢' : String(r.kind || '').startsWith('promo') ? ' 📣' : ''} · ${r.run_date ? `${DAY_NAMES[Number(r.weekday)]} ${String(r.run_date).slice(0, 10)} (once)` : isDaily(r) ? 'Daily' : `Every ${DAY_NAMES[Number(r.weekday)]}`} ${r.reminder_time} · ${r.timezone}` +
          `${r.role_id ? ` · role ${roleDisplay(r.role_id, r.guild_id)}` : ''}` +
          `${r.user_id ? ' · mention enabled' : ''}\n└ ${r.message}`,
      );
      return {
        title: 'Reminders',
        description: `**Channel:** <#${channelId}>\n\n${lines.join('\n\n')}`.slice(0, 4000),
        color: colorFor(kind, channelId),
      };
    });

    return {
      type: 4,
      data: {
        flags: EPHEMERAL,
        embeds,
        allowed_mentions: { parse: [] },
      },
    };
  }

  if (sub.name === 'delete') {
    const id = opts.id;
    const found = await getReminder(id, guildId);
    if (!found.length) return reply(`Reminder **#${id}** was not found in this server.`);

    const reminder = found[0];
    const callerId = String(userId || '');
    const channelId = String(reminder.channel_id || '');
    const ownerDeleteChannelId = '1580501750865989642';
    const privileged = isAuthorized(interaction);
    const isOwnerDeleteChannel = channelId === ownerDeleteChannelId;
    const isOwner = Boolean(reminder.created_by_user_id) && String(reminder.created_by_user_id) === callerId;

    // The designated creator-managed channel allows users to delete their own
    // scheduled posts. Admin/Vice can always intervene. All other channels
    // remain privileged-only, including the self-promotion default channel.
    const allowed = privileged || (isOwnerDeleteChannel && isOwner);
    if (!allowed) {
      if (isOwnerDeleteChannel) {
        return reply('⛔ You can only delete your own scheduled post in this channel. Admin/Vice members can delete any post.');
      }
      return reply('⛔ This reminder can only be deleted by an Admin or Vice member.');
    }

    const deleted = await deleteReminder(id, guildId);
    return reply(deleted ? `Reminder **#${id}** deleted.` : `Reminder **#${id}** was not found in this server.`);
  }

  if (sub.name === 'timezone') {
    return reply(
      `Default timezone for new reminders: **${defaultTimezone}**. For WIB (UTC+7), use **Asia/Jakarta**.`,
    );
  }

  return reply('Unknown subcommand.');
}

// /find schedule: read the maintenance notice from the site, then create a
// one-time maintenance reminder (same as /reminder add with a date) in the
// announcement channel that mentions @everyone. Reading the site can take
// longer than Discord's 3s limit, so answer with a "thinking..." placeholder
// (type 5) and replace it with the result when everything is done.
async function createMaintenanceReminder(interaction) {
  if (!interaction.guild_id) return 'This command can only be used in a server.';
  const guildId = interaction.guild_id;

  const result = await findSchedule();
  if (!result.found) {
    return 'No article with a parsable "Maintenance Schedule" was found, so nothing was scheduled.';
  }
  const { item } = result;
  const { date, time } = momentFromItem(item);
  const stale = item.newer_unparsed && item.newer_unparsed.length
    ? `\n⚠️ A newer notice could not be read (its schedule format was not recognised): ${item.newer_unparsed.join(', ')}`
    : '';
  const source = `${item.title} (${item.status}) · maintenance ${describeWindow(item)}${stale}`;

  // One-time reminder, in UTC, on the date/time taken from the notice.
  const recurrence = resolveRecurrence(undefined, date, time, 'UTC');
  if (recurrence.error) {
    return `Found: ${source}\nNothing was scheduled: ${recurrence.error}`;
  }

  const channelId = ANNOUNCEMENT_CHANNEL_ID;
  if (!channelId) return 'Set ANNOUNCEMENT_CHANNEL_ID in the environment before using /find schedule.';
  const pendingHere = (await listReminders(guildId)).filter(
    (r) => r.kind === 'maintenance' && String(r.channel_id) === String(channelId),
  );
  const duplicate = pendingHere.find(
    (r) =>
      String(r.run_date || '').slice(0, 10) === date &&
      String(r.reminder_time).slice(0, 5) === time &&
      r.timezone === 'UTC',
  );
  if (duplicate) {
    return (
      `Already scheduled: reminder **#${duplicate.id}** (${dayLabel(recurrence)} ${time} UTC) in <#${channelId}>.\n` +
      `└ ${source}\nNothing new was created.`
    );
  }

  // Reminder 2 (the important one): "maintenance is over", sent when the
  // maintenance window ends. kind 'maintenance' => /maintenance-schedule-update works on it.
  const finishMessage = buildFinishAnnouncement(item);
  const finish = await addReminder({
    guild_id: guildId,
    channel_id: channelId,
    created_by_user_id: (interaction.member && interaction.member.user && interaction.member.user.id) || (interaction.user && interaction.user.id) || null,
    user_id: null,
    role_id: guildId, // the @everyone role has the same id as the server
    message: finishMessage,
    weekday: recurrence.weekday,
    run_date: recurrence.run_date,
    time,
    timezone: 'UTC',
    kind: 'maintenance',
  });

  // Reminder 1: "a new maintenance schedule was announced", sent right away
  // (the cron job picks it up within a minute). Created only together with a
  // new reminder 2, so running /find schedule again never repeats the news.
  const infoMessage = buildInfoAnnouncement(item);
  let infoNote;
  try {
    const now = momentNextMinute();
    const infoRec = resolveRecurrence(undefined, now.date, now.time, 'UTC');
    if (infoRec.error) throw new Error(infoRec.error);
    const info = await addReminder({
      guild_id: guildId,
      channel_id: channelId,
      created_by_user_id: (interaction.member && interaction.member.user && interaction.member.user.id) || (interaction.user && interaction.user.id) || null,
      user_id: null,
      role_id: guildId,
      message: infoMessage,
      weekday: infoRec.weekday,
      run_date: infoRec.run_date,
      time: now.time,
      timezone: 'UTC',
      kind: 'maintenance_info',
    });
    infoNote = `📢 Reminder 1 (new schedule info) **#${info[0].id}**: sent within about a minute (${now.date} ${now.time} UTC).`;
  } catch (error) {
    console.error('Could not create the info reminder:', error);
    infoNote = `⚠️ Reminder 1 (new schedule info) could not be created: ${error.message}`;
  }

  const preview = infoMessage.slice(0, 300).replace(/\n/g, '\n> ');
  const others = pendingHere.map(
    (r) => `**#${r.id}** (${String(r.run_date || '').slice(0, 10)} ${String(r.reminder_time).slice(0, 5)} UTC)`,
  );
  return (
    `✅ Maintenance found and scheduled in <#${channelId}> (mentioning @everyone):\n` +
    `${infoNote}\n` +
    `✅ Reminder 2 (maintenance finished) **#${finish[0].id}**: **${dayLabel(recurrence)} ${time} UTC**.\n` +
    `└ ${source}\n` +
    (others.length
      ? `⚠️ This channel already has a maintenance reminder: ${others.join(', ')}. ` +
        'If the schedule changed, update it with `/maintenance-schedule-update`, or delete the outdated one with `/reminder delete`.\n'
      : '') +
    'Both are deleted automatically after they are sent.\n' +
    `Preview of reminder 1:\n> ${preview}${infoMessage.length > 300 ? '…' : ''}`
  );
}

function handleFindSchedule(interaction) {
  runInBackground(
    (async () => {
      let content;
      try {
        content = await createMaintenanceReminder(interaction);
      } catch (error) {
        console.error('find_schedule failed:', error);
        content = `Could not fetch or schedule the maintenance: ${error.message}`;
      }
      try {
        await editOriginalResponse(interaction.application_id, interaction.token, {
          content: content.slice(0, 1990),
          allowed_mentions: { parse: [] },
        });
      } catch (error) {
        console.error('Could not send find_schedule result:', error.message);
      }
    })(),
  );
  return { type: 5, data: { flags: EPHEMERAL } };
}

function handleFindDeveloperNote(interaction) {
  runInBackground((async () => {
    let content;
    try {
      const article = await findDeveloperNote();
      const body = article.content || '_The article has no readable text content._';
      const clipped = body.length > 1300 ? `${body.slice(0, 1300)}…` : body;
      content = `## ${article.title}\n📅 ${article.date}\n\n${clipped}\n\n[Read the full Developer Note](${article.url})`;
    } catch (error) {
      console.error('find dev-note failed:', error);
      content = `Could not fetch the Developer Note: ${error.message}`;
    }
    try {
      await editOriginalResponse(interaction.application_id, interaction.token, {
        content: content.slice(0, 1990),
        allowed_mentions: { parse: [] },
      });
    } catch (error) {
      console.error('Could not send Developer Note result:', error.message);
    }
  })());
  return { type: 5, data: { flags: EPHEMERAL } };
}

async function handleMaintenanceSchedule(interaction) {
  if (!interaction.guild_id) {
    return reply('This command can only be used in a server.');
  }
  const opts = optionsMap(interaction.data.options);
  const userId =
    (interaction.member && interaction.member.user && interaction.member.user.id) ||
    (interaction.user && interaction.user.id);

  const time = parseUtcTime(opts.time);
  if (!time) {
    return reply('Invalid time. Use 24-hour UTC HH:mm, e.g. 09:00 or 09:00 UTC.');
  }
  const mention = opts.mention === true;

  // A maintenance schedule is always a single day (no weekly/daily repeat);
  // the weekday is worked out from the date.
  if (!opts.date) {
    return reply('A date is required, e.g. `date:2026-11-19`. Maintenance schedules do not repeat.');
  }
  const recurrence = resolveRecurrence(undefined, opts.date, time, 'UTC');
  if (recurrence.error) return reply(recurrence.error);

  const inserted = await addReminder({
    guild_id: interaction.guild_id,
    channel_id: opts.channel,
    created_by_user_id: userId,
    user_id: mention ? userId : null,
    role_id: opts.role || null,
    message: opts.message || DEFAULT_MAINTENANCE_MESSAGE,
    weekday: recurrence.weekday,
    run_date: recurrence.run_date,
    time,
    timezone: 'UTC',
    kind: 'maintenance',
  });

  return reply(
    `Maintenance schedule **#${inserted[0].id}** created: **${dayLabel(recurrence)} ${time} UTC** in <#${opts.channel}>` +
      `${opts.role ? `, mentioning ${roleDisplay(opts.role, interaction.guild_id)}` : ''}` +
      `${mention ? ', mentioning you' : ''}.\n` +
      `Change the time later with \`/maintenance-schedule-update id:${inserted[0].id}\`.`,
  );
}

// Loads a maintenance "finished" schedule or explains why it cannot be used.
async function loadMaintenanceSchedule(id, guildId) {
  const existing = (await getReminder(id, guildId))[0];
  if (!existing) return { error: `Maintenance schedule **#${id}** was not found in this server.` };
  if (existing.kind === 'maintenance_info') {
    return { error: `**#${id}** is the "new schedule" announcement, which is sent within a minute. Only the "maintenance finished" schedule can be changed.` };
  }
  if (existing.kind !== 'maintenance') {
    return { error: `**#${id}** is a regular reminder, not a maintenance schedule. Create one with \`/maintenance-schedule\`.` };
  }
  if (existing.run_date && existing.is_active === false) {
    return {
      error:
        `Maintenance schedule **#${id}** is one-time and was already sent or has passed, so it can't be changed. ` +
        'Create a new one with `/maintenance-schedule`.',
    };
  }
  return { existing };
}

// /maintenance-schedule-update: the estimate changed. Give a new `date`
// (postponed to another day), a new `time`, or both.
async function handleMaintenanceScheduleUpdate(interaction) {
  if (!interaction.guild_id) {
    return reply('This command can only be used in a server.');
  }
  const opts = optionsMap(interaction.data.options);
  const id = opts.id;
  const hasDate = opts.date !== undefined && String(opts.date).trim() !== '';
  const hasTime = opts.time !== undefined && String(opts.time).trim() !== '';
  if (!hasDate && !hasTime) {
    return reply('Give a new `date`, a new `time`, or both. Example: `date:2026-12-10` (postponed to the next day).');
  }

  let time = null;
  if (hasTime) {
    time = parseUtcTime(opts.time);
    if (!time) {
      return reply('Invalid time. Use 24-hour UTC HH:mm, e.g. 09:00 or 09:00 UTC.');
    }
  }

  const loaded = await loadMaintenanceSchedule(id, interaction.guild_id);
  if (loaded.error) return reply(loaded.error);
  const { existing } = loaded;
  const oldDate = existing.run_date ? String(existing.run_date).slice(0, 10) : null;
  const oldTime = String(existing.reminder_time).slice(0, 5);

  let recurrence = existing; // for the label in the answer
  let changes = {};
  if (oldDate) {
    // One-time schedule: the new moment (date and/or time, UTC) must be in the future.
    const newDate = hasDate ? opts.date : oldDate;
    const newTime = time || oldTime;
    recurrence = resolveRecurrence(undefined, newDate, newTime, 'UTC');
    if (recurrence.error) return reply(recurrence.error);
    changes = { run_date: recurrence.run_date, weekday: recurrence.weekday };
    time = newTime;
  } else if (hasDate) {
    return reply(`Maintenance schedule **#${id}** repeats, so it has no date. Only a time can be changed.`);
  }

  const updated = await updateMaintenanceTime(id, interaction.guild_id, time, changes);
  if (!updated) {
    return reply(`Maintenance schedule **#${id}** was not found in this server.`);
  }
  const was = `${oldDate && changes.run_date && changes.run_date !== oldDate ? `${oldDate} ` : ''}${oldTime}`;
  return reply(
    `Maintenance schedule **#${id}** updated: **${dayLabel(recurrence)} ${time} UTC** (was ${was} ${existing.timezone}).`,
  );
}

// /force-maintenance-update: the maintenance ended earlier than
// estimated. Move the "maintenance finished" message to the next minute.
async function handleForceMaintenanceScheduleUpdate(interaction) {
  if (!interaction.guild_id) {
    return reply('This command can only be used in a server.');
  }
  const guildId = interaction.guild_id;
  const opts = optionsMap(interaction.data.options);

  let existing;
  if (opts.id !== undefined && opts.id !== null) {
    const loaded = await loadMaintenanceSchedule(opts.id, guildId);
    if (loaded.error) return reply(loaded.error);
    existing = loaded.existing;
  } else {
    const pending = (await listReminders(guildId)).filter((r) => r.kind === 'maintenance' && r.run_date);
    if (pending.length === 0) return reply('There is no pending maintenance schedule to end early.');
    if (pending.length > 1) {
      const lines = pending.map(
        (r) => `• **#${r.id}** ${String(r.run_date).slice(0, 10)} ${String(r.reminder_time).slice(0, 5)} UTC`,
      );
      return reply(`There are several pending maintenance schedules. Run the command again with \`id\`:\n${lines.join('\n')}`);
    }
    existing = pending[0];
  }
  if (!existing.run_date) {
    return reply(`Maintenance schedule **#${existing.id}** repeats, so it can't be forced. Only one-time schedules can.`);
  }

  const oldDate = String(existing.run_date).slice(0, 10);
  const oldTime = String(existing.reminder_time).slice(0, 5);
  const now = momentNextMinute(); // "now" + 1 minute, UTC
  if (`${oldDate} ${oldTime}` <= `${now.date} ${now.time}`) {
    return reply(
      `Maintenance schedule **#${existing.id}** is already due at ${oldDate} ${oldTime} UTC, ` +
        'so it is sent within a minute anyway. Nothing was changed.',
    );
  }
  const recurrence = resolveRecurrence(undefined, now.date, now.time, 'UTC');
  if (recurrence.error) return reply(recurrence.error);

  const updated = await updateMaintenanceTime(existing.id, guildId, now.time, {
    run_date: recurrence.run_date,
    weekday: recurrence.weekday,
  });
  if (!updated) return reply(`Maintenance schedule **#${existing.id}** was not found in this server.`);
  return reply(
    `⚡ Maintenance schedule **#${existing.id}** moved forward: ${oldDate} ${oldTime} UTC → **${now.date} ${now.time} UTC**.\n` +
      'The "maintenance finished" message is sent within about a minute, then the schedule is deleted.',
  );
}

// /self-promote-live and /self-promote-content: announce a livestream or a new
// video/post. Stored as a one-time reminder for the next full minute (UTC), so the
// cron job posts it about a minute after the command, then deletes it.
async function handleSelfPromote(interaction, type) {
  if (!interaction.guild_id) {
    return reply('This command can only be used in a server.');
  }
  const guildId = interaction.guild_id;
  const opts = optionsMap(interaction.data.options);
  const built = buildPromoMessage(type, opts);
  if (built.error) return reply(built.error);

  const channelId = opts.channel || process.env.SELF_PROMOTE_CHANNEL_ID;
  if (!channelId) return reply('select a channel with the `channel` option.');
  const roleId = opts.role || guildId; // the @everyone role has the same id as the server
  const at = momentNextMinute();
  const recurrence = resolveRecurrence(undefined, at.date, at.time, 'UTC');
  if (recurrence.error) return reply(recurrence.error);

  const inserted = await addReminder({
    guild_id: guildId,
    channel_id: channelId,
    created_by_user_id: (interaction.member && interaction.member.user && interaction.member.user.id) || (interaction.user && interaction.user.id) || null,
    user_id: null,
    role_id: roleId,
    message: built.message,
    weekday: recurrence.weekday,
    run_date: recurrence.run_date,
    time: at.time,
    timezone: 'UTC',
    kind: `promo_${type}`,
  });
  const who = roleId === guildId ? '@everyone' : `<@&${roleId}>`;
  return {
    type: 4,
    data: {
      flags: EPHEMERAL,
      content:
        `📣 Announcement **#${inserted[0].id}** will be posted in <#${channelId}> at **${at.date} ${at.time} UTC** ` +
        `(about a minute from now), mentioning ${who}.\n` +
        `Preview:\n> ${built.message}\n` +
        `Cancel it before then with \`/reminder delete id:${inserted[0].id}\`.`,
      allowed_mentions: { parse: [] },
    },
  };
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') {
    res.statusCode = 405;
    res.setHeader('Allow', 'POST');
    return res.end('Method Not Allowed');
  }

  const rawBody = await getRawBody(req);
  const ok = verifySignature(
    rawBody,
    req.headers['x-signature-ed25519'],
    req.headers['x-signature-timestamp'],
    process.env.DISCORD_PUBLIC_KEY,
  );
  if (!ok) {
    res.statusCode = 401;
    return res.end('invalid request signature');
  }

  let interaction;
  try {
    interaction = JSON.parse(rawBody.toString('utf8'));
  } catch {
    res.statusCode = 400;
    return res.end('bad request');
  }

  let payload;
  try {
    if (interaction.type === 1) {
      payload = { type: 1 }; // PING
    } else if (interaction.type === 2 && !canUse(interaction)) {
      // Only the Admin / "Vice" role may run commands, except
      // /reminder help and /reminder list (see lib/permissions.js).
      payload = reply(DENIED_MESSAGE);
    } else if (
      interaction.type === 2 &&
      interaction.data &&
      interaction.data.name === 'reminder'
    ) {
      payload = await handleReminder(interaction);
    } else if (
      interaction.type === 2 &&
      interaction.data &&
      interaction.data.name === 'find'
    ) {
      const findSubcommand = interaction.data.options && interaction.data.options[0]?.name;
      payload = findSubcommand === 'schedule'
        ? handleFindSchedule(interaction)
        : findSubcommand === 'dev-note'
          ? handleFindDeveloperNote(interaction)
          : reply('Unknown find subcommand.');
    } else if (
      interaction.type === 2 &&
      interaction.data &&
      interaction.data.name === 'maintenance-schedule'
    ) {
      payload = await handleMaintenanceSchedule(interaction);
    } else if (
      interaction.type === 2 &&
      interaction.data &&
      interaction.data.name === 'maintenance-schedule-update'
    ) {
      payload = await handleMaintenanceScheduleUpdate(interaction);
    } else if (
      interaction.type === 2 &&
      interaction.data &&
      interaction.data.name === 'force-maintenance-update'
    ) {
      payload = await handleForceMaintenanceScheduleUpdate(interaction);
    } else if (interaction.type === 2 && interaction.data && interaction.data.name === 'self-promote-live') {
      payload = await handleSelfPromote(interaction, 'live');
    } else if (interaction.type === 2 && interaction.data && interaction.data.name === 'self-promote-content') {
      payload = await handleSelfPromote(interaction, 'content');
    } else {
      payload = reply('Unsupported interaction.');
    }
  } catch (error) {
    console.error('Interaction failed:', error);
    payload = reply('Something went wrong. Check the Vercel function logs.');
  }

  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(payload));
};
