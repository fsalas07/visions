// Cloudflare Pages builds this copy from the same commit as the site.
// No access token, network, or third-party dependencies needed.
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { parseArticleFile, byDateDesc, SECTIONS } from '../../workers/visions-api/worker.js';

const out = 'published';
mkdirSync(out, { recursive: true });
copyFileSync("functions/_lib/marked.esm.js", out + "/marked.esm.js");
let count = 0;
for (const section of SECTIONS) {
  const dir = `_articles/${section}`;
  const stories = readdirSync(dir).filter(file => file.endsWith('.md')).map(file => {
    const text = readFileSync(`${dir}/${file}`, 'utf8');
    const story = parseArticleFile(text, section, file.slice(0, -3));
    if (!story?.title || !Number.isFinite(Date.parse(story.date))) throw Error(`Check title and date in ${dir}/${file}`);
    return story;
  }).sort(byDateDesc);
  if (section === 'news') {
    const ticker = stories.slice(0, 10).map(({ title, date, slug, tags, homepage_priority }) =>
      ({ title, date, slug, tags, homepage_priority }));
    writeFileSync(`${out}/ticker.json`, JSON.stringify(ticker));
  }
  count += stories.length;
  writeFileSync(`${out}/${section}.json`, JSON.stringify(stories));
  writeFileSync(`${out}/${section}-list.json`, JSON.stringify(stories.map(({ body, ...fields }) => fields)));
}
if (!count) throw Error('No stories found');
console.log(`Built ${count} stories in ${SECTIONS.size} sections`);
