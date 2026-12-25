import { gunzipSync } from 'node:zlib';
import {
  BUNDLE_LOAD_STATUS_KEY,
  BundleLoadStatusSchema,
  BundleManifestSchema,
} from '@citizenrun/shared';
import { expect, it } from 'vitest';
import { sha256Hex } from '../bundle/files.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { encodeNdjsonGz } from '../lib/ndjson.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  FM1,
  FM2,
  FM3,
  FM4,
  LATER,
  NOW,
  fixtureScopeRows,
} from './__fixtures__/bundle/zz-world.ts';
import { lastBundleKey, recordsPointerKey } from './bundle-inputs.ts';
import { activeReferenceFailure, resolveActiveReferences } from './bundle-references.ts';
import {
  failedNames,
  recordsBundleKeys,
  runBundle,
  writeHome,
  writeScopes,
} from './bundle-testing.ts';
import { FULL_VERSION } from './own-words.fixtures.ts';

const older = '20261130T020000Z-full';
const receipt = (version: string, day = NOW, prior?: string) =>
  BundleLoadStatusSchema.parse({
    checked_at: day,
    loads: [
      {
        kind: 'full',
        latest: FULL_VERSION,
        status: version === FULL_VERSION ? 'loaded' : 'rejected',
        failed_gate: version === FULL_VERSION ? null : 'shrink:office_powers',
        active: { version, loaded_at: day, rows: {} },
      },
      ...(prior
        ? [
            {
              kind: 'records',
              latest: prior,
              status: 'loaded',
              failed_gate: null,
              active: { version: prior, loaded_at: NOW, rows: {} },
            },
          ]
        : []),
    ],
  });
async function oldEdition(bucket: DataBucket, people = [FM1, FM2, FM3, FM4]) {
  const manifest = await bucket.getJson(
    bucketKeys.bundleFile(FULL_VERSION, 'manifest.json'),
    BundleManifestSchema,
  );
  if (!manifest) throw Error('fixture full');
  const files = [];
  for (const [name, rows] of [
    ['people', people.map((source_key) => ({ source_key }))],
    [
      'offices',
      ['us-house-zz-01', 'us-house-zz-02', 'nc-house-district-90'].map((slug) => ({ slug })),
    ],
    ['jurisdictions', [{ source_key: 'state:NC' }]],
  ] as const) {
    const bytes = encodeNdjsonGz(rows);
    const path = name + '.ndjson.gz';
    await bucket.putBytes(bucketKeys.bundleFile(older, path), bytes, 'application/gzip');
    files.push({
      name,
      path,
      rows: rows.length,
      bytes: bytes.length,
      state: null,
      sha256: sha256Hex(bytes),
    });
  }
  await bucket.putJson(
    bucketKeys.bundleFile(older, 'manifest.json'),
    { ...manifest, version: older, files },
    BundleManifestSchema,
  );
}

it('permits an older loaded edition with all references', async () => {
  const bucket = createMemoryBucket();
  await writeHome(bucket);
  await oldEdition(bucket);
  await bucket.putJson(BUNDLE_LOAD_STATUS_KEY, receipt(older), BundleLoadStatusSchema);
  expect((await runBundle(bucket)).published).toMatch(/-records$/);
});

