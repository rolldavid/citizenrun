// Two fixture editions of a Kentucky and Washington full bundle for the office-coverage report's
// tests. Every office, place, person, filing and address is invented; every link is on a reserved
// test domain. `before` and `after` differ as the comparison tests need:
//   ky-fixture-house-1     supported in both, then its fee is gone in `after` (a lost seat)
//   ky-fixture-clerk-1     a closing date on one track, a fee on another: never a route (cross-track)
//   ky-fixture-clerk-2     a placeholder
//   ky-fixture-assessor-1  a holder whose term ends in the horizon, and no election row
//   wa-fixture-council-1   supported; in `after` its office and track rows appear twice
//   wa-fixture-council-2   supported in `before`, removed in `after`
//   wa-fixture-water-1     the small local body: no place to file in `before`, sourced in `after`
// `before` pins a records bundle; `after` does not (a missing family).
import {
  BUNDLE_SCHEMA_REVISION,
  BUNDLE_SCHEMA_VERSION,
  BundleManifestSchema,
  campaignLinkSourceKey,
  genericRunPlanTemplate,
} from '@citizenrun/shared';
import type {
  BCampaignLink,
  BFiling,
  BForm,
  BundleFileName,
  BundleManifest,
  FieldMetaRow,
} from '@citizenrun/shared';
import { KindManifestSchema } from '@citizenrun/shared/kinds';
import type { BRecordBodyMember, KindManifest } from '@citizenrun/shared/kinds';
import { election, holder, jurisdiction, office, person, track } from '../../../../bundle/testing/rows.ts';
import { sha256Hex } from '../../../../bundle/files.ts';
import { bucketKeys } from '../../../../lib/bucket.ts';
import type { DataBucket } from '../../../../lib/bucket.ts';
import { encodeNdjsonGz } from '../../../../lib/ndjson.ts';
import type { TemplateLookup } from '../adapt.ts';

export const BEFORE_VERSION = '20270301T120000Z-full';
export const AFTER_VERSION = '20270308T120000Z-full';
export const BEFORE_AS_OF = '2027-03-01T12:00:00.000Z';
export const AFTER_AS_OF = '2027-03-08T12:00:00.000Z';
export const RECORDS_VERSION = '20270301T060000Z-records';
export const FILINGS_VERSION = '20270301T110000Z-filings';
export const WATER_DISTRICT = 'fixture:special:wa-1';

const SOURCE = 'https://elections.example/fixture-guide';
const GIT_SHA = '0'.repeat(40);

/** A template lookup that gives every state the generic plan: the tests need no real state rule. */
export const fixtureTemplates: TemplateLookup = (state) => genericRunPlanTemplate(state);

type Variant = 'before' | 'after';
type Rows = Partial<Record<BundleFileName, readonly Readonly<Record<string, unknown>>[]>>;

function proof(checkedAt: string): FieldMetaRow {
  return { source_url: SOURCE, quote: 'Fixture quote.', confidence: 'high', checked_at: checkedAt };
}

/** A track with every value sourced: dates, a fee and a place to file. */
function fullTrack(electionKey: string, kind: 'independent' | 'nonpartisan', checkedAt: string) {
  const meta = proof(checkedAt);
  return track(electionKey, {
    source_key: `${electionKey}|${kind}`,
    track: kind,
    opens_on: '2027-05-01',
    closes_on: '2027-06-01',
    fee_cents: 5_000,
    where_to_file: 'Fixture filing office',
    basis: 'scraped',
    source_url: SOURCE,
    quote: 'Fixture quote.',
    rule_citation: null,
    confidence: 'high',
    checked_at: checkedAt,
    field_meta: { opens_on: meta, closes_on: meta, fee_cents: meta, where_to_file: meta },
  });
}

function sourcedElection(slug: string, checkedAt: string) {
  return election(slug, '2027-11-02', {
    turnout_class: 'odd_year_general',
    field_meta: { election_date: proof(checkedAt) },
  });
}

