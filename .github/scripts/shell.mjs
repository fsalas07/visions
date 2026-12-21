// Edit the masthead, navigation and footer in index.html. Run this script to
// refresh checked-in static copies for local previews and no-JS readers.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
const home = readFileSync('index.html', 'utf8').replaceAll('\r\n', '\n');
const shared = ['header','footer'].map(tag => {
  const pattern = new RegExp('<'+tag+' id="site-'+tag+'"[^>]*>[\\s\\S]*?</'+tag+'>');
  const match = home.match(pattern);
  if (!match) throw Error('Missing shared <'+tag+' id="site-'+tag+'"> markup in index.html');
  const markup = match[0]
    .replaceAll('href="index.html"', 'href="/"')
    .replaceAll('src="assets/', 'src="/assets/')
    .replace(/href="pages\/([a-z-]+)\.html"/g, 'href="/pages/$1"');
  return { pattern, markup };
});
const pages = readdirSync('pages').filter(f=>f.endsWith('.html')).map(f=>'pages/'+f);
for (const file of ['index.html','404.html',...pages]) {
  const raw = readFileSync(file,'utf8');
  let html = raw.replaceAll('\r\n','\n');
  for (const {pattern,markup} of shared) {
    if (!pattern.test(html)) throw Error('Missing shared markup in '+file);
    html = html.replace(pattern, () => markup);
  }
  if (raw.includes('\r\n')) html = html.replaceAll('\n','\r\n');
  if (raw !== html) {
    if (process.argv.includes('--check')) throw Error('Run node .github/scripts/shell.mjs to update '+file);
    writeFileSync(file,html);
  }
}
