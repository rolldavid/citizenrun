// Verify the resolved compensation on the same publication used by the
// collection ledger. The job reads existing files and does not contact sources.
import { isPastTarget } from '@citizenrun/shared';
import type { DataBucket } from '../../lib/bucket.ts';
import { readStageMeta, readStageRows, type StageMeta } from '../../lib/runner.ts';
import { PAY_EVIDENCE_FILE, PayReceipt, payStamps, type PayClaim } from '../../pay/evidence.ts';
import type { Observation } from './feedback.ts';
import type { PayCheck } from './refresh.ts';

// A missing person file cannot verify service and remains visible in S02.
// The compensation projection needs the independent office inventory checks.
function usable(meta: StageMeta) {
  if (!meta.checks.length || new Set(meta.checks.map((c) => c.name)).size !== meta.checks.length)
    return false;
  const failed = meta.checks.filter((c) => !c.passed);
  if (!failed.length) return true;
  return (
    meta.stage === 's02-known' &&
    ['roster_known_keys', 'known', 'slug_unique'].every((n) =>
      meta.checks.some((c) => c.name === n && c.passed),
    ) &&
    failed.every(
      (c) =>
        c.name === 'holder_dates:openstates-people' ||
        c.name === 'holder_dates:congress-legislators',
    )
  );
}

export async function payFeedback(
  bucket: DataBucket,
  state: string,
  now: Date,
  publishedAt: string,
  offices: ReadonlyMap<string, Observation>,
  claims: ReadonlyMap<string, PayClaim>,
) {
  const accepted = new Map<string, PayCheck>();
  if (!claims.size) return accepted;
  const published = Date.parse(publishedAt);
  if (!Number.isFinite(published) || !Number.isFinite(now.getTime())) return accepted;
  const stages = await Promise.all(
    (['s02-known', 's04-expand'] as const).map(async (stage) => {
      const meta = await readStageMeta(bucket, stage, state);
      if (!meta || !usable(meta) || Date.parse(meta.finished_at) > published) return;
      const files = meta.files.filter((file) => file.name === PAY_EVIDENCE_FILE);
      if (files.length === 1 && files[0]?.rows) return { stage, meta, file: files[0] };
      return;
    }),
  );
  if (!stages.some(Boolean)) return accepted;
  const before = await payStamps(bucket, state);
  const seen = new Set<string>();
  for (const stageInfo of stages) {
    if (!stageInfo) continue;
    const { stage, meta, file } = stageInfo;
    let count = 0;
    for await (const r of readStageRows(
      bucket,
      stage,
      state,
      PAY_EVIDENCE_FILE,
      PayReceipt,
      meta,
    )) {
      count++;
      if (seen.has(r.office)) throw Error('Duplicate compensation evidence');
      seen.add(r.office);
      const row = offices.get(r.office);
      const claim = claims.get(r.office);
      const source = before[r.from];
      const check = Date.parse(r.checked);
      if (
        !row?.seats ||
        !claim ||
        claim.office !== r.office ||
        row.type !== claim.type ||
        row.unit !== claim.unit ||
        row.district !== claim.district ||
        row.seats !== claim.seats ||
        (r.from === 'register' && meta.finished_at.slice(0, 4) !== now.toISOString().slice(0, 4)) ||
        !source ||
        claim.digest !== r.digest ||
        claim.checked !== r.checked ||
        source.sha !== r.input ||
        (stage === 's02-known' && r.from !== 'template') ||
        check >
          Math.min(
            published,
            now.getTime(),
            Date.parse(meta.finished_at),
            Date.parse(source.finished),
          ) ||
        isPastTarget('official_pages', r.checked, now, { windowOpen: false, inSession: null })
      )
        continue;
      accepted.set(r.office, {
        office: r.office,
        unit: row.unit,
        district: row.district,
        seats: row.seats,
        type: row.type,
        checked: r.checked.slice(0, 10),
        unpaid: claim.unpaid,
        from: r.from,
      });
    }
    const after = await readStageMeta(bucket, stage, state);
    if (
      count !== file.rows ||
      after?.run_id !== meta.run_id ||
      !usable(after) ||
      after.files.filter((f) => f.name === PAY_EVIDENCE_FILE).length !== 1 ||
      after.files.find((f) => f.name === PAY_EVIDENCE_FILE)?.sha256 !== file.sha256
    )
      throw Error('Compensation evidence changed');
  }
  if (accepted.size) {
    const after = await payStamps(bucket, state);
    // Replacing one source must not renew or discard checks on other lanes.
    for (const [office, r] of accepted)
      if (before[r.from]?.sha !== after[r.from]?.sha) accepted.delete(office);
  }
  return accepted;
}