function fixtureOffice(slug: string, jurisdictionKey: string, type: string, checkedAt: string) {
  return office(slug, {
    jurisdiction_key: jurisdictionKey,
    office_type_id: type,
    title: `Fixture ${type}`,
    eligibility: [
      {
        kind: 'min_age',
        value: '18',
        quote: 'Fixture quote.',
        source_url: SOURCE,
        confidence: 'high',
      },
    ],
    field_meta: { eligibility: proof(checkedAt) },
  });
}

function form(state: string, checkedAt: string): BForm {
  return {
    source_key: `${state}|fixture-declaration`,
    state,
    office_type_id: null,
    jurisdiction_key: null,
    kind: 'declaration',
    ballot_line: null,
    title: 'Fixture declaration of candidacy',
    source_url: SOURCE,
    asset: `../../assets/forms/${'b'.repeat(64)}.pdf`,
    sha256: 'b'.repeat(64),
    field_map: null,
    status: 'link_only',
    check_by_hand: false,
    checked_at: checkedAt,
  };
}

function filing(officeHint: string | null, name: string): BFiling {
  const key = `KY|fixture-sos|2027-11-02|fixture office|${name}`;
  return {
    source_key: key,
    filing_key: key,
    source: 'fixture-sos',
    state: 'KY',
    election_kind: 'general',
    office_hint: officeHint,
    raw: {
      name,
      first_name: null,
      middle_name: null,
      last_name: null,
      suffix: null,
      office_text: 'Fixture office',
      district_text: null,
      jurisdiction_text: null,
      party: null,
      filed_on: '2027-02-20',
      status: 'filed',
      election_date: '2027-11-02',
      source_url: SOURCE,
    },
  };
}

function link(filingKey: string, checkedAt: string): BCampaignLink {
  const subject = `filing:${filingKey}`;
  const url = 'https://campaign.example/fixture';
  return {
    source_key: campaignLinkSourceKey(subject, 'website', url),
    subject_key: subject,
    kind: 'website',
    url,
    source_kind: 'state_list',
    source_url: SOURCE,
    reachable: true,
    checked_at: checkedAt,
    field_meta: {},
  };
}

