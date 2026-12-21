// Prepare a draft only. No subscriber information or delivery credentials.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { EDITORIAL_SECTIONS, smartQuotes } from '../../functions/_lib/render.js';
import { SITE_NAME, SITE_URL, escapeHtml } from '../../functions/_lib/site.js';

const end = Date.parse(process.argv[2] || new Date().toISOString());
if (!Number.isFinite(end)) throw Error('Expected an ISO date');
const stories = EDITORIAL_SECTIONS.flatMap(section =>
  JSON.parse(readFileSync(`published/${section}-list.json`, 'utf8')))
  .filter(a => a.homepage_priority !== 'Hidden' && Date.parse(a.date) <= end
    && Date.parse(a.date) > end - 7 * 86400000)
  .sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
const date = new Date(end).toLocaleDateString('en-US', {
  timeZone: 'America/New_York', dateStyle: 'long'
});
const subject = `${SITE_NAME} | Week ending ${date}`;
mkdirSync('newsletter-draft', { recursive: true });
if (!stories.length) {
  writeFileSync('newsletter-draft/skip.txt', `${subject}\nNo new stories this week. Skip this issue.\n`);
} else {
  const validStories = stories.filter(a => typeof a.url === 'string' && a.url.startsWith('/') && !a.url.startsWith('//'));
  const text = validStories.map(a => `${smartQuotes(a.title)}\nBy ${a.author}\n${smartQuotes(a.summary)}\n${SITE_URL}${a.url}`);
  writeFileSync('newsletter-draft/issue.txt', [subject, ...text].join('\n\n'));
  const cards = validStories.map(a => `<article style="border-top:1px solid #ccc;padding:16px 0">
    <span style="color:#a31019;font:bold 13px Arial,sans-serif;text-transform:uppercase">${escapeHtml(a.section.replaceAll('-', ' '))}</span>
    <h2 style="font:bold 24px Georgia,serif;margin:6px 0"><a style="color:#161616" href="${escapeHtml(SITE_URL + a.url)}">${escapeHtml(smartQuotes(a.title))}</a></h2>
    <small>By ${escapeHtml(a.author)}</small>
    <p style="font:17px/1.5 Georgia,serif">${escapeHtml(smartQuotes(a.summary))}</p></article>`);
  writeFileSync('newsletter-draft/issue.html', `<!doctype html><html lang="en"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(subject)}</title></head>
    <body style="margin:0;padding:0;background:#ffffff;color:#161616">
    <main style="max-width:600px;margin:auto;padding:20px;font-family:Arial,sans-serif;border-top:5px solid #bb1119">
    <h1 style="font:bold 34px Georgia,serif;margin-bottom:6px">${escapeHtml(SITE_NAME)}</h1>
    <p>Weekly edition · ${escapeHtml(date)}</p>${cards.join('')}
    <a href="${escapeHtml(SITE_URL)}/pages/search?archive=1">Browse the story archive</a></main></body></html>`);
}
console.log(stories.length, 'stories in the past seven days');