it('keeps the accepted pointer, listed parts and retry fingerprint when a changed vote cannot resolve', async () => {
  const bucket = createMemoryBucket();
  await writeHome(bucket);
  const first = await runBundle(bucket);
  if (!first.published) throw Error(JSON.stringify(failedNames(first)));
  const initialKeys = await recordsBundleKeys(bucket);
  const pointer = await bucket.getBytes(recordsPointerKey());
  const last = await bucket.getBytes(lastBundleKey());
  const nc = fixtureScopeRows().NC;
  await writeScopes(bucket, {
    rows: {
      NC: {
        ...nc,
        member_votes: nc.member_votes.map((row) => ({ ...row, option: 'yes' as const })),
      },
    },
  });
  await oldEdition(bucket, [FM1, FM2, FM3]);
  await bucket.putJson(
    BUNDLE_LOAD_STATUS_KEY,
    receipt(older, LATER, first.published),
    BundleLoadStatusSchema,
  );
  const blocked = await runBundle(bucket, { now: LATER });
  expect(failedNames(blocked)).toEqual(['active_full_references']);
  expect(blocked.published).toBeNull();
  expect(blocked.result.checks[0]?.detail).toBe(
    `active=${older} published=${FULL_VERSION} missing people=1 refs=1`,
  );
  expect(await recordsBundleKeys(bucket)).toEqual(initialKeys);
  expect(await bucket.getBytes(recordsPointerKey())).toEqual(pointer);
  expect(await bucket.getBytes(lastBundleKey())).toEqual(last);
  await bucket.putJson(
    BUNDLE_LOAD_STATUS_KEY,
    receipt(FULL_VERSION, LATER, first.published),
    BundleLoadStatusSchema,
  );
  expect((await runBundle(bucket, { now: LATER })).published).toMatch(/-records$/);
});

it('allows a single retry for the previous references rejection after a later full acceptance', async () => {
  const bucket = createMemoryBucket();
  await writeHome(bucket);
  const first = await runBundle(bucket);
  const reject = async (version: string | null, failed_gate: string) => {
    const status = receipt(FULL_VERSION, LATER);
    await bucket.putJson(
      BUNDLE_LOAD_STATUS_KEY,
      {
        ...status,
        loads: [
          ...status.loads,
          { kind: 'records', latest: version, status: 'rejected', failed_gate, active: null },
        ],
      },
      BundleLoadStatusSchema,
    );
  };
  await reject(first.published, 'schema_valid');
  expect((await runBundle(bucket, { now: LATER })).published).toBeNull();
  await reject(first.published, 'references');
  const next = await runBundle(bucket, { now: LATER });
  expect(next.published).toMatch(/-records$/);
  await reject(next.published, 'references');
  expect((await runBundle(bucket, { now: LATER })).published).toBeNull();
});

it('verifies full partitions and counts unresolved references without keys, leaving filing keys to F9', async () => {
  const bucket = createMemoryBucket();
  await writeHome(bucket);
  await oldEdition(bucket);
  const check = async (name: string, rows: Record<string, string>[]) => {
    const bytes = encodeNdjsonGz(rows);
    return activeReferenceFailure(bucket, receipt(older), FULL_VERSION, [
      { name, part: '', rows: rows.length, sha256: sha256Hex(bytes), bytes },
    ]);
  };
  expect(await check('measure_sponsors', [{ person_key: 'filing:pending' }])).toBeNull();
  expect(
    await check('measure_sponsors', [
      { person_key: 'fixture:absent' },
      { person_key: 'fixture:absent' },
    ]),
  ).toBe(`active=${older} published=${FULL_VERSION} missing people=1 refs=2`);
  expect(
    await check('record_body_members', [{ person_key: FM1, office_key: 'missing' }]),
  ).toContain('offices=1 refs=1');
  expect(await check('record_bodies', [{ jurisdiction_key: 'state:missing' }])).toContain(
    'jurisdictions=1 refs=1',
  );
  await bucket.putBytes(
    bucketKeys.bundleFile(older, 'people.ndjson.gz'),
    encodeNdjsonGz([{ source_key: FM1 }]),
    'application/gzip',
  );
  expect(await check('member_votes', [{ person_key: FM1 }])).toContain('verification unavailable');
});

it('leaves the existing gates in charge when no fresh worker evidence establishes a mismatch', async () => {
  const bucket = createMemoryBucket();
  await writeHome(bucket);
  await bucket.putJson(BUNDLE_LOAD_STATUS_KEY, receipt(older), BundleLoadStatusSchema);
  expect((await runBundle(bucket, { now: LATER })).published).toMatch(/-records$/);
});

