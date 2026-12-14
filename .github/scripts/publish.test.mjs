import assert from 'node:assert/strict';
import { due, contentOnly } from './publish.mjs';
const repo = { full_name: 'news/paper' };
const pr = { state: 'open', user: { login: 'reporter' }, head: { repo, ref: 'newsroom/issue', sha: 'abc' }, base: { repo, ref: 'main' } };
const approval = { state: 'APPROVED', user: { login: 'editor' }, commit_id: 'abc',
  submitted_at: '2026-12-10T11:00:00Z', body: 'Publish at 2026-12-10T12:00:00Z' };
const now = Date.parse('2026-12-10T12:00:00Z');
assert(due(pr, [approval], now));
assert(!due(pr, [approval], now - 1));
assert(!due(pr, [approval], now + 86400000));
assert(!due({ ...pr, draft: true }, [approval], now));
assert(!due({ ...pr, head: { ...pr.head, repo: { full_name: 'fork' } } }, [approval], now));
for (const change of [{ user: pr.user }, { state: 'CHANGES_REQUESTED' }, { commit_id: 'different' }, { body: 'Approve' }]) {
  assert(!due(pr, [approval, { ...approval, ...change }], now));
}
const story = { filename: '_articles/news/new-story.md', status: 'added' };
assert(contentOnly([story]));
assert(!contentOnly([story, { ...story, filename: 'js/main.js' }]));
assert(!contentOnly([{ ...story, status: 'removed' }]));
assert(!due(pr, [approval, {...approval,state:'DISMISSED'}], now));
