// Fail the scheduled job if production is unavailable or serving empty shells.
const origin = 'https://thepanthervision.com';
const newsroomOrigin = 'https://newsroom.thepanthervision.com';

function checkHeaders(path, headers, expectedFrame = 'SAMEORIGIN') {
  const nosniff = headers.get('x-content-type-options');
  if (nosniff?.toLowerCase() !== 'nosniff') throw Error(`${path} missing X-Content-Type-Options: nosniff`);
  if (!headers.get('referrer-policy')) throw Error(`${path} missing Referrer-Policy`);
  const frame = headers.get('x-frame-options');
  if (!frame || frame.toUpperCase() !== expectedFrame) throw Error(`${path} X-Frame-Options expected ${expectedFrame}, got ${frame}`);
}

async function check(path, validate, { redirect = 'follow', expectStatus = 200 } = {}) {
  let problem;
  for (let round = 0; round < 3; round++) {
    try {
      const res = await fetch(origin + path, { redirect, signal: AbortSignal.timeout(15000) });
      if (redirect === 'follow' && new URL(res.url).origin !== origin) {
        throw Error(`${path} redirected off origin to ${res.url}`);
      }
      const body = await res.text();
      if (res.status === expectStatus) {
        validate(body, res);
        return body;
      }
      problem = `${path} returned ${res.status} (expected ${expectStatus}, ${body.length} characters, ${res.url})`;
    } catch (error) { problem = `${path} ${error.message}`; }
    if (round < 2) await new Promise(resolve => setTimeout(resolve, 5000));
  }
  throw Error(problem);
}

const expectPattern = (path, pattern, frame) => (body, res) => {
  if (!pattern.test(body)) throw Error(`${path} missing expected content (${body.length} characters)`);
  if (frame) checkHeaders(path, res.headers, frame);
};

const home = await check('/', expectPattern('/', /id="hero"[^>]*data-ssr/, 'SAMEORIGIN'));
const slug = home.match(/href="(\/(?:news|features|opinion|arts-culture|sports|off-campus|data|multimedia|campus-announcements)\/[^"]+)"/)?.[1];
if (!slug) throw Error('Missing front-page story');
const storyPath = slug.replaceAll('&amp;', '&');

await Promise.all([
  check(storyPath, expectPattern(storyPath, /id="article-body"/, 'SAMEORIGIN')),
  check('/pages/news', expectPattern('/pages/news', /id="section-main"[^>]*data-ssr/, 'SAMEORIGIN')),
  check('/pages/events', expectPattern('/pages/events', /id="agenda"/, 'SAMEORIGIN')),
  check('/feed.xml', expectPattern('/feed.xml', /<item>/)),
  check('/sitemap.xml', expectPattern('/sitemap.xml', /<loc>[^<]+\/news\/[^<]+/)),
  check('/news-sitemap.xml', expectPattern('/news-sitemap.xml', /<urlset\b[^>]*xmlns:news=/)),
  check('/published/news-list.json', body => {
    const data = JSON.parse(body);
    if (!Array.isArray(data) || !data.length || typeof data[0]?.title !== 'string') throw Error('Invalid news-list.json');
  }),
  check('/assets/department-events.json', body => {
    const outer = JSON.parse(body);
    const list = Array.isArray(outer) ? outer : JSON.parse(outer.schedule || '[]');
    if (!Array.isArray(list)) throw Error('Invalid department-events.json');
  }),
  check('/admin/', expectPattern('/admin/', /decap-cms/, 'DENY')),
  check('/admin/edition', expectPattern('/admin/edition', /Edition builder/, 'DENY')),
  check('/newsroom', (_body, res) => {
    const loc = res.headers.get('location');
    if (!loc || new URL(loc, origin).origin !== newsroomOrigin) {
      throw Error(`/newsroom redirected to unexpected target: ${loc}`);
    }
  }, { redirect: 'manual', expectStatus: 302 }),
]);
console.log('Production checks passed');
