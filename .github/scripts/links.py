"""Check site links against the checkout, including stories and local media."""
from html import unescape
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urljoin, urlsplit, parse_qs, unquote
import re

redirects = {row[0].strip('/') for line in Path('_redirects').read_text(encoding='utf-8').splitlines()
             if len(row := line.split()) == 3 and row[1].startswith('https://') and row[2] in ('301', '302')}
missing = set()
bad_schemes = set()
checked = set()
DANGEROUS_SCHEMES = ('javascript:', 'vbscript:', 'data:')

def is_dangerous_scheme(raw):
    cleaned = re.sub(r'[\x00-\x20\x7f]+', '', unescape(raw)).lower()
    return cleaned.startswith(DANGEROUS_SCHEMES)

def check(raw):
    if not raw:
        return
    if is_dangerous_scheme(raw):
        bad_schemes.add((str(source), raw.strip()))
        return
    if raw.startswith(('#', 'mailto:', 'tel:')):
        return
    url = urlsplit(urljoin(base, raw.strip()))
    if url.hostname not in ('thepanthervision.com', 'www.thepanthervision.com'):
        return
    path = unquote(url.path.strip('/')) or 'index.html'
    if root_dir is not None:
        checked.add(f'{root_dir}/{path}')
        target = root_dir / path
        if not any(f.is_file() for f in (target, Path(f'{target}.html'), target / 'index.html')):
            missing.add((str(source), f'{root_dir}/{path}'))
        return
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

sources = [
    *Path('.').glob('*.html'),
    *Path('pages').glob('*.html'),
    Path('admin/index.html'),
    Path('admin/edition.html'),
    Path('workers/newsroom/public/index.html'),
    *Path('_articles').glob('*/*.md'),
]
for source in sources:
    text = source.read_text(encoding='utf-8')
    story = source.suffix == '.md'
    root_dir = Path('workers/newsroom/public') if source == Path('workers/newsroom/public/index.html') else None
    if root_dir is not None:
        base = 'https://thepanthervision.com/index.html'
    else:
        base = 'https://thepanthervision.com/' + ('pages/article' if story else str(source))
    Links().feed(text)
    if story:
        for match in re.finditer(r'\]\(([^)\s]+)\s*(?:"[^"]*")?\)|^image:\s*["\']?([^\n"\']+)', text, re.M):
            target = (match[1] or match[2]).split(' "', 1)[0]
            if target.startswith('/') or is_dangerous_scheme(target):
                check(target)

print(f'Checked {len(checked)} destinations, {len(missing)} broken links, {len(bad_schemes)} unsafe schemes')
for source, path in sorted(missing):
    print(source, '->', path)
for source, raw in sorted(bad_schemes):
    print(source, '-> UNSAFE SCHEME:', raw)
if missing or bad_schemes:
    raise SystemExit(1)
