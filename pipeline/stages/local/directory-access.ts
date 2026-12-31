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
// Retry cadence in days when a directory previously recorded `ok` with zero
// stored rows, so an empty or fixed reader recovers ahead of the weekly cycle
// without repeatedly hitting the host on consecutive days.
const EMPTY_OK_RETRY_DAYS = 2;

// Heavy PDF-backed directories that must strictly honor their weekly cadence
// instead of retrying early on empty-row runs.
const STRICT_WEEKLY_DIRECTORIES: ReadonlySet<string> = new Set(['co-osa-exemptions']);

const recovery = new Map([
  ['pa-dced-local-officials', { state: 'PA', revision: 5, local: true }],
  ['mn-27097-townships', { state: 'MN', revision: 1, local: true }],
  ['ca-roster', { state: 'CA', revision: 1, local: true }],
  ['il-will-precinct-committeepersons', { state: 'IL', revision: 1, local: true }],
  ['nc-ncard-registers', { state: 'NC', revision: 1, local: true }],
  ['ga-appellate-judges', { state: 'GA', revision: 1, local: true }],
  ['va-vaswcd-websites', { state: 'VA', revision: 1, local: true }],
  ['co-cci-commissioners', { state: 'CO', revision: 1, local: false }],
  ['mi-kent-precinct-delegates', { state: 'MI', revision: 1, local: false }],
  ['mi-kalamazoo-precinct-delegates', { state: 'MI', revision: 1, local: false }],
  ['mi-midland-precinct-delegates', { state: 'MI', revision: 1, local: false }],
  ['mi-monroe-precinct-delegates', { state: 'MI', revision: 1, local: false }],
  ['oh-cuyahoga-democratic-central-committee', { state: 'OH', revision: 1, local: false }],
  ['pa-lancaster-democratic-committee', { state: 'PA', revision: 1, local: false }],
  ['az-cochise-republican-precinct-committeemen', { state: 'AZ', revision: 1, local: false }],
  ['ks-johnson-precinct-committee', { state: 'KS', revision: 1, local: false }],
  ['ks-sedgwick-precinct-committee', { state: 'KS', revision: 1, local: false }],
  ['or-clackamas-pcp', { state: 'OR', revision: 1, local: false }],
  ['ny-democratic-state-committee', { state: 'NY', revision: 1, local: false }],
  ['ny-democratic-county-chairs', { state: 'NY', revision: 1, local: false }],
  ['vt-democratic-state-committee', { state: 'VT', revision: 1, local: false }],
  ['ne-democratic-county-chairs', { state: 'NE', revision: 1, local: false }],
  ['ar-ade-school-boards', { state: 'AR', revision: 1, local: false }],
  ['ar-democratic-executive-committee', { state: 'AR', revision: 1, local: false }],
  ['wi-republican-executive-committee', { state: 'WI', revision: 1, local: false }],
  ['wi-democratic-officers', { state: 'WI', revision: 1, local: false }],
  ['wi-democratic-congressional-chairs', { state: 'WI', revision: 1, local: false }],
  ['nd-republican-executive-committee', { state: 'ND', revision: 1, local: false }],
  ['or-democratic-officers', { state: 'OR', revision: 1, local: false }],
  ['or-democratic-congressional-chairs', { state: 'OR', revision: 1, local: false }],
]);
// The statewide workbook contains separately updated terms for each trustee.
// Version one retained only boards for which every term was current. The
// second pass kept individual terms but omitted borough council officers.
// The third pass dropped entire boards when a single slot was blank or lacked
// a hand-entered county receipt. The source workbook is transient. A prior
// extract cannot be reparsed.
// The fourth pass kept partial borough councils and auditors but still
// excluded cities, first class townships, counties, mid-term rows edited in an
// earlier cycle, and rows with only a wrong or blank end year.
const replayParsed = new Map([['pa-dced-local-officials', { from: new Set([1, 2, 3, 4]), to: 5 }]]);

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
    // failed terms check, or host deferral never qualifies. An `ok` outcome
    // with zero stored rows also qualifies for revision recovery and uses a
    // bounded backoff cadence so it is not stuck empty for a full week.
    const emptyOk = status === 'ok' && !payload.rows.some((row) => row.directory === key);
    if (
      check &&
      checked <= now.toISOString() &&
      ((check.revision > (last?.revision ?? 0) &&
        (['fetch_error', 'failed', 'format', 'not_found'].includes(status) || emptyOk)) ||
        (!cloud &&
          recovery.get(key)?.local === true &&
          last?.cloud !== false &&
          (status === 'fetch_error' || status === 'format' || emptyOk)))
    ) {
      retry.add(key);
      continue;
    }
    const emptyOkBackoff =
      emptyOk &&
      !STRICT_WEEKLY_DIRECTORIES.has(key) &&
      checked <= now.toISOString() &&
      day < today &&
      payload.retried_on?.[key] !== today &&
      rosterDue(day, today, Math.min(days, EMPTY_OK_RETRY_DAYS));
    const sameDay =
      status === 'fetch_error' &&
      mixed &&
      day === today &&
      payload.retried_on?.[key] !== today &&
      now.getTime() - Date.parse(checked) >= 30 * 60_000;
    if (
      emptyOkBackoff ||
      (classifyAccess(status) === 'retry' && (rosterDue(day, today, 1) || sameDay))
    )
      retry.add(key);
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
