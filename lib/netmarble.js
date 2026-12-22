const BASE_URL = 'https://7origin.netmarble.com';
const REQUEST_TIMEOUT_MS = 15000;
const REQUEST_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (compatible; DiscordReminderBot/2.0)',
  Accept: 'application/json, text/plain, */*',
};

async function getJson(url) {
  const response = await fetch(url, {
    headers: REQUEST_HEADERS,
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const body = await response.text();
  if (!response.ok) throw new Error(`Netmarble API returned HTTP ${response.status}`);
  try {
    return JSON.parse(body);
  } catch {
    throw new Error('Netmarble API returned an invalid JSON response.');
  }
}

function decodeHtml(value = '') {
  return String(value)
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/g, "'");
}

function htmlToText(value = '') {
  return decodeHtml(String(value)
    .replace(/<br\s*\/?\s*>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6])\s*>/gi, '\n')
    .replace(/<[^>]*>/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')).trim();
}

function getArticleList(data) {
  const result = data?.resultData;
  return result?.articleList || result?.list || result?.articles || [];
}

function getArticleDetail(data) {
  const result = data?.resultData;
  return result?.article || result?.data || null;
}

function formatUtcDate(value) {
  const numericValue = Number(value);
  const date = Number.isFinite(numericValue) && numericValue > 0
    ? new Date(numericValue)
    : (value ? new Date(value) : null);
  return date && !Number.isNaN(date.getTime())
    ? `${date.toISOString().replace('T', ' ').slice(0, 16)} UTC`
    : 'Date unavailable';
}

module.exports = {
  BASE_URL,
  getJson,
  decodeHtml,
  htmlToText,
  getArticleList,
  getArticleDetail,
  formatUtcDate,
};
