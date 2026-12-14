// Story templates for the server-rendered homepage (functions/index.js) and
// section fronts (functions/pages/[section].js).
//
// These mirror js/main.js (storyImage, storyByline, storyRow, aboveStory,
// latestBlock, renderTopStories, renderOpinionSidebar, renderLargeStrip,
// renderSmallStrip, renderSectionPage). The browser only uses its copies when
// the server render was unavailable, but both must produce the same markup:
// change them together.
import { escapeHtml } from './site.js';

export const EDITORIAL_SECTIONS = ['news', 'sports', 'opinion', 'features', 'multimedia', 'data',
  'arts-culture', 'off-campus', 'campus-announcements'];

// Reuse the existing News listing on the front page and section fronts.
// A JSON data block keeps CMS text out of markup, including </script> in a title.
export function tickerData(news) {
  const items = news?.slice(0, 10).map(({ title, ticker_title, date, slug, tags, homepage_priority }) =>
    ({ title, ticker_title, date, slug, tags, homepage_priority }));
  return { element(el) {
    if (!items) return;
    const json = JSON.stringify(items).replace(/</g, '\\u003c');
    el.setInnerContent(`<script type="application/json">${json}</script>`, { html: true });
  } };
}

const SECTION_LABELS = {
  'arts-culture': 'ARTS &amp; CULTURE',
  'campus-announcements': 'CAMPUS ANNOUNCEMENTS'
};

export function sectionLabel(section) {
  return SECTION_LABELS[section] || escapeHtml(section.toUpperCase());
}

