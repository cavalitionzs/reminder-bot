const BASE = 'https://7origin.netmarble.com';
const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (compatible; DiscordReminderBot/2.0)',
  Accept: 'application/json, text/plain, */*',
};
const TIMEOUT_MS = 15000;

async function getJson(url) {
  const response = await fetch(url, {
    headers: HEADERS,
    signal: AbortSignal.timeout(TIMEOUT_MS),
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
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6])\s*>/gi, '\n')
    .replace(/<[^>]*>/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' '))
    .trim();
}

function extractCardContent(text = '') {
  const lines = String(text)
    .replace(/\r/g, '')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean);

  const ignored = /^(greetings?,|this is the .*development team|following our recent|first, we would like|in particular, many|during the commentary|with that in mind|let us begin)/i;
  const features = [];
  const gifts = [];
  let inGiftSection = false;

  for (const line of lines) {
    if (/special gift|gift details|login reward|reward list/i.test(line)) {
      inGiftSection = true;
      continue;
    }
    if (inGiftSection && gifts.length < 8 && /^(?:[•●▪*-]|\d+[.)])\s*/.test(line)) {
      const value = line.replace(/^(?:[•●▪*-]|\d+[.)])\s*/, '').trim();
      if (value && value.length <= 140) gifts.push(value);
      continue;
    }

    const isHeading = !/key details|special gift/i.test(line) && (
      /^(?:[■◆★✦✧▪●]\s*|\d+[.)]\s*)/.test(line)
      || /(?:revamp|introduction|updates? coming|special events|new heroes|weapon crafting|version\s+\d)/i.test(line)
    );
    if (isHeading && !ignored.test(line) && line.length <= 150 && features.length < 7) {
      const value = line.replace(/^(?:[■◆★✦✧▪●]\s*|\d+[.)]\s*)/, '').trim();
      if (value && !features.includes(value)) features.push(value);
    }
  }

  return { highlights: features, gifts };
}

function articleList(data) {
  const result = data?.resultData;
  return result?.articleList || result?.list || result?.articles || [];
}

function articleDetail(data) {
  const result = data?.resultData;
  return result?.article || result?.data || null;
}

async function findDeveloperNote() {
  // menuSeq 3 is the Developer Note section. Fetch the section list first,
  // then retrieve the full article through the data-article endpoint.
  const listUrl = new URL(`${BASE}/api/data-list`);
  for (const [key, value] of Object.entries({
    forumId: '7dso_en',
    start: 0,
    rows: 30,
    name: 'Developer Note',
    tab: 'Developer Note',
    menuSeq: 3,
  })) listUrl.searchParams.set(key, String(value));

  const listData = await getJson(listUrl);
  const articles = articleList(listData);
  // The supplied article (410) is a safe fallback if the list endpoint
  // temporarily omits the section list; the detail API remains authoritative.
  const candidates = articles.length ? articles : [{ id: 410, menuSeq: 3 }];
  const sorted = [...candidates].sort((a, b) => Number(b.regDate || 0) - Number(a.regDate || 0));
  const article = sorted.find((item) =>
    /developer\s*note/i.test(decodeHtml(item.title || '')),
  ) || sorted[0];

  if (!article?.id) throw new Error('The latest Developer Note has no article ID.');

  const detailUrl = new URL(`${BASE}/api/data-article`);
  detailUrl.searchParams.set('forumId', '7dso_en');
  detailUrl.searchParams.set('id', String(article.id));
  detailUrl.searchParams.set('menuSeq', String(article.menuSeq ?? 3));

  const detailData = await getJson(detailUrl);
  const detail = articleDetail(detailData);
  if (!detail) throw new Error('The Developer Note detail API did not return an article.');

  const title = decodeHtml(detail.title || article.title || 'Developer Note');
  const content = htmlToText(detail.content || detail.contents || article.content || '');
  const dateValue = detail.regDate || article.regDate;
  const timestamp = Number(dateValue);
  const parsedDate = Number.isFinite(timestamp) && timestamp > 0
    ? new Date(timestamp)
    : (dateValue ? new Date(dateValue) : null);
  const date = parsedDate && !Number.isNaN(parsedDate.getTime())
    ? parsedDate.toISOString().replace('T', ' ').slice(0, 16) + ' UTC'
    : 'Date unavailable';
  const url = `${BASE}/en/news/${detail.menuSeq ?? article.menuSeq ?? 3}/${detail.id ?? article.id}`;

  const cardContent = extractCardContent(content);
  return { title, content, date, url, id: detail.id ?? article.id, ...cardContent };
}

module.exports = { findDeveloperNote, htmlToText, extractCardContent };
