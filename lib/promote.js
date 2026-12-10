// Self-promotion announcements: /self_promote_live and /self_promote_content.
const DEFAULT_TEXT = {
  live: 'is live over at',
  content: 'just uploaded',
};
const EMOJI = { live: '🔴', content: '🎬' };
const MAX_MESSAGE_LENGTH = 1800; // the cron job adds the mention and a timestamp line

const oneLine = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();

/** Returns the normalised URL, or null when it is not a valid http(s) link. */
function normalizeUrl(value) {
  const text = String(value ?? '').trim();
  if (!/^https?:\/\//i.test(text) || /\s/.test(text)) return null;
  try {
    const url = new URL(text);
    return url.hostname.includes('.') ? url.toString() : null;
  } catch {
    return null;
  }
}

/**
 * Builds the announcement text.
 *   live:    🔴 **Cavalitionzs** is live over at https://youtube.com/...
 *   content: 🎬 **Cavalitionzs** just uploaded **Title** https://youtube.com/...
 * Returns { message } or { error }.
 */
function buildPromoMessage(type, opts) {
  if (type !== 'live' && type !== 'content') return { error: 'Unknown announcement type.' };
  const name = oneLine(opts.name);
  const text = oneLine(opts.message) || DEFAULT_TEXT[type];
  const title = oneLine(opts.title);
  const url = normalizeUrl(opts.url);
  if (!name) return { error: 'Please give a `name`.' };
  if (type === 'content' && !title) return { error: 'Please give the content `title`.' };
  if (!url) return { error: 'Invalid `url`. It must be a full link starting with http:// or https://, e.g. a YouTube link.' };

  const parts = [`${EMOJI[type]} **${name}** ${text}`];
  if (type === 'content') parts.push(`**${title}**`);
  parts.push(url);
  const message = parts.join(' ');
  if (message.length > MAX_MESSAGE_LENGTH) {
    return { error: `That message is too long (${message.length} characters, the limit is ${MAX_MESSAGE_LENGTH}). Shorten the name, title or message.` };
  }
  return { message };
}

module.exports = { buildPromoMessage, normalizeUrl, DEFAULT_TEXT, MAX_MESSAGE_LENGTH };
