// Builds the Discord message the cron job posts for a reminder.
//
//   content: the mention(s) only (mentions inside an embed never ping anyone)
//   embed:   the reminder text + "🕒 <date> (<relative>)", with a coloured
//            left border that depends on the kind of announcement.

const config = require('./config');

// Border colour per reminder kind.
const COLORS = {
  maintenance_info: 0x0077be, // maintenance schedule upcoming: ocean blue
  maintenance: 0x77dd77, //      maintenance schedule done: light green
  promo_live: 0xed4245, //       self promote live: red (alert)
  promo_content: 0xf39c12, //    self promote content: orange
  reminder: 0x00ffff, //         /reminder add: cyan (default for other channels)
};

// Regular reminder cards use the destination channel's colour. Channel IDs
// are configured only through environment variables (never hard-coded here).
function colorFor(kind, channelId) {
  if (kind === 'reminder') {
    const target = String(channelId || '');
    if (config.bossScheduleChannelId && target === config.bossScheduleChannelId) {
      return 0x0077be; // light blue
    }
    if (config.serverResetChannelId && target === config.serverResetChannelId) {
      return 0xc3a6ff; // light purple
    }
  }
  return COLORS[kind] ?? COLORS.reminder;
}

// YouTube video id from a watch / youtu.be / live / shorts link, else null.
function youtubeId(text) {
  const m = String(text || '').match(
    /https?:\/\/(?:www\.|m\.)?(?:youtube\.com\/(?:watch\?(?:[^\s]*&)?v=|live\/|shorts\/)|youtu\.be\/)([\w-]{11})/i,
  );
  return m ? m[1] : null;
}

function splitEmbedFields(text, maxField = 1024, maxTotal = 5600) {
  const source = String(text || '').slice(0, maxTotal);
  const lines = source.split('\n');
  const chunks = [];
  let current = '';
  for (const line of lines) {
    const next = current ? `${current}\n${line}` : line;
    if (next.length > maxField && current) {
      chunks.push(current);
      current = line;
    } else {
      current = next;
    }
  }
  if (current) chunks.push(current);
  return chunks.slice(0, 5);
}

function buildMaintenanceInfoEmbed(message, ts) {
  const lines = String(message || '').split('\n');
  if (lines[0] !== '[[MAINTENANCE_FULL]]') return null;
  const title = String(lines[1] || 'Maintenance Schedule').slice(0, 256);
  const sourceLine = lines.find((line) => line.startsWith('🔗 Source: '));
  const bodyLines = lines.slice(2).filter((line) => !line.startsWith('🔗 Source: '));
  const intro = [];
  let bodyStart = bodyLines.length;
  for (let i = 0; i < bodyLines.length; i++) {
    if (/^✦\s/.test(bodyLines[i]) || /^\d+[.)]\s/.test(bodyLines[i])) {
      bodyStart = i;
      break;
    }
    intro.push(bodyLines[i]);
  }
  const body = bodyLines.slice(bodyStart).join('\n').trim();
  const embed = {
    title,
    description: [...intro, `🕒 <t:${ts}:F> (<t:${ts}:R>)`].filter(Boolean).join('\n').slice(0, 4096),
    color: COLORS.maintenance_info,
  };
  const fields = splitEmbedFields(body, 1024, 5600 - embed.title.length - embed.description.length);
  fields.forEach((value, index) => {
    embed.fields = embed.fields || [];
    embed.fields.push({
      name: index === 0 ? '📢 Maintenance Update' : '📢 Maintenance Update (continued)',
      value: value || '—',
      inline: false,
    });
  });
  if (sourceLine) {
    const url = sourceLine.slice('🔗 Source: '.length).trim();
    if (/^https?:\/\//i.test(url)) {
      embed.fields = embed.fields || [];
      embed.fields.push({ name: '🔗 Full details', value: `[Read the full Maintenance Update](${url})`, inline: false });
    }
  }
  return embed;
}

function buildAnnouncementPayload(reminder, ts) {
  // The @everyone "role" has the same id as the server. A <@&id> mention of it
  // does not ping anyone; it must be sent as @everyone.
  const roleId = reminder.role_id == null ? '' : String(reminder.role_id).trim();
  const guildId = reminder.guild_id == null ? '' : String(reminder.guild_id).trim();
  const userId = reminder.user_id == null ? '' : String(reminder.user_id).trim();
  const everyone = Boolean(roleId && guildId && roleId === guildId);

  // Build each mention exactly once. In particular, the @everyone role uses
  // the literal token @everyone (not a role mention plus an extra @ prefix).
  const mentions = [];
  if (roleId) mentions.push(everyone ? '@everyone' : `<@&${roleId}>`);
  if (userId) mentions.push(`<@${userId}>`);
  const uniqueMentions = [...new Set(mentions)];

  const maintenanceEmbed = reminder.kind === 'maintenance_info'
    ? buildMaintenanceInfoEmbed(reminder.message, ts)
    : null;
  const embed = maintenanceEmbed || {
    description: `${reminder.message}\n🕒 <t:${ts}:F> (<t:${ts}:R>)`.slice(0, 4096),
    color: colorFor(reminder.kind, reminder.channel_id),
  };
  // Livestream / new video: show the YouTube thumbnail inside the card.
  if (String(reminder.kind || '').startsWith('promo')) {
    const id = youtubeId(reminder.message);
    if (id) embed.image = { url: `https://i.ytimg.com/vi/${id}/hqdefault.jpg` };
  }

  const payload = {
    embeds: [embed],
    allowed_mentions: {
      parse: everyone ? ['everyone'] : [],
      roles: roleId && !everyone ? [roleId] : [],
      users: userId ? [userId] : [],
    },
  };
  if (uniqueMentions.length) payload.content = uniqueMentions.join(' ');
  return payload;
}

module.exports = { buildAnnouncementPayload, colorFor, youtubeId, COLORS, buildMaintenanceInfoEmbed, splitEmbedFields };
