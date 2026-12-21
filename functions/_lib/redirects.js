// Central manifest of moved or renamed article permalinks.
// Map key: "<from-section>/<from-slug>" -> { section, slug }.
const ARTICLE_REDIRECTS = Object.assign(Object.create(null), {
  'off-campus/marcal-job-fair-pccc-2019': { section: 'news', slug: 'marcal-job-fair-pccc-2019' },
  'off-campus/marcal-paper-mill-fire-2019': { section: 'news', slug: 'marcal-paper-mill-fire-2019' }
});

// Returns the relative target path for a moved article, or null.
export function lookupArticleRedirect(section, slug) {
  const target = ARTICLE_REDIRECTS[`${section}/${slug}`];
  if (!target) return null;
  return `/${encodeURIComponent(target.section)}/${encodeURIComponent(target.slug)}`;
}
