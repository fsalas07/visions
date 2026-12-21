// Only merge a specifically approved, unchanged newsroom PR. Never run PR code.
import { pathToFileURL } from 'node:url';

// Keep in sync with workers/visions-api/worker.js (verified by security.test.mjs).
// Duplicated here because publish.yml uses sparse-checkout on .github/scripts only.
export const SECTIONS = new Set([
  'news', 'sports', 'opinion', 'features', 'multimedia', 'data',
  'arts-culture', 'off-campus', 'campus-announcements', 'memorial'
]);

const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const SAFE_CONCLUSIONS = new Set(['success', 'neutral', 'skipped']);

export function latestNonCommentReview(reviews) {
  return reviews.filter(r => r.state !== 'COMMENTED').at(-1);
}

export function due(pr, reviews, now) {
  if (pr.draft || pr.state !== 'open' || pr.base.ref !== 'main' ||
      pr.head.repo?.full_name !== pr.base.repo.full_name || !pr.head.ref.startsWith('newsroom/')) return false;
  const last = latestNonCommentReview(reviews);
  if (last?.state !== 'APPROVED' || last.commit_id !== pr.head.sha || last.user.login === pr.user.login) return false;
  const stamp = last.body?.trim().match(/^Publish at (\d{4}-\d\d-\d\dT\d\d:\d\d:00Z)$/)?.[1];
  const time = Date.parse(stamp);
  return Number.isFinite(time) && new Date(time).toISOString().replace('.000Z','Z') === stamp &&
    Date.parse(last.submitted_at) <= time && time <= now && now - time < 86400000;
}

export function checksPassing(checkRuns) {
  const latestByName = new Map();
  for (const run of checkRuns) {
    if (run.app?.slug !== 'github-actions' || !run.name) continue;
    const prev = latestByName.get(run.name);
    const runTime = Date.parse(run.completed_at || run.started_at || '') || 0;
    const prevTime = prev ? (Date.parse(prev.completed_at || prev.started_at || '') || 0) : -1;
    if (!prev || runTime > prevTime || (runTime === prevTime && (run.id || 0) > (prev.id || 0))) {
      latestByName.set(run.name, run);
    }
  }
  const validate = latestByName.get('validate');
  if (!validate || (validate.status && validate.status !== 'completed') || validate.conclusion !== 'success') {
    return false;
  }
  for (const run of latestByName.values()) {
    if (run.status && run.status !== 'completed') return false;
    if (!SAFE_CONCLUSIONS.has(run.conclusion)) return false;
  }
  return true;
}

async function api(path, body) {
  const repo = process.env.GITHUB_REPOSITORY || '';
  if (!REPO_PATTERN.test(repo)) throw Error('Invalid GITHUB_REPOSITORY');
  const res = await fetch(`https://api.github.com/repos/${repo}/${path}`, {
    method: body ? 'PUT' : 'GET',
    headers: {
      Authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'Content-Type': 'application/json'
    },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(10000)
  });
  if (!res.ok || res.headers.get('link')?.includes('rel="next"')) throw Error(`Review ${path} manually (${res.status})`);
  return res.json();
}

export function contentOnly(files) {
  return files.length > 0 && files.every(f => {
    if (f.status !== 'added') return false;
    const article = f.filename.match(/^_articles\/([a-z-]+)\/[a-z0-9-]+\.md$/);
    if (article) return SECTIONS.has(article[1]);
    return /^assets\/images\/[a-z0-9_-]+\.(png|webp|jpe?g|avif)$/i.test(f.filename);
  }) && files.some(f => f.filename.startsWith('_articles/'));
}

export async function publish({ apiFn = api, nowFn = () => Date.now(), repo = process.env.GITHUB_REPOSITORY } = {}) {
  if (!REPO_PATTERN.test(repo || '')) throw Error('Invalid GITHUB_REPOSITORY');
  const prs = await apiFn('pulls?state=open&base=main&per_page=100');
  const errors = [];
  for (const pr of prs) {
    if (!pr.head.ref.startsWith('newsroom/') || pr.draft || pr.head.repo?.full_name !== repo) continue;
    try {
      const path = `pulls/${pr.number}`;
      const reviews = await apiFn(path + '/reviews?per_page=100');
      if (!due(pr, reviews, nowFn())) continue;
      const reviewer = latestNonCommentReview(reviews).user.login;
      const access = await apiFn(`collaborators/${encodeURIComponent(reviewer)}/permission`);
      if (!['admin', 'write', 'maintain'].includes(access.permission)) throw Error(`Check reviewer permissions on #${pr.number}`);
      if (!contentOnly(await apiFn(path + '/files?per_page=100'))) throw Error(`Review files on #${pr.number} manually`);
      const current = await apiFn(path);
      if (!due(current, reviews, nowFn())) throw Error(`Recheck #${pr.number}`);
      if (current.mergeable === null) {
        console.warn(`Mergeability pending on #${pr.number}; will retry`);
        continue;
      }
      if (!current.mergeable) throw Error(`PR #${pr.number} is not mergeable`);
      const checks = await apiFn(`commits/${current.head.sha}/check-runs?per_page=100`);
      if (!checksPassing(checks.check_runs)) throw Error(`Waiting for validation on #${pr.number}`);
      const latest = await apiFn(path + '/reviews?per_page=100');
      if (!due(current, latest, nowFn()) || latestNonCommentReview(latest)?.id !== latestNonCommentReview(reviews)?.id) continue;
      const result = await apiFn(path + '/merge', { sha: current.head.sha, merge_method: 'squash' });
      if (!result.merged) throw Error(`Could not publish #${pr.number}`);
      console.log(`Published #${pr.number}`);
    } catch (error) {
      errors.push(`#${pr.number}: ${error.message}`);
      console.error(`Skipped #${pr.number}: ${error.message}`);
    }
  }
  if (errors.length) throw Error(errors.join('; '));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await publish();
