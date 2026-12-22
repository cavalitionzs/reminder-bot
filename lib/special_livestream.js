const {
  BASE_URL,
  getJson,
  decodeHtml,
  htmlToText,
  getArticleList,
  getArticleDetail,
  formatUtcDate,
} = require('./netmarble');


const MONTHS = {
  january: 1, february: 2, march: 3, april: 4, may: 5, june: 6,
  july: 7, august: 8, september: 9, october: 10, november: 11, december: 12,
};

/**
 * Extract dated livestream entries from the Official Livestream Schedule section.
 * The article publication year is used because the source omits a year.
 */
function extractLivestreamSchedule(text = '', publishedAt) {
  const lines = String(text).split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const headingIndex = lines.findIndex((line) => /official\s+livestream\s+schedule/i.test(line));
  if (headingIndex < 0) return [];

  const publishedDate = new Date(Number(publishedAt) || publishedAt || Date.now());
  const referenceTime = Number.isNaN(publishedDate.getTime()) ? Date.now() : publishedDate.getTime();
  const referenceYear = new Date(referenceTime).getUTCFullYear();
  const scheduleLines = [];
  for (const line of lines.slice(headingIndex + 1)) {
    if (/^[✦✧★◆▪●■]/.test(line)) break;
    scheduleLines.push(line);
  }

  const results = [];
  const re = /\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2})(?:\s*\([A-Za-z]{3}\))?\s+(\d{1,2}):(\d{2})\s*\(\s*(UTC|GMT)\s*\)/gi;
  for (const line of scheduleLines) {
    for (const match of line.matchAll(re)) {
      const month = MONTHS[match[1].toLowerCase()];
      const day = Number(match[2]);
      const hour = Number(match[3]);
      const minute = Number(match[4]);
      const candidates = [referenceYear - 1, referenceYear, referenceYear + 1]
        .map((year) => new Date(Date.UTC(year, month - 1, day, hour, minute)))
        .filter((date) => date.getUTCMonth() === month - 1 && date.getUTCDate() === day);
      const date = candidates.sort((a, b) =>
        Math.abs(a.getTime() - referenceTime) - Math.abs(b.getTime() - referenceTime)
      )[0];
      if (!date) continue;
      results.push({
        runDate: date.toISOString().slice(0, 10),
        time: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
        scheduledAt: date.toISOString(),
        sourceText: match[0],
      });
    }
  }
  return [...new Map(results.map((item) => [`${item.runDate}T${item.time}`, item])).values()];
}

function extractLivestreamSections(text = '') {
  const lines = String(text)
    .replace(/\r/g, '')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean);
  const sections = [];
  let current = null;

  const isHeading = (line) => /^(?:[✦✧★◆▪●■]\s*)/.test(line)
    && !/^(?:[✦✧★◆▪●■]\s*)?(?:greetings|please note)/i.test(line);
  const cleanHeading = (line) => line.replace(/^[✦✧★◆▪●■]\s*/, '').replace(/[:：]$/, '').trim();
  const cleanItem = (line) => line
    .replace(/^(?:[•●▪*-]|\d+[.)])\s*/, '')
    .replace(/\s+/g, ' ')
    .trim();

  for (const line of lines) {
    if (isHeading(line)) {
      if (current?.items.length) sections.push(current);
      current = { title: cleanHeading(line), items: [] };
      continue;
    }
    if (!current) continue;

    const item = cleanItem(line);
    if (!item || /^(?:official livestream schedule|key highlights|special livestream guests)$/i.test(item)) continue;
    if (current.items.length < 8 && item.length <= 240) current.items.push(item);
  }
  if (current?.items.length) sections.push(current);

  return sections.slice(0, 5).map((section) => ({
    title: section.title,
    items: section.items,
  }));
}

async function findLatestSpecialLivestream() {
  const listUrl = new URL(`${BASE_URL}/api/data-list`);
  for (const [key, value] of Object.entries({
    forumId: '7dso_en', start: 0, rows: 30,
    name: 'Special Livestream', tab: 'Special Livestream', menuSeq: 7,
  })) listUrl.searchParams.set(key, String(value));

  const articles = getArticleList(await getJson(listUrl));
  const candidates = articles.filter((item) => Number(item.menuSeq ?? 7) === 7);
  const sorted = [...candidates].sort((a, b) => Number(b.regDate || b.id || 0) - Number(a.regDate || a.id || 0));
  const article = sorted.find((item) => /version\s*\d+(?:\.\d+)+\s*special\s*livestream/i.test(decodeHtml(item.title || '')))
    || sorted.find((item) => /special\s*livestream/i.test(decodeHtml(item.title || '')))
    || sorted[0];
  if (!article?.id) throw new Error('No Special Livestream article was found in menuSeq=7.');
  return article;
}

async function getSpecialLivestreamDetail(article) {
  if (!article?.id) throw new Error('A Special Livestream article ID is required.');
  const detailUrl = new URL(`${BASE_URL}/api/data-article`);
  detailUrl.searchParams.set('forumId', '7dso_en');
  detailUrl.searchParams.set('id', String(article.id));
  detailUrl.searchParams.set('menuSeq', '7');
  const detail = getArticleDetail(await getJson(detailUrl));
  if (!detail) throw new Error('The Special Livestream detail API did not return an article.');

  const id = detail.id ?? article.id;
  const title = decodeHtml(detail.title || article.title || 'Version Special Livestream');
  const content = htmlToText(detail.content || detail.contents || article.content || '');
  const dateValue = detail.regDate || article.regDate;
  return {
    id, title, content, date: formatUtcDate(dateValue), publishedAt: dateValue,
    url: `${BASE_URL}/en/news/7/${id}`,
    sections: extractLivestreamSections(content),
    schedule: extractLivestreamSchedule(content, dateValue),
  };
}

async function findSpecialLivestream() {
  const article = await findLatestSpecialLivestream();
  return getSpecialLivestreamDetail(article);
}

module.exports = { findSpecialLivestream, findLatestSpecialLivestream, getSpecialLivestreamDetail, extractLivestreamSections, extractLivestreamSchedule };
