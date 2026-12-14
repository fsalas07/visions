// Only merge a specifically approved, unchanged newsroom PR. Never run PR code.
import { pathToFileURL } from 'node:url';

export function due(pr, reviews, now) {
  if (pr.draft || pr.state !== 'open' || pr.base.ref !== 'main' ||
      pr.head.repo?.full_name !== pr.base.repo.full_name || !pr.head.ref.startsWith('newsroom/')) return false;
  const last = reviews.filter(r => r.state !== 'COMMENTED').at(-1);
  if (last?.state !== 'APPROVED' || last.commit_id !== pr.head.sha || last.user.login === pr.user.login) return false;
  const stamp = last.body?.trim().match(/^Publish at (\d{4}-\d\d-\d\dT\d\d:\d\d:00Z)$/)?.[1];
  const time = Date.parse(stamp);
  return Number.isFinite(time) && new Date(time).toISOString().replace('.000Z','Z') === stamp &&
    Date.parse(last.submitted_at) <= time && time <= now && now - time < 86400000;
}

async function api(path, body) {
  const res = await fetch(`https://api.github.com/repos/${process.env.GITHUB_REPOSITORY}/${path}`, {
    method: body ? 'PUT' : 'GET',
    headers: { Authorization: `Bearer ${process.env.GITHUB_TOKEN}`, 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body)
  });
  if (!res.ok || res.headers.get('link')?.includes('rel="next"')) throw Error(`Review ${path} manually (${res.status})`);
  return res.json();
}

export function contentOnly(files) {
  return files.length > 0 && files.every(f => f.status === 'added' &&
    /^(_articles\/[a-z-]+\/[a-z0-9-]+\.md|assets\/images\/[a-z0-9_-]+\.(png|webp|jpe?g|avif))$/i.test(f.filename)) &&
    files.some(f => f.filename.startsWith('_articles/'));
}

async function publish() {
  const prs = await api('pulls?state=open&base=main&per_page=100');
  for (const pr of prs) {
    if (!pr.head.ref.startsWith('newsroom/') || pr.draft || pr.head.repo?.full_name !== process.env.GITHUB_REPOSITORY) continue;
    const path = `pulls/${pr.number}`;
    const reviews = await api(path + '/reviews?per_page=100');
    if (!due(pr, reviews, Date.now())) continue;
    const reviewer = reviews.filter(r => r.state !== 'COMMENTED').at(-1).user.login;
    const access = await api(`collaborators/${encodeURIComponent(reviewer)}/permission`);
    if (!['admin', 'write', 'maintain'].includes(access.permission)) throw Error(`Check reviewer permissions on #${pr.number}`);
    if (!contentOnly(await api(path + '/files?per_page=100'))) throw Error(`Review files on #${pr.number} manually`);
    const current = await api(path);
    if (!due(current, reviews, Date.now()) || !current.mergeable) throw Error(`Recheck #${pr.number}`);
    const checks = await api(`commits/${current.head.sha}/check-runs?per_page=100`);
    if (!checks.check_runs.some(c => c.name === 'validate' && c.app?.slug === 'github-actions' && c.conclusion === 'success'))
      throw Error(`Waiting for validation on #${pr.number}`);
    const latest = await api(path + '/reviews?per_page=100');
    if (!due(current, latest, Date.now()) || latest.at(-1)?.id !== reviews.at(-1)?.id) continue;
    const result = await api(path + '/merge', { sha: current.head.sha, merge_method: 'squash' });
    if (!result.merged) throw Error(`Could not publish #${pr.number}`);
    console.log(`Published #${pr.number}`);
  }
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) await publish();