it('distinguishes a confirmed rejected first full from a missing worker report', async () => {
  const bucket = createMemoryBucket();
  await writeHome(bucket);
  const failed = receipt(older);
  await bucket.putJson(
    BUNDLE_LOAD_STATUS_KEY,
    { ...failed, loads: failed.loads.map((r) => ({ ...r, active: null })) },
    BundleLoadStatusSchema,
  );
  expect(failedNames(await runBundle(bucket))).toEqual(['active_full_references']);
  expect(await recordsBundleKeys(bucket)).toEqual([]);
});

it('uses the current wall clock rather than process start when checking the worker report', async () => {
  const bucket = createMemoryBucket();
  await writeHome(bucket);
  const processStart = '2026-12-21T18:44:02.000Z';
  const reportCheckedAt = '2026-12-21T18:45:10.000Z';
  const readAt = '2026-12-21T18:48:00.000Z';
  const failed = receipt(older, reportCheckedAt);
  await bucket.putJson(
    BUNDLE_LOAD_STATUS_KEY,
    { ...failed, loads: failed.loads.map((r) => ({ ...r, active: null })) },
    BundleLoadStatusSchema,
  );
  const outcome = await runBundle(bucket, {
    now: processStart,
    clock: () => new Date(readAt),
  });
  expect(failedNames(outcome)).toEqual(['active_full_references']);
});

it('holds back only missing-person rows when they are at most 2.5% of bundle rows (including 1.03%) and refuses above 2.5%', async () => {
  const bucket = createMemoryBucket();
  await writeHome(bucket);
  await oldEdition(bucket, [FM1, FM2, FM3]);

  const goodVotes = Array.from({ length: 197 }, (_, i) => ({
    source_key: `rc-${String(i)}|${FM1}`,
    person_key: FM1,
  }));
  // 3 of 200 rows = 1.5% (covers the 1.03% holdback case under the 2.5% limit).
  const threeMissing = Array.from({ length: 3 }, (_, i) => ({
    source_key: `rc-missing-${String(i)}|${FM4}`,
    person_key: FM4,
  }));
  const underThresholdBytes = encodeNdjsonGz([...goodVotes, ...threeMissing]);
  const held = await resolveActiveReferences(bucket, receipt(older), FULL_VERSION, [
    {
      name: 'member_votes',
      part: 'US',
      rows: 200,
      sha256: sha256Hex(underThresholdBytes),
      bytes: underThresholdBytes,
    },
  ]);
  expect(held.kind).toBe('held_back');
  if (held.kind !== 'held_back') throw new Error('expected held_back');
  expect(held.missingPeople).toBe(1);
  expect(held.heldBackRows).toBe(3);
  expect(held.totalRows).toBe(200);
  expect(held.byFile).toEqual({ member_votes: 3 });
  const keptFile = held.files[0];
  expect(keptFile?.rows).toBe(197);
  if (keptFile === undefined) throw new Error('expected kept file');
  const keptText = gunzipSync(keptFile.bytes).toString('utf8');
  expect(keptText).not.toContain(FM4);

  // 6 of 200 rows = 3% -> still refused as over_threshold.
  const sixMissing = Array.from({ length: 6 }, (_, i) => ({
    source_key: `rc-missing-${String(i)}|${FM4}`,
    person_key: FM4,
  }));
  const overThresholdBytes = encodeNdjsonGz([...goodVotes.slice(0, 194), ...sixMissing]);
  const refused = await resolveActiveReferences(bucket, receipt(older), FULL_VERSION, [
    {
      name: 'member_votes',
      part: 'US',
      rows: 200,
      sha256: sha256Hex(overThresholdBytes),
      bytes: overThresholdBytes,
    },
  ]);
  expect(refused.kind).toBe('refused');
  if (refused.kind !== 'refused') throw new Error('expected refused');
  expect(refused.exit).toBe('over_threshold');
});
