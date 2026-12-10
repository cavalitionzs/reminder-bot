// Builds the Discord message the cron job posts for a reminder.
//
//   content: the mention(s) only (mentions inside an embed never ping anyone)
//   embed:   the reminder text + "🕒 <date> (<relative>)", with a coloured
//            left border that depends on the kind of announcement.

// Border colour per reminder kind.
const COLORS = {
  maintenance_info: 0x0077be, // maintenance schedule upcoming: ocean blue
  maintenance: 0x77dd77, //      maintenance schedule done: light green
  promo_live: 0xed4245, //       self promote live: red (alert)
  promo_content: 0xf39c12, //    self promote content: orange
  reminder: 0xc3a6ff, //         /reminder add: light purple
};

const colorFor = (kind) => COLORS[kind] ?? COLORS.reminder;

// YouTube video id from a watch / youtu.be / live / shorts link, else null.
function youtubeId(text) {
  const m = String(text || '').match(
    /https?:\/\/(?:www\.|m\.)?(?:youtube\.com\/(?:watch\?(?:[^\s]*&)?v=|live\/|shorts\/)|youtu\.be\/)([\w-]{11})/i,
  );
  return m ? m[1] : null;
}

function buildAnnouncementPayload(reminder, ts) {
  // The @everyone "role" has the same id as the server. A <@&id> mention of it
  // does not ping anyone; it must be sent as @everyone.
  const everyone =
    Boolean(reminder.role_id) && String(reminder.role_id) === String(reminder.guild_id);
  const mentions = [];
  if (reminder.role_id) mentions.push(everyone ? '@everyone' : `<@&${reminder.role_id}>`);
  if (reminder.user_id) mentions.push(`<@${reminder.user_id}>`);

  const embed = {
    description: `${reminder.message}\n🕒 <t:${ts}:F> (<t:${ts}:R>)`.slice(0, 4096),
    color: colorFor(reminder.kind),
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
      roles: reminder.role_id && !everyone ? [reminder.role_id] : [],
      users: reminder.user_id ? [reminder.user_id] : [],
    },
  };
  if (mentions.length) payload.content = mentions.join(' ');
  return payload;
}

module.exports = { buildAnnouncementPayload, colorFor, youtubeId, COLORS };