export function smartQuotes(s) {
  return String(s ?? '')
    .replace(/'(?=\d\d(s|\b))/g, '\u2019')
    .replace(/(^|[\s(\[{\u2014\u2013-])"/g, '$1\u201C').replace(/"/g, '\u201D')
    .replace(/(^|[\s(\[{\u2014\u2013-])'/g, '$1\u2018').replace(/'/g, '\u2019');
}

// The server has no reader time zone, so dates are the newsroom's (Paterson).
const TZ = 'America/New_York';
const yearOf = d => new Intl.DateTimeFormat('en-US', { year: 'numeric', timeZone: TZ }).format(d);

export function timeAgo(dateStr) {
  const date = new Date(dateStr);
  if (isNaN(date)) return '';
  const now = new Date();
  const seconds = (now - date) / 1000;
  if (seconds >= 0 && seconds < 86400) {
    const ago = (n, unit) => `${n} ${unit}${n === 1 ? '' : 's'} ago`;
    if (seconds < 3600) return ago(Math.max(1, Math.floor(seconds / 60)), 'minute');
    return ago(Math.floor(seconds / 3600), 'hour');
  }
  const options = { month: 'long', day: 'numeric', timeZone: TZ };
  if (yearOf(date) !== yearOf(now)) options.year = 'numeric';
  return date.toLocaleDateString('en-US', options);
}

// Responsive images (mirrors js/main.js): /cdn-cgi/image only exists on the
// live domain, so each request says which host it is for before rendering.
// Rendering is synchronous, so the setting can't leak between requests.
let resizeImages = false;
export function setImageHost(hostname) {
  resizeImages = /^(www\.)?thepanthervision\.com$/.test(hostname);
}
const IMAGE_WIDTHS = [480, 800, 1200, 1600];
// Widest each slot gets on desktop (measured); phones show photos full width.
export const IMAGE_SIZES = {
  card: '(max-width: 767px) calc(100vw - 30px), 340px',
  medium: '(max-width: 767px) calc(100vw - 30px), 490px',
  lead: '(max-width: 767px) calc(100vw - 30px), 780px'
};

// The site's own photo path, URL-encoded for /cdn-cgi/image, or '' when the
// photo can't be resized here.
function resizablePath(src) {
  const path = String(src || '').trim();
  if (!resizeImages || !/^\/assets\/images\/[^?#]+\.(jpe?g|png|webp|avif)$/i.test(path)) return '';
  try { return encodeURI(decodeURI(path)).replace(/,/g, '%2C'); } catch { return ''; }
}

// Story photos: their CSS width is fixed (width: 100%), so the browser can
// pick a copy from srcset.
export function responsiveAttrs(src, sizes) {
  const url = resizablePath(src);
  if (!url) return '';
  const srcset = IMAGE_WIDTHS.map(w => `/cdn-cgi/image/width=${w},fit=scale-down,format=auto,onerror=redirect${url} ${w}w`).join(', ');
  return ` srcset="${escapeHtml(srcset)}" sizes="${sizes}"`;
}

// Article photos (hero and body) display at their own size, up to the column
// width. A srcset would change that size for photos narrower than the column,
// so they get one copy capped at 1440px (2x the column) instead.
export function cappedSrc(src) {
  const url = resizablePath(src);
  return url ? `/cdn-cgi/image/width=1440,fit=scale-down,format=auto,onerror=redirect${url}` : src;
}

export function resizeBodyImages(html) {
  return html.replace(/(<img\b[^>]*?\ssrc=")([^"]*)"/gi, (m, before, src) =>
    `${before}${escapeHtml(cappedSrc(src.replace(/&amp;/g, '&')))}"`);
}

function storyImage(a, url, lazy, priority, sizes = IMAGE_SIZES.card) {
  const source = a.image?.trim();
  if (!source) return '';
  const loading = lazy ? ' loading="lazy" decoding="async"' : '';
  const fetchPriority = priority ? ' fetchpriority="high"' : lazy ? ' fetchpriority="low"' : '';
  return `<a href="${escapeHtml(url)}" class="story-thumb"><img src="${escapeHtml(source)}"${responsiveAttrs(source, sizes)} alt="${escapeHtml(a.title)}" class="story-img"${loading}${fetchPriority} /></a>`;
}

function storyByline(a, withTime) {
  const time = withTime ? ` <span class="meta-divider">|</span> <span class="story-time">${timeAgo(a.date)}</span>` : '';
  return `<div class="story-byline">${escapeHtml(a.author)}${time}</div>`;
}

export function storyRow(a, url, section, { kicker = true } = {}) {
  return `
    <article class="story story-row">
      ${storyImage(a, url, true)}
      <div class="story-text">
        ${kicker ? `<div class="story-meta"><span class="section-tag">${sectionLabel(section)}</span> <span class="meta-divider">|</span> <span class="story-time">${timeAgo(a.date)}</span></div>` : ''}
        <h2 class="story-headline"><a href="${escapeHtml(url)}">${escapeHtml(a.title)}</a></h2>
        ${storyByline(a, !kicker)}
        ${a.summary ? `<p class="story-abstract">${escapeHtml(a.summary)}</p>` : ''}
      </div>
    </article>`;
}

export function aboveStory(a, { size, image, imageFirst = false, abstract, kicker, heading = 'h3', lazy = false, priority = false }) {
  const kick = kicker ? ` <span class="meta-divider">|</span> <span class="section-tag">${sectionLabel(a.section)}</span>` : '';
  const img = image ? storyImage(a, a.url, lazy, priority, IMAGE_SIZES[{ lg: 'lead', md: 'medium' }[size] || 'card']) : '';
  const dek = a.summary && (abstract || image)
    ? `<p class="story-abstract${abstract ? '' : ' story-abstract-without-photo'}">${escapeHtml(a.summary)}</p>`
    : '';
  const archive = Date.now() - Date.parse(a.date) > 180 * 86400000;
  const note = archive && size === 'sm' ? '<span class="archive-note">From the archive</span>' : '';
  return `
    <article class="story story-above story-${size}${imageFirst ? ' image-first' : ''}">
      ${note}<${heading} class="story-headline"><a href="${escapeHtml(a.url)}">${escapeHtml(a.title)}</a></${heading}>
      <div class="story-byline">${escapeHtml(a.author)}${kick} <span class="meta-divider">|</span> <span class="story-time">${timeAgo(a.date)}</span></div>
      ${img}
      ${dek}
    </article>`;
}

export function latestBlock(articles) {
  return `
    <h3 class="sidebar-subheader">Latest</h3>
    <div class="sidebar-items">${articles.map(a => `
      <article class="story story-hed">
        <h3 class="story-headline"><a href="${escapeHtml(a.url)}">${escapeHtml(a.title)}</a></h3>
        ${storyByline(a, false)}
      </article>`).join('')}
    </div>`;
}

const byDateDesc = (a, b) => new Date(b.date) - new Date(a.date);

// ── HOMEPAGE ──
// lists: Map of section -> articles, "Hidden" stories already removed.
// Returns the inner HTML for each container, or null where main.js would
// hide the block (every story already shown higher up).
export function renderHome(lists) {
  const used = new Set();
  const key = a => `${a.section}-${a.slug}`;
  const getUnused = articles => articles.filter(a => !used.has(key(a)));
  const markUsed = articles => articles.forEach(a => used.add(key(a)));

  // Opinion sidebar (renderOpinionSidebar): Lead/Secondary stay for the top.
  let heroRight = '';
  const opinion = getUnused((lists.get('opinion') || []).filter(a => (a.homepage_priority || 'Normal') === 'Normal')).slice(0, 5);
  if (opinion.length) {
    markUsed(opinion);
    heroRight = `<h2 id="opinion-label">Opinion</h2>${opinion.map(a => `
    <div class="opinion-article">
      <h3 class="opinion-headline"><a href="${escapeHtml(a.url)}">${escapeHtml(a.title)}</a></h3>
      <p class="opinion-author">${escapeHtml(a.author)}</p>
    </div>
  `).join('')}`;
  }

  // Top stories (renderTopStories): priority tier first, then newest.
  const RANK = { Lead: 0, Secondary: 1, Normal: 2 };
  const sorted = [...lists.values()].flat().sort((a, b) =>
    ((RANK[a.homepage_priority] ?? 2) - (RANK[b.homepage_priority] ?? 2)) || byDateDesc(a, b));
  let heroLeft = '';
  const picked = getUnused(sorted).slice(0, 7);
  if (picked.length) {
    markUsed(picked);
    const [lead, ...rest] = picked;
    const side = rest.slice(0, 2);
    const more = rest.slice(2);
    heroLeft = `
    <div class="top-row top-row-1">
      <div class="top-col top-col-lead">
        ${aboveStory(lead, { size: 'lg', image: true, imageFirst: true, abstract: true, kicker: true, heading: 'h2', priority: true })}
      </div>
      ${side.length ? `<div class="top-col top-col-side">
        ${side.map(a => aboveStory(a, { size: 'md', image: false, abstract: true, kicker: true, heading: 'h2' })).join('')}
      </div>` : ''}
    </div>
    ${more.length ? `<div class="front-page-grid">
      ${more.map(a => aboveStory(a, { size: 'sm', image: true, imageFirst: true, abstract: false, kicker: true, heading: 'h2', lazy: true })).join('')}
    </div>` : ''}`;
  }

  // News strip (renderLargeStrip).
  let news = null;
  const newsUnused = getUnused(lists.get('news') || []);
  if (newsUnused.length) {
    const [featured, ...rest4] = newsUnused.slice(0, 5);
    markUsed([featured, ...rest4]);
    news = {
      featured: aboveStory(featured, { size: 'lg', image: true, imageFirst: true, abstract: true, kicker: false, lazy: true }),
      list: rest4.map(a => aboveStory(a, { size: 'md', image: false, abstract: false, kicker: false })).join('')
    };
  }

  // Section roundups (renderSmallStrip), in the same order as main.js.
  const small = {};
  for (const [section, id] of [['sports', 'sports-strip'], ['features', 'features-strip'],
    ['arts-culture', 'arts-strip'], ['off-campus', 'off-campus-strip']]) {
    const two = getUnused(lists.get(section) || []).slice(0, 2);
    markUsed(two);
    small[id] = two.length
      ? two.map(a => aboveStory(a, { size: 'sm', image: true, imageFirst: true, abstract: false, kicker: false, lazy: true })).join('')
      : null;
  }

  return { heroLeft, heroRight, news, small };
}

// ── SECTION FRONT ── (renderSectionPage)
// articles: this section's stories (null when the API failed); latest: the
// other sections' stories; layout: the page's data-layout.
export function renderSectionFront({ section, layout, articles: loaded, latest: others, requestedPage }) {
  const articles = [...(loaded || [])];
  const leadIndex = articles.findIndex(a => a.homepage_priority === 'Lead');
  if (leadIndex > 0) articles.unshift(...articles.splice(leadIndex, 1));
  const perPage = 20;
  const pageCount = Math.max(1, Math.ceil(articles.length / perPage));
  const page = Math.min(Math.max(requestedPage || 1, 1), pageCount);
  const onPage = articles.slice((page - 1) * perPage, page * perPage);
  const featured = page === 1 ? onPage[0] : null;
  const mainList = featured ? onPage.slice(1) : onPage;

  const items = mainList.map(article => layout === 'visual'
    ? aboveStory(article, { size: 'md', image: true, imageFirst: true, abstract: true, kicker: false, heading: 'h2', lazy: true })
    : storyRow(article, article.url, section, { kicker: false })).join('');
  let list = `<div class="section-stories">${items}</div>`;
  if (pageCount > 1) {
    list += `
      <nav class="section-pagination" aria-label="Section pages">
        ${page > 1 ? `<a href="?page=${page - 1}">‹ Previous</a>` : ''}
        <span>Page ${page} of ${pageCount}</span>
        ${page < pageCount ? `<a href="?page=${page + 1}">Next ›</a>` : ''}
      </nav>`;
  }

  const latest = (others || []).sort(byDateDesc).slice(0, 5);
  const listHidden = !mainList.length;
  const rightHidden = !latest.length;
  return {
    featured: featured
      ? aboveStory(featured, { size: 'lg', image: true, imageFirst: true, abstract: true, kicker: false, heading: 'h2', priority: true })
      : '',
    topHidden: !featured,
    statusHidden: articles.length > 0,
    statusText: loaded ? 'No stories have been published in this section yet.' : 'This section is temporarily unavailable. Please try again shortly.',
    list,
    listHidden,
    bodyHidden: !featured && listHidden,
    right: latest.length ? latestBlock(latest) : '',
    rightHidden,
    latestOnly: !articles.length || !latest.length,
    rowHidden: !featured && listHidden && rightHidden
  };
}