/** The full bundle's rows of one variant. */
export function editionRows(variant: Variant): Rows {
  const checkedAt = variant === 'before' ? '2027-03-01T00:00:00.000Z' : '2027-03-08T00:00:00.000Z';
  const house = fixtureOffice('ky-fixture-house-1', 'state:KY', 'state-house', checkedAt);
  const clerk = fixtureOffice('ky-fixture-clerk-1', 'fixture:county:ky-1', 'county-clerk', checkedAt);
  const placeholder = office('ky-fixture-clerk-2', {
    jurisdiction_key: 'fixture:county:ky-1',
    office_type_id: 'county-clerk',
    title: 'Fixture county clerk, seat 2',
    placeholder: true,
  });
  const assessor = fixtureOffice(
    'ky-fixture-assessor-1',
    'fixture:county:ky-1',
    'county-assessor',
    checkedAt,
  );
  const council1 = fixtureOffice('wa-fixture-council-1', 'fixture:city:wa-1', 'city-council', checkedAt);
  const council2 = fixtureOffice('wa-fixture-council-2', 'fixture:city:wa-1', 'city-council', checkedAt);
  const water = fixtureOffice('wa-fixture-water-1', WATER_DISTRICT, 'water-district-board', checkedAt);

  const houseElection = sourcedElection(house.slug, checkedAt);
  const clerkElection = sourcedElection(clerk.slug, checkedAt);
  const council1Election = sourcedElection(council1.slug, checkedAt);
  const council2Election = sourcedElection(council2.slug, checkedAt);
  const waterElection = sourcedElection(water.slug, checkedAt);
  const meta = proof(checkedAt);

  const houseTrack =
    variant === 'before'
      ? fullTrack(houseElection.source_key, 'independent', checkedAt)
      : { ...fullTrack(houseElection.source_key, 'independent', checkedAt), fee_cents: null, field_meta: { opens_on: meta, closes_on: meta, where_to_file: meta } };
  // The clerk's two tracks: a closing date on one, a fee on the other.
  const clerkDates = track(clerkElection.source_key, {
    source_key: `${clerkElection.source_key}|independent`,
    track: 'independent',
    opens_on: '2027-05-01',
    closes_on: '2027-06-01',
    where_to_file: 'Fixture county clerk',
    basis: 'scraped',
    source_url: SOURCE,
    confidence: 'high',
    checked_at: checkedAt,
    field_meta: { opens_on: meta, closes_on: meta, where_to_file: meta },
  });
  const clerkFee = track(clerkElection.source_key, {
    source_key: `${clerkElection.source_key}|write_in`,
    track: 'write_in',
    fee_cents: 2_500,
    where_to_file: 'Fixture county clerk',
    basis: 'scraped',
    source_url: SOURCE,
    confidence: 'high',
    checked_at: checkedAt,
    field_meta: { fee_cents: meta, where_to_file: meta },
  });
  const council1Track = fullTrack(council1Election.source_key, 'nonpartisan', checkedAt);
  const waterTrack =
    variant === 'before'
      ? { ...fullTrack(waterElection.source_key, 'nonpartisan', checkedAt), where_to_file: null, field_meta: { opens_on: meta, closes_on: meta, fee_cents: meta } }
      : fullTrack(waterElection.source_key, 'nonpartisan', checkedAt);

  const offices = [house, clerk, placeholder, assessor, council1, water];
  const elections = [houseElection, clerkElection, council1Election, waterElection];
  const tracks = [houseTrack, clerkDates, clerkFee, council1Track, waterTrack];
  if (variant === 'before') {
    offices.push(council2);
    elections.push(council2Election);
    tracks.push(fullTrack(council2Election.source_key, 'nonpartisan', checkedAt));
  } else {
    // The same office and route listed twice: counted once.
    offices.push(council1);
    tracks.push(council1Track);
  }
  const filingRows = [filing(house.slug, 'Fixture Candidate A'), filing(null, 'Fixture Candidate B')];

  return {
    jurisdictions: [
      jurisdiction('state:KY', { kind: 'state', name: 'Fixture Kentucky', state: 'KY', timezone: 'America/New_York' }),
      jurisdiction('fixture:county:ky-1', {
        kind: 'county',
        name: 'Fixture County',
        state: 'KY',
        parent_key: 'state:KY',
        timezone: 'America/New_York',
      }),
      jurisdiction('state:WA', { kind: 'state', name: 'Fixture Washington', state: 'WA', timezone: 'America/Los_Angeles' }),
      jurisdiction('fixture:city:wa-1', {
        kind: 'city',
        name: 'Fixture City',
        state: 'WA',
        parent_key: 'state:WA',
        timezone: 'America/Los_Angeles',
      }),
      jurisdiction(WATER_DISTRICT, {
        kind: 'special_district',
        name: 'Fixture Water District',
        state: 'WA',
        parent_key: 'state:WA',
        timezone: 'America/Los_Angeles',
      }),
    ],
    offices,
    elections,
    filing_tracks: tracks,
    officeholders: [
      holder(house.slug, 'fixture-person:ky-1', {
        since: '2025-01-01',
        term_end: '2029-01-01',
        field_meta: { since: meta, term_end: meta },
      }),
      holder(assessor.slug, 'fixture-person:ky-2', { since: '2023-01-01', term_end: '2027-12-31' }),
      holder(council1.slug, 'fixture-person:wa-1'),
    ],
    people: [
      person('fixture-person:ky-1'),
      person('fixture-person:ky-2', { slug: 'fixture-person-00000002' }),
      person('fixture-person:wa-1', { slug: 'fixture-person-00000003' }),
    ],
    forms: [form('KY', checkedAt), form('WA', checkedAt)],
    finance_report_deadlines: [],
    filings: filingRows,
    campaign_links: [link(filingRows[0]?.filing_key ?? '', checkedAt)],
  };
}

/** One record body member for the Kentucky house holder. */
export function recordMembers(): BRecordBodyMember[] {
  return [
    {
      source_key: 'ky-house|fixture-person:ky-1',
      body_key: 'ky-house',
      person_key: 'fixture-person:ky-1',
      office_key: 'ky-fixture-house-1',
      first_day: '2025-01-01',
      last_day: null,
      is_current: true,
      roll_calls_in_service: 20,
      roll_calls_linked: 20,
      complete: true,
      votes_cast: 19,
    },
  ];
}

