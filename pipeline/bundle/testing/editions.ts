// Published editions for the writer's tests: a small state of its own, and an accepted edition.
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import {
  BDistrictSchema,
  BJurisdictionSchema,
  BOfficeSchema,
  BUNDLE_LOAD_STATUS_KEY,
  BundleLoadStatusSchema,
  BundleManifestSchema,
} from '@citizenrun/shared';
import { box, exactGeometry } from '../../__fixtures__/s04/zz-units.ts';
import { bucketKeys } from '../../lib/bucket.ts';
import type { DataBucket } from '../../lib/bucket.ts';
import { encodeNdjsonGz } from '../../lib/ndjson.ts';
import { runStage } from '../../lib/runner.ts';
import { fixtureStage, zzContext } from './zz-outputs.ts';

type Rows = Record<string, unknown>[];

/**
 * Changes rows of a published edition, with its manifest, as an edition of an older writer has them.
 * A change is named by its file, or `<file>:<state>` where each state has its own.
 */
export async function changeEdition(
  bucket: DataBucket,
  version: string,
  changes: Readonly<Record<string, (rows: Rows) => Rows>>,
): Promise<void> {
  const manifest = await bucket.getJson(
    bucketKeys.bundleFile(version, 'manifest.json'),
    BundleManifestSchema,
  );
  if (manifest === null) throw new Error(`no manifest of ${version}`);
  const files = [...manifest.files];
  for (const [name, change] of Object.entries(changes)) {
    const [table, state] = name.split(':');
    const at = files.findIndex(
      (file) => file.name === table && (state === undefined || file.state === state),
    );
    const file = files[at];
    if (file === undefined) throw new Error(`no file ${name}`);
    const key = bucketKeys.bundleFile(version, file.path);
    const lines = gunzipSync((await bucket.getBytes(key)) ?? new Uint8Array())
      .toString('utf8')
      .split('\n')
      .filter((line) => line !== '');
    const rows = change(lines.map((line) => JSON.parse(line) as Record<string, unknown>));
    const body = encodeNdjsonGz(rows);
    await bucket.putBytes(key, body, 'application/gzip');
    const sha256 = createHash('sha256').update(body).digest('hex');
    files[at] = { ...file, sha256, bytes: body.byteLength, rows: rows.length };
  }
  await bucket.putJson(
    bucketKeys.bundleFile(version, 'manifest.json'),
    { ...manifest, files },
    BundleManifestSchema,
  );
}

/** Says that the loader holds the edition `version`. */
export async function accept(bucket: DataBucket, version: string): Promise<string> {
  const checked = '2026-11-26T16:30:00.000Z';
  await bucket.putJson(
    BUNDLE_LOAD_STATUS_KEY,
    {
      checked_at: checked,
      loads: [
        {
          kind: 'full',
          latest: version,
          status: 'loaded',
          failed_gate: null,
          active: { version, loaded_at: checked, rows: {} },
        },
      ],
    },
    BundleLoadStatusSchema,
  );
  return checked;
}

export async function writeMinimalState(
  bucket: DataBucket,
  state: string,
  fips: string,
  title: string,
  at: string,
): Promise<void> {
  const tag = at.replace(/[^A-Za-z0-9]/gu, '');
  const ctx = await zzContext(bucket, new Date(at), `setup-${state}-${tag}`);
  const jurKey = `state:${state}`;
  const distKey = `tiger:state:${fips}`;
  const geom = exactGeometry(distKey, box(-90, 30, -89, 31));
  const passed = (name: string) => ({ name, passed: true, detail: 'passed' });
  const jur = BJurisdictionSchema.parse({
    source_key: jurKey,
    kind: 'state',
    name: `Fixture ${state}`,
    state,
    census_id: null,
    parent_key: null,
    population: 1000,
    website: null,
    timezone: null,
    budget_cents: null,
    budget_year: null,
    census_active: null,
    label_lng: geom.label_point?.[0] ?? null,
    label_lat: geom.label_point?.[1] ?? null,
    field_meta: {},
  });
  const dist = BDistrictSchema.parse({
    source_key: distKey,
    jurisdiction_key: jurKey,
    name: `Fixture ${state} Statewide`,
    level: 'state',
    geometry_quality: 'exact',
    geom_hash: geom.geom_hash,
    population: 1000,
    population_18: 800,
    lean: null,
    lean_basis: null,
    field_meta: {},
  });
  const office = BOfficeSchema.parse({
    source_key: `${state.toLowerCase()}-governor`,
    slug: `${state.toLowerCase()}-governor`,
    office_type_id: 'governor',
    jurisdiction_key: jurKey,
    district_key: distKey,
    title,
    placeholder: false,
    seats: 1,
    body_size: null,
    seats_up_next: null,
    vacant_seats_up_next: null,
    term_years: 4,
    term_limit_terms: null,
    partisan: true,
    party_selection: null,
    electorate: null,
    pay_annual_cents: null,
    pay_kind: null,
    pay_amount_cents: null,
    pay_period: null,
    pay_change_note: null,
    benefits: null,
    hours_per_week: null,
    full_time: null,
    meeting_times: null,
    fits_day_job: null,
    filing_fee_cents: null,
    signatures_required: null,
    where_to_file: null,
    eligibility: null,
    field_meta: {},
  });
  await runStage(
    fixtureStage(
      's01-base',
      state,
      {
        jurisdictions: [jur],
        districts: [dist],
        district_fallbacks: [],
        geometry: [geom],
        coverage: [],
      },
      {
        checks: [
          passed('listing_header'),
          passed('unit_counts'),
          passed('join_rate'),
          passed(`geometry_valid:${state}`),
        ],
      },
    ),
    ctx,
    [state],
    { dryRun: false },
  );
  await runStage(
    fixtureStage('s02-known', state, {
      offices: [office],
      office_powers: [],
      people: [],
      officeholders: [],
      office_refs: [],
      elections: [],
    }),
    ctx,
    [state],
    { dryRun: false },
  );
  await runStage(
    fixtureStage('s04-expand', state, {
      offices: [],
      office_powers: [],
      elections: [],
      jurisdictions: [],
      districts: [],
      district_fallbacks: [],
      geometry: [],
      office_refs: [],
    }),
    ctx,
    [state],
    { dryRun: false },
  );
  await runStage(
    fixtureStage('s05-deadlines', state, { filing_tracks: [], facts: [] }),
    ctx,
    [state],
    { dryRun: false },
  );
}
