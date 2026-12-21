import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SECURITY_HEADERS } from '../../functions/_lib/site.js';
import { SECTIONS as API_SECTIONS } from '../../workers/visions-api/worker.js';
import { escapeWorkflowCommand, validateStoryHtml } from './build.mjs';
import { SECTIONS as PUBLISH_SECTIONS } from './publish.mjs';

function parseRootHeaders(content) {
  const lines = content.replaceAll('\r\n', '\n').split('\n');
  const headers = {};
  let inRoot = false;
  for (const line of lines) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    if (!/^\s/.test(line)) {
      inRoot = line.trim() === '/*';
      continue;
    }
    if (!inRoot) continue;
    const idx = line.indexOf(':');
    assert(idx > 0, `Malformed header line: ${line}`);
    headers[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
  }
  return headers;
}

test('_headers root policy matches functions/_lib/site.js SECURITY_HEADERS', () => {
  const fromFile = parseRootHeaders(readFileSync('_headers', 'utf8'));
  assert.deepEqual(fromFile, SECURITY_HEADERS);
});

test('publish.mjs SECTIONS matches workers/visions-api/worker.js SECTIONS', () => {
  assert.deepEqual([...PUBLISH_SECTIONS].sort(), [...API_SECTIONS].sort());
});

test('build.mjs validateStoryHtml allows safe markup and approved embeds only', () => {
  assert.doesNotThrow(() => validateStoryHtml('<p>Hello <a href="https://thepanthervision.com">link</a></p>'));
  assert.doesNotThrow(() => validateStoryHtml('<div class="flourish-embed" data-src="visualisation/1"><script src="https://public.flourish.studio/resources/embed.js"></script></div>'));
  assert.doesNotThrow(() => validateStoryHtml('<iframe src="https://www.youtube-nocookie.com/embed/abc" allowfullscreen></iframe>'));
  assert.doesNotThrow(() => validateStoryHtml('<iframe src="https://www.canva.com/design/abc/view?embed"></iframe>'));
  assert.doesNotThrow(() => validateStoryHtml('<iframe src="https://flo.uri.sh/visualisation/123/embed"></iframe>'));

  const blocked = [
    '<h1>Heading</h1>',
    '<script>alert(1)</script>',
    '<script src="https://public.flourish.studio/other.js"></script>',
    '<script src="https://public.flourish.studio/resources/embed.js">x</script>',
    '<script src="https://public.flourish.studio/resources/embed.js">',
    '<iframe src="https://evil.example/embed"></iframe>',
    '<iframe src="http://www.youtube.com/embed/abc"></iframe>',
    '<iframe srcdoc="<script>1</script>" src="https://www.youtube.com/embed/abc"></iframe>',
    '<img src="/assets/images/a.jpg" onerror="alert(1)">',
    '<p style="color:red">hi</p>',
    '<button formaction="https://evil.example">x</button>',
    '<svg onload="alert(1)"></svg>',
    '<object data="x"></object>',
    '<embed src="x">',
    '<form action="/x"></form>',
    '<style>body{}</style>',
    '<a href="javascript:alert(1)">x</a>',
    '<a href="java&#x09;script:alert(1)">x</a>',
    '<a href="data:text/html,<script>1</script>">x</a>',
    '<a href="vbscript:msgbox(1)">x</a>',
    '<script src="https://evil.example/a.js"'
  ];
  for (const sample of blocked) {
    assert.throws(() => validateStoryHtml(sample, 'test'), `Expected rejection for: ${sample}`);
  }
});

test('build.mjs escapeWorkflowCommand escapes command separators and newlines', () => {
  assert.equal(escapeWorkflowCommand('a%b\rc\nd:e,f', true), 'a%25b%0Dc%0Ad%3Ae%2Cf');
  assert.equal(escapeWorkflowCommand('a:b,c\n::error::x', false), 'a:b,c%0A::error::x');
});

test('assets/department-events.json has valid schema', () => {
  const outer = JSON.parse(readFileSync('assets/department-events.json', 'utf8'));
  assert.equal(typeof outer, 'object');
  assert.equal(typeof outer.schedule, 'string');
  const events = JSON.parse(outer.schedule);
  assert(Array.isArray(events));
  for (const ev of events) {
    assert.equal(typeof ev.department, 'string');
    assert.equal(typeof ev.title, 'string');
    assert.equal(typeof ev.start, 'string');
    assert.equal(typeof ev.end, 'string');
    if (ev.url) {
      const parsed = new URL(ev.url);
      assert.equal(parsed.protocol, 'https:');
    }
  }
});

test('.gitignore excludes handoff notes and local secret patterns', () => {
  const lines = readFileSync('.gitignore', 'utf8').split(/\r?\n/).map(l => l.trim());
  for (const entry of ['SONNET_HANDOFF.md', '_withdrawn/', '_migration/', '.env', '.env.*', '.dev.vars', '.dev.vars.*', '*.pem', '*.key']) {
    assert(lines.includes(entry), `Missing .gitignore entry: ${entry}`);
  }
});