async function writeFiles(
  bucket: DataBucket,
  version: string,
  rows: Rows,
): Promise<BundleManifest['files'][number][]> {
  const files: BundleManifest['files'][number][] = [];
  for (const [name, list] of Object.entries(rows) as [BundleFileName, Rows[BundleFileName]][]) {
    const path = `${name}.ndjson.gz`;
    const bytes = encodeNdjsonGz(list ?? []);
    await bucket.putBytes(bucketKeys.bundleFile(version, path), bytes, 'application/gzip');
    files.push({
      name,
      state: null,
      path,
      sha256: sha256Hex(bytes),
      bytes: bytes.byteLength,
      rows: (list ?? []).length,
    });
  }
  return files;
}

/** Writes a full (or filings) bundle and returns its manifest. */
export async function writeBundle(
  bucket: DataBucket,
  opts: {
    readonly version: string;
    readonly kind?: 'full' | 'filings';
    readonly createdAt: string;
    readonly rows: Rows;
    readonly states?: readonly string[];
    readonly revision?: number;
    readonly coverage?: boolean;
  },
): Promise<BundleManifest> {
  const kind = opts.kind ?? 'full';
  const files = await writeFiles(bucket, opts.version, opts.rows);
  const manifest = BundleManifestSchema.parse({
    format: 'citizenrun-bundle',
    kind,
    version: opts.version,
    schema_version: BUNDLE_SCHEMA_VERSION,
    schema_revision: opts.revision ?? BUNDLE_SCHEMA_REVISION,
    created_at: opts.createdAt,
    git_sha: GIT_SHA,
    geometry_version: kind === 'full' ? '20270101T000000Z-geometry' : null,
    tiger_vintage: null,
    states: opts.states ?? ['KY', 'WA'],
    files,
    assets: [],
    datasets: { 'fixture-dataset': { edition: '2027', downloaded_on: '2027-01-15', source_url: SOURCE } },
    checks: [],
    filing_sources: [],
    two_source_fields: 0,
    coverage_path: opts.coverage === true ? `../../reports/coverage/${opts.version}.json` : null,
    attribution_path: null,
  });
  await bucket.putJson(bucketKeys.bundleFile(opts.version, 'manifest.json'), manifest, BundleManifestSchema);
  return manifest;
}

/** Writes the records bundle with its one member file. */
export async function writeRecords(bucket: DataBucket, version: string = RECORDS_VERSION): Promise<KindManifest> {
  const bytes = encodeNdjsonGz(recordMembers());
  const path = 'record_body_members.ndjson.gz';
  await bucket.putBytes(bucketKeys.bundleFile(version, path), bytes, 'application/gzip');
  const manifest = KindManifestSchema.parse({
    format: 'citizenrun-bundle',
    kind: 'records',
    version,
    schema_version: BUNDLE_SCHEMA_VERSION,
    schema_revision: BUNDLE_SCHEMA_REVISION,
    created_at: '2027-03-01T06:00:00.000Z',
    git_sha: GIT_SHA,
    scopes: ['KY'],
    bodies: ['ky-house'],
    rule_version: 'r1',
    rubric_version: null,
    files: [
      {
        name: 'record_body_members',
        part: '',
        path,
        sha256: sha256Hex(bytes),
        bytes: bytes.byteLength,
        rows: 1,
      },
    ],
    datasets: {},
    checks: [],
    reports_path: null,
    attribution_path: null,
  });
  await bucket.putJson(bucketKeys.bundleFile(version, 'manifest.json'), manifest, KindManifestSchema);
  return manifest;
}

/** Both editions in one bucket, the way staging holds successive versions. */
export async function writeBothEditions(bucket: DataBucket): Promise<void> {
  await writeBundle(bucket, { version: BEFORE_VERSION, createdAt: BEFORE_AS_OF, rows: editionRows('before') });
  await writeRecords(bucket);
  await writeBundle(bucket, { version: AFTER_VERSION, createdAt: AFTER_AS_OF, rows: editionRows('after') });
}
