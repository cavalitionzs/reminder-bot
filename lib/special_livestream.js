const BASE = 'https://7origin.netmarble.com';
const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (compatible; DiscordReminderBot/2.0)',
  Accept: 'application/json, text/plain, */*',
};

async function getJson(url) {
  const response = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(15000) });
  const body = await response.text();
  if (!response.ok) throw new Error(`Netmarble API returned HTTP ${response.status}`);
  try { return JSON.parse(body); } catch { throw new Error('Netmarble API returned an invalid JSON response.'); }
}
const decode = (value = '') => String(value)
  .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<')
  .replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#39;/g, "'");
const toText = (value = '') => decode(String(value)
  .replace(/<br\s*\/?\s*>/gi, '\n').replace(/<\/(p|div|li|h[1-6])\s*>/gi, '\n')
  .replace(/<[^>]*>/g, ' ').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n')
  .replace(/[ \t]{2,}/g, ' ')).trim();

function articleList(data) {
  const result = data?.resultData;
  return result?.articleList || result?.list || result?.articles || [];
}
function articleDetail(data) {
  const result = data?.resultData;
  return result?.article || result?.data || null;
}
function parseDate(value) {
  const n = Number(value);
  const date = Number.isFinite(n) && n > 0 ? new Date(n) : (value ? new Date(value) : null);
  return date && !Number.isNaN(date.getTime()) ? date.toISOString().replace('T', ' ').slice(0, 16) + ' UTC' : 'Date unavailable';
}

async function findSpecialLivestream() {
  const listUrl = new URL(`${BASE}/api/data-list`);
  for (const [key, value] of Object.entries({
    forumId: '7dso_en', start: 0, rows: 30,
    name: 'Special Livestream', tab: 'Special Livestream', menuSeq: 7,
  })) listUrl.searchParams.set(key, String(value));

  const articles = articleList(await getJson(listUrl));
  const candidates = articles.filter((item) => Number(item.menuSeq ?? 7) === 7);
  const sorted = [...candidates].sort((a, b) => Number(b.regDate || b.id || 0) - Number(a.regDate || a.id || 0));
  const article = sorted.find((item) => /version\s*\d+(?:\.\d+)+\s*special\s*livestream/i.test(decode(item.title || '')))
    || sorted.find((item) => /special\s*livestream/i.test(decode(item.title || '')))
    || sorted[0];
  if (!article?.id) throw new Error('No Special Livestream article was found in menuSeq=7.');

  const detailUrl = new URL(`${BASE}/api/data-article`);
  detailUrl.searchParams.set('forumId', '7dso_en');
  detailUrl.searchParams.set('id', String(article.id));
  detailUrl.searchParams.set('menuSeq', '7');
  const detail = articleDetail(await getJson(detailUrl));
  if (!detail) throw new Error('The Special Livestream detail API did not return an article.');

  const id = detail.id ?? article.id;
  const title = decode(detail.title || article.title || 'Version Special Livestream');
  const content = toText(detail.content || detail.contents || article.content || '');
  const dateValue = detail.regDate || article.regDate;
  return {
    id, title, content, date: parseDate(dateValue),
    url: `${BASE}/en/news/7/${id}`,
  };
}
module.exports = { findSpecialLivestream, toText };
