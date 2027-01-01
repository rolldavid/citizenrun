// Invented fixtures for the sample records builder's tests: a base `full/` folder holding three of
// the records bundle fixture world's people (FIXTURE members of state ZZ), and a hand-made
// `records` bundle with its pointer for the cases the records writer cannot publish. Nothing here
// is real data and nothing it writes is committed.
import { BUNDLE_SCHEMA_REVISION, BUNDLE_SCHEMA_VERSION } from '@citizenrun/shared';
import { KindManifestSchema, KindPointerSchema } from '@citizenrun/shared/kinds';
import type { KindManifest } from '@citizenrun/shared/kinds';
import { bucketKeys } from '../../../lib/bucket.ts';
import type { DataBucket } from '../../../lib/bucket.ts';
import type { FinalRows } from '../../../records/bundle-assemble.ts';
import { recordsPointerKey } from '../../../records/bundle-inputs.ts';
import { bodiesWithFiles, encodeRecordsFiles, rowParts } from '../../../records/bundle-write.ts';
import { FM1, FM2, FM3 } from '../../../records/__fixtures__/bundle/zz-world.ts';
import { person } from '../../testing/rows.ts';
import { writeBaseFolder } from './zz-build.ts';

export const RECORDS_BASE_PEOPLE = [FM1, FM2, FM3] as const;
export const HAND_RECORDS_VERSION = '20261205T090000Z-records';

/** The base folder: FM1, FM2 and FM3 of the records fixture world, no office, holder or filing. */
export async function writeRecordsBase(outDir: string): Promise<void> {
  await writeBaseFolder(outDir, {
    people: RECORDS_BASE_PEOPLE.map((key, i) =>
      person(key, { slug: `fixture-member-${String(i + 1).padStart(8, '0')}` }),
    ),
    officeholders: [],
    offices: [],
    filings: [],
  });
}

/** Publishes `rows` (every file, each part of `scopes` and `bodies`) as a `records` bundle with its pointer. */
export async function publishHandRecords(
  store: DataBucket,
  rows: FinalRows,
  i: { scopes: string[]; bodies: string[] },
): Promise<KindManifest> {
  const version = HAND_RECORDS_VERSION;
  const parts = rowParts(rows, new Map());
  const encoded = encodeRecordsFiles(rows, { ...i, partOf: parts.partOf });
  for (const file of encoded) {
    await store.putBytes(bucketKeys.bundleFile(version, file.path), file.bytes, 'application/gzip');
  }
  await store.putBytes(
    bucketKeys.bundleFile(version, 'ATTRIBUTION.md'),
    Buffer.from('# Attribution\n\nFixture records bundle credits.\n', 'utf8'),
    'text/markdown; charset=utf-8',
  );
  const manifest = KindManifestSchema.parse({
    format: 'citizenrun-bundle',
    kind: 'records',
    version,
    schema_version: BUNDLE_SCHEMA_VERSION,
    schema_revision: BUNDLE_SCHEMA_REVISION,
    created_at: '2026-12-05T09:00:00.000Z',
    git_sha: '3'.repeat(40),
    scopes: i.scopes,
    bodies: bodiesWithFiles(encoded, i.bodies),
    rule_version: 'r1',
    rubric_version: '2026.1',
    files: encoded.map((file) => ({
      name: file.name,
      part: file.part,
      path: file.path,
      sha256: file.sha256,
      bytes: file.bytes.byteLength,
      rows: file.rows,
    })),
    datasets: {},
    checks: [],
    reports_path: `reports/records/${version}/`,
    attribution_path: `bundles/${version}/ATTRIBUTION.md`,
  });
  await store.putJson(bucketKeys.bundleFile(version, 'manifest.json'), manifest, KindManifestSchema);
  await store.putJson(
    recordsPointerKey(),
    {
      kind: 'records',
      version,
      manifest: bucketKeys.bundleFile(version, 'manifest.json'),
      published_at: '2026-12-05T09:05:00.000Z',
    },
    KindPointerSchema,
  );
  return manifest;
}
