import { BundlePointerSchema } from '@citizenrun/shared';
import { KindPointerSchema } from '@citizenrun/shared/kinds';
import { describe, it, expect } from 'vitest';
import { bucketKeys } from '../../lib/bucket.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { scanOffices } from '../office-scan.ts';
import {
  BEFORE_AS_OF,
  BEFORE_VERSION,
  RECORDS_VERSION,
  editionRows,
  writeBundle,
  writeRecords,
} from '../office-coverage/report/__fixtures__/zz-editions.fixtures.ts';
import {
  assignmentLedger,
  assignmentSummary,
  HolderLedgerSchema,
  holderKey,
  publishAssignments,
} from './holder-ledger.ts';
import { flag, holderSignals, signals } from './holder-signals.ts';
import type { Signal } from './holder-signals.ts';
import { readHolderInputs } from './holder-inputs.ts';

const day = '2027-03-02';
const office = 'district-seat';
const group = {
  type: 'state-house',
  unit: 'fixture:county',
  district: null,
  hits: 0,
  due: null,
  page: false,
};
const inventory = new Map([
  [
    'KY',
    new Map([
      [office, group],
      ['other-office', group],
      ['unassigned', { ...group, type: 'county-clerk' }],
    ]),
  ],
]);
const record = (id: string, hits: number) => ({
  id: id.repeat(64),
  office,
  hits,
  expected: 0,
  linked: 0,
});
const data = {
  pins: { full: BEFORE_VERSION, records: RECORDS_VERSION, money: null },
  scopes: { records: ['KY'], money: [] },
  unavailable: new Set<Signal>(),
};
async function edition() {
  const bucket = createMemoryBucket();
  const rows = editionRows('before');
  const manifest = await writeBundle(bucket, {
    version: BEFORE_VERSION,
    createdAt: BEFORE_AS_OF,
    rows: { ...rows, office_powers: [], results: [] },
  });
  await bucket.putJson(
    bucketKeys.pointer('full'),
    {
      kind: 'full',
      version: BEFORE_VERSION,
      manifest: 'bundles/' + BEFORE_VERSION + '/manifest.json',
      published_at: BEFORE_AS_OF,
    },
    BundlePointerSchema,
  );
  const tracker = holderSignals(day);
  const { observations, fullDigest } = await scanOffices(bucket, BEFORE_VERSION, day, tracker);
  return { bucket, observations, tracker, fullDigest, manifest };
}
describe('assignment coverage by state and type', () => {
  it('separates simultaneous gains, losses, additions and turnover including same-size swaps', () => {
    const before = assignmentLedger(
      day,
      inventory,
      {
        ...data,
        rows: [record('a', flag('startDate')), record('b', 0), record('d', flag('startDate'))],
      },
      null,
    );
    const after = assignmentLedger(
      '2027-03-03',
      inventory,
      {
        ...data,
        rows: [record('a', 0), record('b', flag('startDate')), record('c', flag('startDate'))],
      },
      before,
    );
    expect(HolderLedgerSchema.safeParse(after).success).toBe(true);
    const g = after.groups.find((g) => g.type === group.type);
    expect(g).toMatchObject({
      offices: 2,
      assignedOffices: 1,
      pairs: 3,
      additions: 1,
      departures: 1,
    });
    expect(after.groups.find((g) => g.type === 'county-clerk')).toMatchObject({
      offices: 1,
      pairs: 0,
    });
    const i = signals.indexOf('startDate');
    expect([g?.compared[i], g?.gains[i], g?.losses[i], g?.hits[i]]).toEqual([2, 1, 1, 2]);
    expect(after.rows[0]?.lost).toBe(flag('startDate'));
    expect(after.rows[2]?.gained).toBe(0);
    expect(assignmentSummary(after)).not.toContain(office);
    expect(
      HolderLedgerSchema.safeParse({ ...after, rows: [...after.rows, ...after.rows] }).success,
    ).toBe(false);
  });
  it('does not report missing publications or out-of-scope states as losses', () => {
    const before = assignmentLedger(
      day,
      inventory,
      { ...data, rows: [record('a', flag('voteLinked'))] },
      null,
    );
    const after = assignmentLedger(
      day,
      inventory,
      { ...data, scopes: { records: ['IN'], money: [] }, rows: [record('a', 0)] },
      before,
    );
    expect(after.rows[0]?.lost).toBe(0);
    expect(assignmentSummary(after)).toContain('| At least one vote | — | 0 | 1 | — | — | — |');
    expect(assignmentSummary(after)).toContain('| Covered holder cycle | — | 0 | 1 |');
  });
  it('uses the same full edition, replays idempotently, and preserves unknown finance and absent records', async () => {
    const { bucket, tracker, observations, fullDigest } = await edition();
    const first = await publishAssignments(
      bucket,
      BEFORE_VERSION,
      fullDigest,
      day,
      observations,
      tracker,
    );
    const prior = await bucket.getJson(holderKey, HolderLedgerSchema);
    expect(prior?.rows).toHaveLength(3);
    expect(first).toContain('money unavailable');
    expect(first).not.toMatch(/fixture|https?:|[a-f0-9]{64}/);
    const next = holderSignals(day);
    await scanOffices(bucket, BEFORE_VERSION, day, next);
    expect(
      await publishAssignments(bucket, BEFORE_VERSION, fullDigest, day, observations, next),
    ).toEqual(first);
    expect(await bucket.getJson(holderKey, HolderLedgerSchema)).toEqual(prior);
    await writeRecords(bucket);
    await bucket.putJson(
      bucketKeys.bundlesIndexPrefix() + 'records.json',
      {
        kind: 'records',
        version: RECORDS_VERSION,
        manifest: 'bundles/' + RECORDS_VERSION + '/manifest.json',
        published_at: BEFORE_AS_OF,
      },
      KindPointerSchema,
    );
    const broken = holderSignals(day);
    await scanOffices(bucket, BEFORE_VERSION, day, broken);
    await expect(
      publishAssignments(bucket, BEFORE_VERSION, fullDigest, day, observations, broken),
    ).rejects.toThrow('Incomplete assignment files');
    expect(await bucket.getJson(holderKey, HolderLedgerSchema)).toEqual(prior);
  });
  it('refuses corrupt people, moved pointers and mismatched full signatures', async () => {
    const { bucket, tracker, fullDigest, manifest } = await edition();
    await expect(readHolderInputs(bucket, BEFORE_VERSION, '0'.repeat(64), tracker)).rejects.toThrow(
      'inventory changed',
    );
    const result = await readHolderInputs(bucket, BEFORE_VERSION, fullDigest, tracker);
    await bucket.delete([bucketKeys.pointer('full')]);
    await expect(result.verify()).rejects.toThrow('assignment inputs');
    const changed = await edition();
    const person = manifest.files.find((f) => f.name === 'people');
    if (!person) throw Error('Missing people fixture');
    await changed.bucket.putBytes(
      bucketKeys.bundleFile(BEFORE_VERSION, person.path),
      Buffer.from('changed'),
      'application/gzip',
    );
    await expect(
      readHolderInputs(changed.bucket, BEFORE_VERSION, changed.fullDigest, changed.tracker),
    ).rejects.toThrow();
  });
});
