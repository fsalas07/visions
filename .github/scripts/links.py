"""Check site links against the checkout, including stories and local media."""
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urljoin, urlsplit, parse_qs, unquote
import re

redirects = {row[0].strip('/') for line in Path('_redirects').read_text().splitlines()
             if len(row := line.split()) == 3 and row[1].startswith('https://') and row[2] in ('301', '302')}
missing = set()
checked = set()

def check(raw):
    if not raw or raw.startswith(('#', 'mailto:', 'tel:')):
        return
    url = urlsplit(urljoin(base, raw.strip()))
    if url.hostname not in ('thepanthervision.com', 'www.thepanthervision.com'):
        return
    path = unquote(url.path.strip('/')) or 'index.html'
    if path in redirects or path in ('sitemap.xml', 'feed.xml'):
        return
    if path in ('pages/article', 'pages/article.html'):
        args = parse_qs(url.query)
        path = "_articles/{}/{}.md".format(args.get('section', [''])[0], args.get('slug', [''])[0])
    if path.count('/') == 1 and (Path('_articles') / path.split('/')[0]).is_dir():
        path = '_articles/' + path + '.md'
    checked.add(path)
    if not any(Path(file).is_file() for file in (path, path + '.html', path + '/index.html')):
        missing.add((str(source), path))

class Links(HTMLParser):
    def handle_starttag(self, tag, attrs):
        for key, value in attrs:
            if key in ('href', 'src', 'action', 'poster'):
                check(value)

for source in [*Path('.').glob('*.html'), *Path('pages').glob('*.html'), Path('admin/index.html'), *Path('_articles').glob('*/*.md')]:
    text = source.read_text()
    story = source.suffix == '.md'
    base = 'https://thepanthervision.com/' + ('pages/article' if story else str(source))
    Links().feed(text)
    if story:
        for match in re.finditer(r'\]\((/[^)]+?)\s*(?:"[^"]*")?\)|^image:\s*["\']?(/[^"\'\n]+)', text, re.M):
            check((match[1] or match[2]).split(' "', 1)[0])
print(f'Checked {len(checked)} destinations, {len(missing)} broken links')
for source, path in sorted(missing):
    print(source, '->', path)
if missing:
    raise SystemExit(1)
