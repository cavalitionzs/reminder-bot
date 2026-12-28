const {
  BASE_URL, getJson, decodeHtml, htmlToText, getArticleList, getArticleDetail, formatUtcDate,
} = require('./netmarble');

const FORUM_ID = '7dso_en';
const MENU_SEQ = 2;
const PAGE_SIZE = 50;
const MAX_PAGES = 6;

async function findLatestMaintenanceUpdate() {
  const byId = new Map();
  for (let page = 0; page < MAX_PAGES; page++) {
    const url = new URL(`${BASE_URL}/api/data-list`);
    for (const [key, value] of Object.entries({
      forumId: FORUM_ID,
      start: page * PAGE_SIZE,
      rows: PAGE_SIZE,
      name: 'Notices',
      tab: 'Notices',
      menuSeq: MENU_SEQ,
    })) url.searchParams.set(key, String(value));

    const articles = getArticleList(await getJson(url));
    if (!articles.length) break;
    for (const item of articles) {
      if (item?.id == null) continue;
      const menuSeq = Number(item.menuSeq ?? MENU_SEQ);
      if (menuSeq !== MENU_SEQ) continue;
      if (!/maintenance/i.test(decodeHtml(item.title || ''))) continue;
      byId.set(String(item.id), { ...item, menuSeq });
    }
    if (articles.length < PAGE_SIZE) break;
  }

  const article = [...byId.values()].sort((a, b) =>
    Number(b.regDate || b.id || 0) - Number(a.regDate || a.id || 0)
  )[0];
  if (!article) throw new Error('No Maintenance article was found in Notices (menuSeq=2).');
  return article;
}

async function getMaintenanceUpdateDetail(article) {
  if (!article?.id) throw new Error('A Maintenance article ID is required.');
  const detailUrl = new URL(`${BASE_URL}/api/data-article`);
  detailUrl.searchParams.set('forumId', FORUM_ID);
  detailUrl.searchParams.set('id', String(article.id));
  detailUrl.searchParams.set('menuSeq', String(article.menuSeq ?? MENU_SEQ));

  const detail = getArticleDetail(await getJson(detailUrl));
  if (!detail) throw new Error(`Maintenance detail API returned no article for id=${article.id}.`);
  const id = detail.id ?? article.id;
  const menuSeq = Number(detail.menuSeq ?? article.menuSeq ?? MENU_SEQ);
  const title = decodeHtml(detail.title || article.title || 'Maintenance Schedule');
  const content = htmlToText(detail.content || detail.contents || article.content || '');
  if (!content) throw new Error(`Maintenance article ${id} has no readable content.`);
  const publishedAt = detail.regDate || article.regDate;
  return {
    id, menuSeq, title, content, date: formatUtcDate(publishedAt), publishedAt,
    url: `${BASE_URL}/en/news/${menuSeq}/${id}`,
  };
}

async function findMaintenanceUpdate() {
  const article = await findLatestMaintenanceUpdate();
  return getMaintenanceUpdateDetail(article);
}

module.exports = { findLatestMaintenanceUpdate, getMaintenanceUpdateDetail, findMaintenanceUpdate };
