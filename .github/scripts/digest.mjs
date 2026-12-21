// Prepare a draft only. No subscriber information or delivery credentials.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { EDITORIAL_SECTIONS, smartQuotes } from '../../functions/_lib/render.js';
import { SITE_NAME, SITE_URL, escapeHtml, hasTraversalOrBackslash } from '../../functions/_lib/site.js';

export function safeThumbnailUrl(raw) {
  const value = String(raw ?? '').trim();
  if (!value) return '';
  if (value.startsWith('/')) {
    if (value.startsWith('//') || hasTraversalOrBackslash(value)) return '';
    try {
      const u = new URL(value, SITE_URL);
      return u.origin === SITE_URL && u.protocol === 'https:' ? u.href : '';
    } catch { return ''; }
  }
  try {
    const u = new URL(value);
    if (u.protocol !== 'https:' || u.username || u.password) return '';
    return u.href;
  } catch { return ''; }
}

export function buildDigest(allStories, endMs) {
  if (!Number.isFinite(endMs)) throw Error('Expected an ISO date');
  const stories = allStories
    .filter(a => a && a.homepage_priority !== 'Hidden' && Date.parse(a.date) <= endMs && Date.parse(a.date) > endMs - 7 * 86400000)
    .filter(a => typeof a.url === 'string' && a.url.startsWith('/') && !a.url.startsWith('//') && !hasTraversalOrBackslash(a.url))
    .sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
  const date = new Date(endMs).toLocaleDateString('en-US', {
    timeZone: 'America/New_York', dateStyle: 'long'
  });
  const subject = `${SITE_NAME} | Week ending ${date}`;
  if (!stories.length) {
    return {
      count: 0, subject, date,
      skipText: `${subject}\nNo new stories this week. Skip this issue.\n`,
      text: '', html: ''
    };
  }
  const textParts = stories.map(a => {
    const mins = Number.isFinite(a.r) && a.r >= 1 ? ` · ${Math.round(a.r)} min read` : '';
    return `${smartQuotes(a.title)}\nBy ${a.author}${mins}\n${smartQuotes(a.summary)}\n${SITE_URL}${a.url}`;
  });
  const rows = stories.map(a => {
    const thumb = safeThumbnailUrl(a.image);
    const title = smartQuotes(a.title);
    const mins = Number.isFinite(a.r) && a.r >= 1 ? ` · ${Math.round(a.r)} min read` : '';
    const thumbHtml = thumb
      ? `<a href="${escapeHtml(SITE_URL + a.url)}" style="display:block;margin:8px 0 12px;text-decoration:none"><img src="${escapeHtml(thumb)}" alt="${escapeHtml(a.image_caption || title)}" width="560" style="display:block;width:100%;max-width:560px;height:auto;border:0"></a>`
      : '';
    return `<tr><td style="border-top:1px solid #d4d4d4;padding:18px 0">
      <div style="color:#a31019;font:bold 12px/1.3 Arial,sans-serif;letter-spacing:0.04em;text-transform:uppercase">${escapeHtml(String(a.section || '').replaceAll('-', ' '))}</div>
      <h2 style="font:bold 22px/1.25 Georgia,serif;margin:6px 0"><a style="color:#161616;text-decoration:none" href="${escapeHtml(SITE_URL + a.url)}">${escapeHtml(title)}</a></h2>
      <div style="color:#555555;font:13px/1.4 Arial,sans-serif;margin-bottom:8px">By ${escapeHtml(a.author)}${escapeHtml(mins)}</div>
      ${thumbHtml}
      <p style="font:16px/1.55 Georgia,serif;margin:0;color:#222222">${escapeHtml(smartQuotes(a.summary))}</p>
    </td></tr>`;
  }).join('');

  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:0;background:#f5f5f5;color:#161616">
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background:#f5f5f5">
<tr><td align="center" style="padding:20px 12px">
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="600" style="width:100%;max-width:600px;background:#ffffff;border-top:5px solid #bb1119">
<tr><td style="padding:20px">
<h1 style="font:bold 32px/1.15 Georgia,serif;margin:0 0 6px;color:#161616">${escapeHtml(SITE_NAME)}</h1>
<p style="font:14px/1.4 Arial,sans-serif;color:#555555;margin:0 0 12px">Weekly edition · ${escapeHtml(date)}</p>
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%">${rows}</table>
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%">
<tr><td style="border-top:1px solid #d4d4d4;padding:18px 0 6px;font:14px/1.5 Arial,sans-serif;color:#444444">
<p style="margin:0 0 10px"><a style="color:#a31019;font-weight:bold" href="${escapeHtml(SITE_URL)}/pages/search?archive=1">Browse the story archive</a></p>
<p style="margin:0;font-size:12px;color:#666666">Draft placeholder — replace before sending:<br>Postal address: [INSERT POSTAL MAILING ADDRESS]<br><a style="color:#666666" href="{{UNSUBSCRIBE_URL}}">Unsubscribe</a></p>
</td></tr></table>
</td></tr></table>
</td></tr></table>
</body></html>`;

  return {
    count: stories.length,
    subject,
    date,
    skipText: '',
    text: [subject, ...textParts, `Browse the story archive: ${SITE_URL}/pages/search?archive=1`].join('\n\n'),
    html
  };
}

function main() {
  const end = Date.parse(process.argv[2] || new Date().toISOString());
  if (!Number.isFinite(end)) throw Error('Expected an ISO date');
  const allStories = EDITORIAL_SECTIONS.flatMap(section =>
    JSON.parse(readFileSync(`published/${section}-list.json`, 'utf8')));
  const result = buildDigest(allStories, end);
  mkdirSync('newsletter-draft', { recursive: true });
  if (!result.count) {
    writeFileSync('newsletter-draft/skip.txt', result.skipText);
  } else {
    writeFileSync('newsletter-draft/issue.txt', result.text);
    writeFileSync('newsletter-draft/issue.html', result.html);
  }
  console.log(result.count, 'stories in the past seven days');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
