// A small ZZ full bundle for the coverage report's tests. Every value is made up. The labels its
// offices get from officeCompleteness, worked by hand at FIXTURE_AS_OF (19:00 on 1 November in the
// ZZ zone, already 2 November in UTC):
//   zz-us-house-1            us-house                  five values known, medium      complete
//   zz-county-commission-1   county-commission         fee, and a deadline on the
//                                                      ZZ day of FIXTURE_AS_OF         partial
//   zz-school-board-1        school-board              five values known, one low     partial
//   zz-school-board-2        school-board              placeholder                    minimal
//   zz-precinct-committee-1  party-precinct-committee  fee only                       minimal
// Current holders: two on the U.S. House seat (one with cash; a past holder with cash is not
// current) and one on each of the three local offices, none with cash.
import {
  BUNDLE_SCHEMA_REVISION,
  BUNDLE_SCHEMA_VERSION,
  BundleManifestSchema,
} from '@citizenrun/shared';
import type {
  BElection,
  BFilingTrack,
  BJurisdiction,
  BOffice,
  BOfficeholder,
  BundleFileName,
  BundleManifest,
} from '@citizenrun/shared';
import type { DataBucket } from '../../../lib/bucket.ts';
import { bucketKeys } from '../../../lib/bucket.ts';
import { encodeNdjsonGz } from '../../../lib/ndjson.ts';
import { sha256Hex } from '../../files.ts';
import {
  FIXTURE_URL,
  election,
  holder,
  jurisdiction,
  office,
  proof,
  track,
} from '../../testing/rows.ts';
import { FIXTURE_AS_OF, FIXTURE_VERSION } from './zz-stats.fixtures.ts';

export const ZZ_ZONE = 'America/Los_Angeles';
export const ZZ_COUNTY = 'fixture:county:zz-1';
export const ZZ_CITY = 'fixture:city:zz-1';

export type ZzRows = {
  readonly jurisdictions: readonly BJurisdiction[];
  readonly offices: readonly BOffice[];
  readonly elections: readonly BElection[];
  readonly filing_tracks: readonly BFilingTrack[];
  readonly officeholders: readonly BOfficeholder[];
};

const medium = proof();
const low = proof({ confidence: 'low', quote: null });

