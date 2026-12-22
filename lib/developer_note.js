const {
  BASE_URL,
  getJson,
  decodeHtml,
  htmlToText,
  getArticleList,
  getArticleDetail,
} = require('./netmarble');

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

async function findLatestDeveloperNote() {
  // menuSeq=3: fetch only the article list during routine polling.
  const listUrl = new URL(`${BASE_URL}/api/data-list`);
  for (const [key, value] of Object.entries({
    forumId: '7dso_en', start: 0, rows: 30,
    name: 'Developer Note', tab: 'Developer Note', menuSeq: 3,
  })) listUrl.searchParams.set(key, String(value));

  const articles = getArticleList(await getJson(listUrl));
  const candidates = articles.length ? articles : [{ id: 410, menuSeq: 3 }];
  const sorted = [...candidates].sort((a, b) => Number(b.regDate || b.id || 0) - Number(a.regDate || a.id || 0));
  const article = sorted.find((item) => /developer\s*note/i.test(decodeHtml(item.title || ''))) || sorted[0];
  if (!article?.id) throw new Error('The latest Developer Note has no article ID.');
  return article;
}

async function getDeveloperNoteDetail(article) {
  if (!article?.id) throw new Error('A Developer Note article ID is required.');
  const detailUrl = new URL(`${BASE_URL}/api/data-article`);
  detailUrl.searchParams.set('forumId', '7dso_en');
  detailUrl.searchParams.set('id', String(article.id));
  detailUrl.searchParams.set('menuSeq', String(article.menuSeq ?? 3));

  const detail = getArticleDetail(await getJson(detailUrl));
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
  const id = detail.id ?? article.id;
  const url = `${BASE_URL}/en/news/${detail.menuSeq ?? article.menuSeq ?? 3}/${id}`;
  const cardContent = extractCardContent(content);
  return { title, content, date, url, id, ...cardContent };
}

async function findDeveloperNote() {
  const article = await findLatestDeveloperNote();
  return getDeveloperNoteDetail(article);
}

module.exports = { findDeveloperNote, findLatestDeveloperNote, getDeveloperNoteDetail, htmlToText, extractCardContent };
