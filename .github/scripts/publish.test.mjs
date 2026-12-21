import test from 'node:test';
import assert from 'node:assert/strict';
import { checksPassing, contentOnly, due, publish } from './publish.mjs';

const repo = { full_name: 'news/paper' };
const pr = { state: 'open', user: { login: 'reporter' }, head: { repo, ref: 'newsroom/issue', sha: 'abc' }, base: { repo, ref: 'main' } };
const approval = {
  id: 1, state: 'APPROVED', user: { login: 'editor' }, commit_id: 'abc',
  submitted_at: '2026-12-10T11:00:00Z', body: 'Publish at 2026-12-10T12:00:00Z'
};
const now = Date.parse('2026-12-10T12:00:00Z');

test('due enforces review timing, state, repo, and ignores COMMENTED reviews', () => {
  assert(due(pr, [approval], now));
  assert(due(pr, [approval, { id: 2, state: 'COMMENTED', user: { login: 'someone' }, commit_id: 'abc', body: 'looks nice' }], now));
  assert(!due(pr, [approval], now - 1));
  assert(!due(pr, [approval], now + 86400000));
  assert(!due({ ...pr, draft: true }, [approval], now));
  assert(!due({ ...pr, head: { ...pr.head, repo: { full_name: 'fork' } } }, [approval], now));
  for (const change of [
    { user: pr.user }, { state: 'CHANGES_REQUESTED' }, { state: 'DISMISSED' },
    { commit_id: 'different' }, { body: 'Approve' }, { body: 'Publish at 2026-02-30T12:00:00Z' }
  ]) {
    assert(!due(pr, [approval, { ...approval, id: 2, ...change }], now));
  }
});

test('contentOnly restricts sections and image extensions', () => {
  const story = { filename: '_articles/news/new-story.md', status: 'added' };
  assert(contentOnly([story]));
  assert(contentOnly([story, { filename: 'assets/images/photo-1.webp', status: 'added' }]));
  assert(!contentOnly([story, { filename: '_articles/evil-section/new-story.md', status: 'added' }]));
  assert(!contentOnly([{ filename: '_articles/unknown/new-story.md', status: 'added' }]));
  assert(!contentOnly([story, { filename: 'assets/images/vector.svg', status: 'added' }]));
  assert(!contentOnly([story, { ...story, filename: 'js/main.js' }]));
  assert(!contentOnly([{ ...story, status: 'removed' }]));
});

test('checksPassing uses latest run per check name and rejects failures or pending runs', () => {
  const pass = (name, id, time) => ({ id, name, app: { slug: 'github-actions' }, status: 'completed', conclusion: 'success', completed_at: time });
  const fail = (name, id, time) => ({ id, name, app: { slug: 'github-actions' }, status: 'completed', conclusion: 'failure', completed_at: time });
  assert(checksPassing([pass('validate', 1, '2026-12-10T11:10:00Z'), pass('newsroom', 2, '2026-12-10T11:10:00Z')]));
  assert(!checksPassing([pass('validate', 1, '2026-12-10T11:10:00Z'), fail('validate', 2, '2026-12-10T11:20:00Z')]));
  assert(checksPassing([fail('validate', 1, '2026-12-10T11:10:00Z'), pass('validate', 2, '2026-12-10T11:20:00Z')]));
  assert(!checksPassing([pass('validate', 1, '2026-12-10T11:10:00Z'), fail('newsroom', 2, '2026-12-10T11:15:00Z')]));
  assert(!checksPassing([pass('validate', 1, '2026-12-10T11:10:00Z'), { id: 2, name: 'newsroom', app: { slug: 'github-actions' }, status: 'in_progress', conclusion: null, started_at: '2026-12-10T11:15:00Z' }]));
  assert(!checksPassing([{ id: 1, name: 'validate', app: { slug: 'other-app' }, status: 'completed', conclusion: 'success' }]));
});

test('publish isolates failing PRs, skips mergeable=null, and ignores trailing COMMENTED review', async () => {
  const merged = [];
  const pr1 = { ...pr, number: 1, mergeable: true };
  const pr2 = { ...pr, number: 2, mergeable: null };
  const pr3 = { ...pr, number: 3, mergeable: true };
  const apiFn = async (path, body) => {
    if (path.startsWith('pulls?')) return [pr1, pr2, pr3];
    if (path === 'pulls/1/reviews?per_page=100') return [approval];
    if (path === 'pulls/2/reviews?per_page=100') return [approval];
    if (path === 'pulls/3/reviews?per_page=100') return [approval, { id: 9, state: 'COMMENTED', user: { login: 'note' }, commit_id: 'abc' }];
    if (path.startsWith('collaborators/')) return { permission: 'write' };
    if (path === 'pulls/1/files?per_page=100') return [{ filename: 'js/main.js', status: 'added' }];
    if (path.endsWith('/files?per_page=100')) return [{ filename: '_articles/news/ok.md', status: 'added' }];
    if (path === 'pulls/1') return pr1;
    if (path === 'pulls/2') return pr2;
    if (path === 'pulls/3') return pr3;
    if (path.endsWith('/check-runs?per_page=100')) return { check_runs: [{ id: 1, name: 'validate', app: { slug: 'github-actions' }, status: 'completed', conclusion: 'success' }] };
    if (path === 'pulls/3/merge') { merged.push({ path, body }); return { merged: true }; }
    throw Error('Unexpected path: ' + path);
  };
  await assert.rejects(() => publish({ apiFn, nowFn: () => now, repo: 'news/paper' }), /#1: Review files on #1 manually/);
  assert.deepEqual(merged, [{ path: 'pulls/3/merge', body: { sha: 'abc', merge_method: 'squash' } }]);
});

test('publish rejects paginated rel="next" responses from default fetch wrapper', async () => {
  const prevFetch = globalThis.fetch;
  const prevRepo = process.env.GITHUB_REPOSITORY;
  const prevToken = process.env.GITHUB_TOKEN;
  process.env.GITHUB_REPOSITORY = 'news/paper';
  process.env.GITHUB_TOKEN = 'dummy';
  globalThis.fetch = async () => new Response('[]', {
    status: 200,
    headers: { 'Content-Type': 'application/json', Link: '<https://api.github.com/next>; rel="next"' }
  });
  try {
    await assert.rejects(() => publish({ nowFn: () => now }), /Review pulls\?state=open&base=main&per_page=100 manually/);
  } finally {
    globalThis.fetch = prevFetch;
    if (prevRepo === undefined) delete process.env.GITHUB_REPOSITORY; else process.env.GITHUB_REPOSITORY = prevRepo;
    if (prevToken === undefined) delete process.env.GITHUB_TOKEN; else process.env.GITHUB_TOKEN = prevToken;
  }
});
