const {
  BASE_URL,
  getJson,
  decodeHtml,
  htmlToText,
  getArticleList,
  getArticleDetail,
  formatUtcDate,
} = require('./netmarble');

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
    id, title, content, date: formatUtcDate(dateValue),
    url: `${BASE_URL}/en/news/7/${id}`,
    sections: extractLivestreamSections(content),
  };
}

async function findSpecialLivestream() {
  const article = await findLatestSpecialLivestream();
  return getSpecialLivestreamDetail(article);
}

module.exports = { findSpecialLivestream, findLatestSpecialLivestream, getSpecialLivestreamDetail, extractLivestreamSections };
