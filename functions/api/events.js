// Server-cached proxy for PCCC campus events + local department events.
// GET /api/events?start_date=YYYY-MM-DD&end_date=YYYY-MM-DD
import { SITE_URL, safeUrl } from '../_lib/site.js';

const PCCC_EVENTS_API = 'https://pccc.edu/wp-json/tribe/events/v1/events';
const FETCH_TIMEOUT_MS = 5000;
const MAX_PAGES = 10;
const MAX_RANGE_DAYS = 62;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const JSON_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'X-Content-Type-Options': 'nosniff'
};

function isValidIsoDate(s) {
  if (!ISO_DATE_RE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !isNaN(d) && d.toISOString().slice(0, 10) === s;
}

function defaultMonthRange() {
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/New_York' });
  const [y, m] = today.slice(0, 7).split('-').map(Number);
  const start = `${y}-${String(m).padStart(2, '0')}-01`;
  const last = new Date(Date.UTC(y, m, 0));
  const end = last.toISOString().slice(0, 10);
  return { start, end };
}

function jsonOut(body, status, cacheControl) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...JSON_HEADERS, 'Cache-Control': cacheControl }
  });
}

async function loadDepartments(env) {
  if (!env?.ASSETS) return [];
  try {
    const res = await env.ASSETS.fetch(`${SITE_URL}/assets/department-events.json`);
    if (!res.ok) return [];
    const payload = await res.json();
    const list = Array.isArray(payload)
      ? payload
      : (typeof payload?.schedule === 'string' ? JSON.parse(payload.schedule || '[]') : []);
    if (!Array.isArray(list)) return [];
    return list
      .filter(e => e && typeof e.start === 'string' && typeof e.title === 'string' && e.start && e.title)
      .map(e => ({
        title: e.title,
        department: typeof e.department === 'string' ? e.department : '',
        location: typeof e.location === 'string' ? e.location : '',
        url: (() => { const u = safeUrl(e.url); return u.startsWith('https://') ? u : ''; })(),
        start: e.start,
        end: typeof e.end === 'string' && e.end ? e.end : e.start,
        ...(typeof e.recurrence === 'string' && e.recurrence ? { recurrence: e.recurrence } : {})
      }));
  } catch {
    return [];
  }
}

export async function onRequestGet({ request, waitUntil, env }) {
  const url = new URL(request.url);
  const defaults = defaultMonthRange();
  const start = url.searchParams.has('start_date') ? (url.searchParams.get('start_date') || '') : defaults.start;
  const end = url.searchParams.has('end_date') ? (url.searchParams.get('end_date') || '') : defaults.end;

  if (!isValidIsoDate(start) || !isValidIsoDate(end)) {
    return jsonOut({ error: 'Invalid start_date or end_date' }, 400, 'no-store');
  }
  const rangeDays = (Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86400000;
  if (rangeDays < 0 || rangeDays > MAX_RANGE_DAYS) {
    return jsonOut({ error: 'Date range must be between 0 and 62 days' }, 400, 'no-store');
  }

  const cache = caches.default;
  const cacheKey = new Request(`${SITE_URL}/api/events?start_date=${start}&end_date=${end}`);
  const cached = await cache.match(cacheKey);
  if (cached) return cached;

  const departmentsPromise = loadDepartments(env);
  const events = [];
  try {
    for (let page = 1; page <= MAX_PAGES; page++) {
      const query = new URLSearchParams({
        start_date: start,
        end_date: `${end} 23:59:59`,
        per_page: '50',
        page: String(page)
      });
      const res = await fetch(`${PCCC_EVENTS_API}?${query}`, {
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        headers: { Accept: 'application/json', 'User-Agent': 'thepanthervision-events-proxy' }
      });
      if (!res.ok) throw new Error(`upstream ${res.status}`);
      const data = await res.json();
      if (!Array.isArray(data?.events)) throw new Error('malformed events payload');
      events.push(...data.events.filter(e =>
        e && typeof e.url === 'string' && /^https:\/\/pccc\.edu\//.test(e.url) &&
        typeof e.start_date === 'string' && e.start_date &&
        typeof e.end_date === 'string' && e.end_date
      ));
      const totalPages = Math.min(Number(data.total_pages) || 1, MAX_PAGES);
      if (page >= totalPages) break;
    }
  } catch {
    const departments = await departmentsPromise;
    return jsonOut({ error: 'Events upstream unavailable', events: [], departments }, 502, 'no-store');
  }

  const departments = await departmentsPromise;
  const response = jsonOut(
    { events, departments },
    200,
    'public, max-age=0, s-maxage=900, stale-while-revalidate=1800'
  );
  waitUntil(cache.put(cacheKey, response.clone()));
  return response;
}

export const onRequestHead = onRequestGet;
