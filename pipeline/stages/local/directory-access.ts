import { rosterDue } from './state.ts';
import type { RosterRead, StoredDirectories } from './state.ts';

// Shared by the daily planner and the local collector. An access refusal or
// changed file format needs its own review before any additional attempts.
export function classifyAccess(status: string) {
  if (status === 'terms_refused') return 'terms-stop';
  if (status === 'refused' || status === 'ok_partly_refused') return 'owner-review';
  if (status === 'format' || status === 'not_found') return 'reader-repair';
  if (status === 'deferred' || status === 'failed' || status === 'fetch_error') return 'retry';
  return null;
}

// The PA export can be read through the official form after an earlier
// failure. Morrison sometimes redirects a valid PDF request back to itself.
// Revisions are explicit. An older successful read normally stays on cadence.
// A reader that discarded qualifying source rows can request one replay of a
// known earlier parser, on a later UTC day, without revisiting other hosts.
const recovery = new Map([
  ['pa-dced-local-officials', { state: 'PA', revision: 3, local: true }],
  ['mn-27097-townships', { state: 'MN', revision: 1, local: true }],
  ['ca-roster', { state: 'CA', revision: 1, local: true }],
]);
// The statewide workbook contains separately updated terms for each trustee.
// Version one retained only boards for which every term was current. The
// second pass kept individual terms but omitted borough council officers.
// The source workbook is transient. A prior extract cannot be reparsed.
const replayParsed = new Map([['pa-dced-local-officials', { from: new Set([1, 2]), to: 3 }]]);

export function directoryCheck(state: string, key: string, cloud: boolean) {
  const policy = recovery.get(key);
  return policy?.state === state ? { revision: policy.revision, cloud } : undefined;
}

// Every reader keeps its own cadence. A transient error after part of a
// batch succeeded may recover on the next run without contacting those
// successful or restricted sources. The optional same-day recovery is
// bounded to one network failure retry, after at least thirty minutes.
// Deferrals, refusals, explicit terms decisions and parser failures never
// get this same-day retry. The normal fetch limits still apply.
export function directorySchedule(
  stored: RosterRead<StoredDirectories> | null,
  now: Date,
  days: number,
  cloud = true,
) {
  const skip = new Set<string>();
  const retry = new Set<string>();
  if (!stored) return { skip, retry, due: true };
  const today = now.toISOString().slice(0, 10);
  const { payload } = stored;
  const entries = Object.entries(payload.outcomes);
  const mixed = entries.some(([, status]) => status === 'ok' || status === 'ok_partly_refused');
  for (const [key, status] of entries) {
    const checked = payload.attempted_at?.[key] ?? stored.read_at;
    const day = checked.slice(0, 10);
    if (rosterDue(day, today, days)) continue;
    const check = directoryCheck(stored.state, key, cloud);
    const last = payload.reader_checks?.[key];
    const migration = replayParsed.get(key);
    if (
      migration &&
      check?.revision === migration.to &&
      last &&
      migration.from.has(last.revision) &&
      status === 'ok' &&
      day < today
    ) {
      retry.add(key);
      continue;
    }
    // Only a verified new revision or a different, reviewed fetch environment
    // can retry an unsuccessful read ahead of the usual cadence. A refusal,
    // failed terms check, or host deferral never qualifies. An earlier ca-roster
    // reader could record `ok` with zero rows when both section PDFs failed.
    const emptyRecoveredOk =
      key === 'ca-roster' &&
      status === 'ok' &&
      !payload.rows.some((row) => row.directory === key);
    if (
      check &&
      checked <= now.toISOString() &&
      ((check.revision > (last?.revision ?? 0) &&
        (['fetch_error', 'failed', 'format', 'not_found'].includes(status) || emptyRecoveredOk)) ||
        (!cloud &&
          recovery.get(key)?.local === true &&
          last?.cloud !== false &&
          status === 'fetch_error'))
    ) {
      retry.add(key);
      continue;
    }
    const sameDay =
      status === 'fetch_error' &&
      mixed &&
      day === today &&
      payload.retried_on?.[key] !== today &&
      now.getTime() - Date.parse(checked) >= 30 * 60_000;
    if (classifyAccess(status) === 'retry' && (rosterDue(day, today, 1) || sameDay)) retry.add(key);
    else skip.add(key);
  }
  const due =
    entries.length === 0 ? rosterDue(stored.read_on, today, days) : skip.size < entries.length;
  return { skip, retry, due };
}

// Each register's outcome is kept in the roster state. The runner's check detail is a summary
// capped at 2,000 characters. A statewide group must fit even if every county reports a refusal.
export function directoryDetail(outcomes: Readonly<Record<string, string>>): string {
  const sorted = Object.entries(outcomes).sort(([a], [b]) =>
    Buffer.compare(Buffer.from(a), Buffer.from(b)),
  );
  const lines = sorted.map(([id, status]) => id + '=' + status);
  const detail = lines.join(' ');
  if (detail.length <= 2000) return detail;
  const counts = new Map<string, number>();
  for (const [, status] of sorted) counts.set(status, (counts.get(status) ?? 0) + 1);
  let summary = 'directories=' + String(sorted.length);
  for (const status of [...counts.keys()].sort()) {
    const count = ' ' + status + '=' + String(counts.get(status));
    if (summary.length + count.length > 2000)
      return 'directories=' + String(sorted.length) + ' outcomes=' + String(counts.size);
    summary += count;
  }
  const sample = ' sample:';
  if (summary.length + sample.length + 1 + (lines[0]?.length ?? 0) > 2000) return summary;
  summary += sample;
  for (const line of lines) {
    if (summary.length + line.length + 1 > 2000) break;
    summary += ' ' + line;
  }
  return summary;
}
