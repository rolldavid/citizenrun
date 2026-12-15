// The executive actions tests' excerpt of a `full` bundle: a President's office with two holders
// whose rows meet without overlapping, a Vice President's office whose rows overlap on the
// inauguration day, a governor's office with a vacancy gap, a sheriff whose `since` is null, a
// sheriff with a known term, a mayor and a county sheriff in the mayor's state. Every person and
// key is made up.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BundleManifestSchema, BundlePointerSchema } from '@citizenrun/shared';
import type { BundleManifest } from '@citizenrun/shared';
import { bucketKeys } from '../../../../lib/bucket.ts';
import type { DataBucket } from '../../../../lib/bucket.ts';
import { encodeNdjsonGz } from '../../../../lib/ndjson.ts';
import {
  HolderJurisdictionRowSchema,
  HolderOfficeRowSchema,
  HolderOfficeholderRowSchema,
  HolderPersonRowSchema,
  buildHolderIndex,
} from '../../../executive-holders.ts';
import type { HolderIndex } from '../../../executive-holders.ts';

export const EXECUTIVE_FULL_VERSION = '20261201T020000Z-full';

export const PRESIDENT_OFFICE = 'president-of-the-united-states';
export const VICE_PRESIDENT_OFFICE = 'vice-president-of-the-united-states';
export const GOVERNOR_NC_OFFICE = 'governor-of-north-carolina';
export const SHERIFF_COLLIER_OFFICE = 'collier-county-sheriff';
export const SHERIFF_LAFOURCHE_OFFICE = 'lafourche-parish-sheriff';
export const SHERIFF_DURHAM_OFFICE = 'durham-county-sheriff';
export const MAYOR_DURHAM_OFFICE = 'durham-mayor';

/** The President until 2025-01-19 ("Alden Q. Fixture Jr.") and from 2025-01-20 ("Briar T. Fixture"). */
export const PRESIDENT_1 = 'bioguide:Z910001';
export const PRESIDENT_2 = 'bioguide:Z910002';
/** The Vice President until 2025-01-20 and from 2025-01-20: both rows cover the inauguration day. */
export const VICE_PRESIDENT_1 = 'bioguide:Z910003';
export const VICE_PRESIDENT_2 = 'bioguide:Z910004';
/** The governor until 2024-12-20 and from 2025-01-01; no row covers the days between. */
export const GOVERNOR_1 = 'openstates:ocd-person/00000000-0000-4000-8000-000000000101';
export const GOVERNOR_2 = 'openstates:ocd-person/00000000-0000-4000-8000-000000000102';
/** The Collier County sheriff, whose row has no `since`. */
export const SHERIFF_COLLIER = 'local:fl-collier-sheriff-1';
export const SHERIFF_LAFOURCHE = 'local:la-lafourche-sheriff-1';
export const MAYOR_DURHAM = 'local:nc-durham-mayor-1';

const FULL_DIR = import.meta.dirname;
const NAMES = ['jurisdictions', 'offices', 'people', 'officeholders'] as const;

/** One fixture file's rows, as written. */
export function executiveFullRows(name: (typeof NAMES)[number]): Record<string, unknown>[] {
  return readFileSync(join(FULL_DIR, `zz-${name}.ndjson`), 'utf8')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

/** The holder index of the fixture rows, built without a bucket. */
export function fixtureHolderIndex(): HolderIndex {
  return buildHolderIndex({
    fullVersion: EXECUTIVE_FULL_VERSION,
    people: executiveFullRows('people').map((row) => HolderPersonRowSchema.parse(row)),
    officeholders: executiveFullRows('officeholders').map((row) =>
      HolderOfficeholderRowSchema.parse(row),
    ),
    offices: executiveFullRows('offices').map((row) => HolderOfficeRowSchema.parse(row)),
    jurisdictions: executiveFullRows('jurisdictions').map((row) =>
      HolderJurisdictionRowSchema.parse(row),
    ),
  });
}

/** Publishes the fixture rows as the newest `full` bundle: files, manifest, then pointer. */
export async function publishExecutiveFullBundle(bucket: DataBucket): Promise<void> {
  const files: BundleManifest['files'] = [];
  for (const name of NAMES) {
    const rows = executiveFullRows(name);
    const bytes = encodeNdjsonGz(rows);
    await bucket.putBytes(
      `bundles/${EXECUTIVE_FULL_VERSION}/${name}.ndjson.gz`,
      bytes,
      'application/gzip',
    );
    files.push({
      name,
      state: null,
      path: `${name}.ndjson.gz`,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      bytes: bytes.byteLength,
      rows: rows.length,
    });
  }
  const manifest: BundleManifest = {
    format: 'citizenrun-bundle',
    kind: 'full',
    version: EXECUTIVE_FULL_VERSION,
    schema_version: 1,
    schema_revision: 14,
    created_at: '2026-12-01T02:00:00.000Z',
    git_sha: 'f'.repeat(40),
    geometry_version: '20261201T010000Z-geometry',
    tiger_vintage: null,
    states: ['FL', 'LA', 'NC'],
    files,
    assets: [],
    datasets: {},
    checks: [],
    filing_sources: [],
    two_source_fields: 0,
    coverage_path: null,
    attribution_path: null,
  };
  await bucket.putJson(
    `bundles/${EXECUTIVE_FULL_VERSION}/manifest.json`,
    manifest,
    BundleManifestSchema,
  );
  await bucket.putJson(
    bucketKeys.pointer('full'),
    {
      kind: 'full',
      version: EXECUTIVE_FULL_VERSION,
      manifest: `bundles/${EXECUTIVE_FULL_VERSION}/manifest.json`,
      published_at: '2026-12-01T02:10:00.000Z',
    },
    BundlePointerSchema,
  );
}
