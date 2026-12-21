import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDigest, safeThumbnailUrl } from './digest.mjs';

const endMs = Date.parse('2026-12-20T18:00:00Z');
const baseStory = {
  slug: 'campus-budget',
  section: 'news',
  title: 'Board approves "fall" budget <script>alert(1)</script>',
  url: '/news/campus-budget',
  date: '2026-12-18T15:00:00Z',
  author: 'Alex "Reporter"',
  summary: 'It is a "big" week for campus & students.',
  image: '/assets/images/campus.jpg',
  image_caption: 'Hall "exterior"',
  homepage_priority: 'Normal',
  r: 4
};

test('safeThumbnailUrl allows https and single-slash relative paths only', () => {
  assert.equal(safeThumbnailUrl('/assets/images/campus.jpg'), 'https://thepanthervision.com/assets/images/campus.jpg');
  assert.equal(safeThumbnailUrl('https://cdn.example.org/photo.jpg'), 'https://cdn.example.org/photo.jpg');
  for (const bad of ['http://example.com/a.jpg', 'javascript:alert(1)', 'data:image/svg+xml,<svg>', '//evil.example/a.jpg', '/assets/../secret.jpg', 'https://user:pass@example.com/a.jpg', '']) {
    assert.equal(safeThumbnailUrl(bad), '', `Expected rejection for: ${bad}`);
  }
});

test('buildDigest renders email-safe table HTML, escaped fields, reading time, and placeholders', () => {
  const result = buildDigest([
    baseStory,
    { ...baseStory, slug: 'hidden', url: '/news/hidden', homepage_priority: 'Hidden' },
    { ...baseStory, slug: 'unsafe-img', url: '/news/unsafe-img', image: 'javascript:alert(1)', title: 'No unsafe thumb' },
    { ...baseStory, slug: 'old', url: '/news/old', date: '2026-12-01T12:00:00Z' }
  ], endMs);
  assert.equal(result.count, 2);
  assert(result.html.includes('role="presentation"'));
  assert(result.html.includes('width="560"'));
  assert(result.html.includes('https://thepanthervision.com/assets/images/campus.jpg'));
  assert(!result.html.includes('<script>'));
  assert(!result.html.includes('javascript:'));
  assert(result.html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert(result.html.includes('4 min read'));
  assert(result.html.includes('[INSERT POSTAL MAILING ADDRESS]'));
  assert(result.html.includes('{{UNSUBSCRIBE_URL}}'));
  assert(result.html.includes('\u201Cbig\u201D'));
  assert(!result.html.includes('/news/hidden'));
  assert(!result.html.includes('/news/old'));
  assert(result.text.includes('\u201Cfall\u201D'));
  assert(result.text.includes('4 min read'));
  assert(result.text.includes('\u201Cbig\u201D'));
});

test('buildDigest returns skipText when no recent stories exist', () => {
  const result = buildDigest([{ ...baseStory, date: '2026-11-01T00:00:00Z' }], endMs);
  assert.equal(result.count, 0);
  assert.equal(result.html, '');
  assert.equal(result.text, '');
  assert(result.skipText.includes('No new stories this week'));
});