/** The ZZ rows; `countyZone` replaces the county's time zone. */
export function zzBundleRows(opts: { readonly countyZone?: string | null } = {}): ZzRows {
  const house = office('zz-us-house-1', {
    jurisdiction_key: 'state:ZZ',
    office_type_id: 'us-house',
    title: 'U.S. Representative, Fixture District 1',
    filing_fee_cents: 104_000,
    signatures_required: 0,
    where_to_file: 'Fixture Board of Elections',
    pay_annual_cents: 17_400_000,
    field_meta: {
      filing_fee_cents: medium,
      signatures_required: medium,
      where_to_file: medium,
      pay_annual_cents: medium,
    },
  });
  const commission = office('zz-county-commission-1', {
    jurisdiction_key: ZZ_COUNTY,
    office_type_id: 'county-commission',
    title: 'Fixture County Board of Commissioners',
    filing_fee_cents: 5_000,
    field_meta: { filing_fee_cents: medium },
  });
  const board = office('zz-school-board-1', {
    jurisdiction_key: ZZ_CITY,
    office_type_id: 'school-board',
    title: 'Fixture City School Board',
    filing_fee_cents: 2_500,
    signatures_required: 25,
    where_to_file: 'Fixture City Clerk',
    pay_amount_cents: 5_000,
    pay_kind: 'per_meeting',
    pay_period: 'meeting',
    field_meta: {
      filing_fee_cents: medium,
      signatures_required: medium,
      where_to_file: low,
      pay_amount_cents: medium,
    },
  });
  const placeholder = office('zz-school-board-2', {
    jurisdiction_key: ZZ_CITY,
    office_type_id: 'school-board',
    title: 'Fixture City School Board, Seat 2',
    placeholder: true,
  });
  const precinct = office('zz-precinct-committee-1', {
    jurisdiction_key: ZZ_COUNTY,
    office_type_id: 'party-precinct-committee',
    title: 'Fixture County Precinct Committee Member',
    party_selection: 'primary_ballot',
    filing_fee_cents: 0,
    field_meta: { filing_fee_cents: medium },
  });

  const houseGeneral = election('zz-us-house-1', '2027-11-02', {
    turnout_class: 'presidential_general',
  });
  const housePast = election('zz-us-house-1', '2026-03-03', { kind: 'primary' });
  const commissionGeneral = election('zz-county-commission-1', '2026-11-03');
  const boardGeneral = election('zz-school-board-1', '2027-05-04');
  const precinctPrimary = election('zz-precinct-committee-1', '2027-03-02', { kind: 'primary' });

  return {
    jurisdictions: [
      jurisdiction('state:ZZ', { kind: 'state', name: 'Fixture State', timezone: ZZ_ZONE }),
      jurisdiction(ZZ_COUNTY, {
        kind: 'county',
        name: 'Fixture County',
        parent_key: 'state:ZZ',
        timezone: opts.countyZone === undefined ? ZZ_ZONE : opts.countyZone,
      }),
      jurisdiction(ZZ_CITY, {
        kind: 'city',
        name: 'Fixture City',
        parent_key: ZZ_COUNTY,
        timezone: ZZ_ZONE,
      }),
    ],
    offices: [house, commission, board, placeholder, precinct],
    elections: [houseGeneral, housePast, commissionGeneral, boardGeneral, precinctPrimary],
    filing_tracks: [
      // Two tracks close together; the earlier closing date is the headline (L-headline-deadline).
      track(houseGeneral.source_key, {
        source_key: `${houseGeneral.source_key}|independent`,
        track: 'independent',
        closes_on: '2027-08-01',
      }),
      track(houseGeneral.source_key, {
        source_key: `${houseGeneral.source_key}|write_in`,
        track: 'write_in',
        closes_on: '2027-06-01',
        field_meta: { closes_on: medium },
      }),
      track(housePast.source_key, { closes_on: '2025-12-01' }),
      // Closes on the ZZ day of FIXTURE_AS_OF, which in UTC is already the day before.
      track(commissionGeneral.source_key, { closes_on: '2026-11-01' }),
      track(boardGeneral.source_key, { closes_on: '2027-02-01' }),
      track(precinctPrimary.source_key, { closes_on: null }),
    ],
    officeholders: [
      holder('zz-us-house-1', 'person:zz-a', {
        cash_on_hand_cents: 25_000_000,
        cash_as_of: '2026-09-30',
        cash_source_url: FIXTURE_URL,
      }),
      holder('zz-us-house-1', 'person:zz-b'),
      holder('zz-us-house-1', 'person:zz-c', {
        until: '2025-01-03',
        cash_on_hand_cents: 1_000,
        cash_as_of: '2024-12-31',
        cash_source_url: FIXTURE_URL,
      }),
      holder('zz-county-commission-1', 'person:zz-d'),
      holder('zz-school-board-1', 'person:zz-e'),
      holder('zz-precinct-committee-1', 'person:zz-f'),
    ],
  };
}

/** Writes the rows as a full bundle `version` and returns its manifest key. */
export async function writeZzBundle(
  bucket: DataBucket,
  rows: ZzRows = zzBundleRows(),
  version: string = FIXTURE_VERSION,
): Promise<string> {
  const files: BundleManifest['files'][number][] = [];
  const write = async (name: BundleFileName, list: readonly Readonly<Record<string, unknown>>[]) => {
    const path = `${name}.ndjson.gz`;
    const bytes = encodeNdjsonGz(list);
    await bucket.putBytes(bucketKeys.bundleFile(version, path), bytes, 'application/gzip');
    files.push({
      name,
      state: null,
      path,
      sha256: sha256Hex(bytes),
      bytes: bytes.byteLength,
      rows: list.length,
    });
  };
  await write('jurisdictions', rows.jurisdictions);
  await write('offices', rows.offices);
  await write('elections', rows.elections);
  await write('filing_tracks', rows.filing_tracks);
  await write('officeholders', rows.officeholders);
  const manifest = BundleManifestSchema.parse({
    format: 'citizenrun-bundle',
    kind: 'full',
    version,
    schema_version: BUNDLE_SCHEMA_VERSION,
    schema_revision: BUNDLE_SCHEMA_REVISION,
    created_at: FIXTURE_AS_OF,
    git_sha: '0'.repeat(40),
    geometry_version: '20261101T000000Z-geometry',
    tiger_vintage: null,
    states: ['ZZ'],
    files,
    assets: [],
    datasets: {},
    checks: [],
    filing_sources: [],
    two_source_fields: 0,
    coverage_path: `../../reports/coverage/${version}.json`,
    attribution_path: null,
  });
  const key = bucketKeys.bundleFile(version, 'manifest.json');
  await bucket.putJson(key, manifest, BundleManifestSchema);
  return key;
}
