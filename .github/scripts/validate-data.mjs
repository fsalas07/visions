// Validate department-events.json schema and report oversized assets/images/.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { escapeWorkflowCommand } from './build.mjs';

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}(?: \d{2}:\d{2})?$/;
const MAX_IMAGE_BYTES = 500 * 1024;

function validDate(value) {
  if (!DATE_PATTERN.test(value)) return false;
  const iso = value.length === 10 ? value + 'T00:00' : value.replace(' ', 'T');
  const date = new Date(iso + ':00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 16) === iso;
}

export function validateDepartmentEvents(rawJson) {
  const outer = JSON.parse(rawJson);
  if (!outer || typeof outer !== 'object' || Array.isArray(outer) || typeof outer.schedule !== 'string') {
    throw Error('assets/department-events.json must be an object with a JSON string "schedule" field');
  }
  const events = JSON.parse(outer.schedule);
  if (!Array.isArray(events)) throw Error('"schedule" must decode to an array');
  events.forEach((ev, idx) => {
    const label = `event #${idx + 1}`;
    if (!ev || typeof ev !== 'object' || Array.isArray(ev)) throw Error(`${label} must be an object`);
    for (const field of ['department', 'title', 'start', 'end']) {
      if (typeof ev[field] !== 'string' || !ev[field].trim()) throw Error(`${label} missing valid "${field}"`);
    }
    if (!validDate(ev.start) || !validDate(ev.end)) {
      throw Error(`${label} has invalid start/end format`);
    }
    if (ev.end < ev.start) throw Error(`${label} ends before it starts`);
    if (ev.location !== undefined && typeof ev.location !== 'string') {
      throw Error(`${label} "location" must be a string`);
    }
    if (ev.recurrence !== undefined && (typeof ev.recurrence !== 'string' || ev.recurrence.length > 120)) {
      throw Error(`${label} "recurrence" must be a string up to 120 characters`);
    }
    if (ev.url !== undefined) {
      if (typeof ev.url !== 'string') throw Error(`${label} "url" must be a string`);
      if (ev.url) {
        let parsed;
        try { parsed = new URL(ev.url); } catch { throw Error(`${label} has invalid URL "${ev.url}"`); }
        if (parsed.protocol !== 'https:' || !parsed.hostname || parsed.username || parsed.password) {
          throw Error(`${label} URL must be https:// without credentials`);
        }
      }
    }
  });
  return events.length;
}

export function scanImageSizes(dir = 'assets/images', thresholdBytes = MAX_IMAGE_BYTES) {
  const entries = readdirSync(dir);
  let totalBytes = 0;
  let fileCount = 0;
  const oversized = [];
  for (const name of entries) {
    if (name.startsWith('.')) continue;
    const path = `${dir}/${name}`;
    const st = statSync(path);
    if (!st.isFile()) continue;
    fileCount++;
    totalBytes += st.size;
    if (st.size > thresholdBytes) oversized.push({ name, path, bytes: st.size });
  }
  oversized.sort((a, b) => b.bytes - a.bytes);
  return { fileCount, totalBytes, oversized };
}

function main() {
  const count = validateDepartmentEvents(readFileSync('assets/department-events.json', 'utf8'));
  console.log(`Validated assets/department-events.json (${count} events)`);

  const { fileCount, totalBytes, oversized } = scanImageSizes();
  const totalMb = (totalBytes / (1024 * 1024)).toFixed(2);
  console.log(`Scanned assets/images/ (${fileCount} files, ${totalMb} MB total, ${oversized.length} over 500 KB)`);
  for (const item of oversized) {
    const kb = Math.round(item.bytes / 1024);
    const msg = `${item.path} is ${kb} KB (>500 KB budget)`;
    if (process.env.GITHUB_ACTIONS) {
      console.warn(`::warning file=${escapeWorkflowCommand(item.path, true)}::${escapeWorkflowCommand(msg)}`);
    } else {
      console.warn(`Warning: ${msg}`);
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
