// Verify each office's complete published field against the computation *and*
// the same direct rule checks. An updated S03 file withdraws unconfirmed clocks.
import { isPastTarget } from '@citizenrun/shared';
import type { DataBucket } from '../../lib/bucket.ts';
import { readStageMeta, readStageRows, type StageMeta } from '../../lib/runner.ts';
import {
  bindRules,
  CALENDAR_EVIDENCE_FILE,
  CalendarReceipt,
  type CalendarClaims,
  type CalendarField,
} from '../../templates/calendar-evidence.ts';
import { RULE_CHECKS_FILE } from '../../templates/rule-checks.ts';
import type { Observation } from './feedback.ts';

type Stage = 's04-expand' | 's05-deadlines';
type Checks = Partial<Record<CalendarField, string>>;
function verified(meta: StageMeta | null, name: string) {
  if (!meta?.checks.length || !meta.checks.every((c) => c.passed)) return;
  const parts = meta.files.filter((file) => file.name === name);
  if (parts.length === 1) return parts[0];
}
function earlier(a: string, b: string) {
  return a < b ? a : b;
}

export async function calendarFeedback(
  bucket: DataBucket,
  state: string,
  now: Date,
  publishedAt: string,
  offices: ReadonlyMap<string, Observation>,
  claims: ReadonlyMap<string, CalendarClaims>,
) {
  const accepted = new Map<string, Checks>();
  if (!claims.size) return accepted;
  const pinned = await readStageMeta(bucket, 's03-templates', state);
  const rules = verified(pinned, RULE_CHECKS_FILE);
  if (!pinned || !rules?.rows) return accepted;
  const stamp = rules.sha256;
  const published = Date.parse(publishedAt);
  async function read(stage: Stage) {
    const meta = await readStageMeta(bucket, stage, state);
    const file = verified(meta, CALENDAR_EVIDENCE_FILE);
    if (!meta || !file?.rows || Date.parse(meta.finished_at) > published) return;
    const seen = new Set<string>();
    for await (const r of readStageRows(
      bucket,
      stage,
      state,
      CALENDAR_EVIDENCE_FILE,
      CalendarReceipt,
      meta,
    )) {
      const key = r.office + '|' + r.field;
      if (seen.has(key) || (stage === 's04-expand') !== (r.field === 'upcoming'))
        throw Error('Conflicting calendar evidence');
      seen.add(key);
      const row = offices.get(r.office);
      const proof = claims.get(r.office)?.[r.field];
      if (
        !row?.seats ||
        !proof ||
        proof.checked !== r.checked ||
        r.digest !== bindRules(proof.digest, stamp) ||
        Date.parse(r.checked) > Math.min(published, now.getTime()) ||
        isPastTarget('official_pages', r.checked, now, { windowOpen: false, inSession: null })
      )
        continue;
      const fields = accepted.get(r.office) ?? {};
      const date = r.checked.slice(0, 10);
      if (r.field === 'upcoming') fields.upcoming = date;
      else if (fields.upcoming) fields[r.field] = earlier(fields.upcoming, date);
      else continue;
      accepted.set(r.office, fields);
    }
    const after = await readStageMeta(bucket, stage, state);
    if (
      seen.size !== file.rows ||
      after?.run_id !== meta.run_id ||
      verified(after, CALENDAR_EVIDENCE_FILE)?.sha256 !== file.sha256
    )
      throw Error('Calendar evidence changed');
  }
  await read('s04-expand');
  if (!accepted.size) return accepted;
  await read('s05-deadlines');
  const latest = await readStageMeta(bucket, 's03-templates', state);
  if (latest?.run_id !== pinned.run_id || verified(latest, RULE_CHECKS_FILE)?.sha256 !== stamp)
    throw Error('Calendar rule evidence changed');
  return accepted;
}
