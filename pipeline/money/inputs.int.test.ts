import { createHash } from 'node:crypto';
import {
  BElectionSchema,
  BFilingSchema,
  BOfficeSchema,
  BOfficeholderSchema,
  BResultSchema,
} from '@citizenrun/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { encodeNdjsonGz } from '../lib/ndjson.ts';
import { NO_FETCHER, createRunContext, runStage } from '../lib/runner.ts';
import type { RunContext, StageId, StageModule } from '../lib/runner.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { getTestBucket, resetStorage, testRunId } from '../testing/setup.ts';
import type { PipelineEnv } from '../env.ts';
import {
  loadCertifiedSenateResults,
  loadCurrentOfficeholders,
  loadFederalElections,
  loadFederalFilings,
  loadFederalOffices,
  loadLegislators,
} from './inputs.ts';

// Fixture people and offices in state ZZ; no real person or committee.
const ENV: PipelineEnv = Object.freeze({
  DATA_BUCKET: 'fixture',
  DATA_ENDPOINT: 'http://localhost:8333',
  DATA_REGION: 'us-east-1',
  DATA_ACCESS_KEY_ID: 'fixture',
  DATA_SECRET_ACCESS_KEY: 'fixture',
  S3_FORCE_PATH_STYLE: true,
  LOG_LEVEL: 'debug',
  PIPELINE_RUN_ID: null,
  FEC_API_KEY: null,
  PIPELINE_SCRATCH_URL: null,
  ANTHROPIC_API_KEY: null,
  AI_BUDGET_USD: null,
  AI_LABELS_BUDGET_USD: null,
  isCi: false,
});

const HOUSE = 'zz-u-s-representative-district-1';
const SENATE = 'zz-u-s-senator-class-2';
const STATE_HOUSE = 'zz-state-representative-district-1';

function office(slug: string, officeTypeId: string, districtKey: string) {
  return BOfficeSchema.parse({
    source_key: slug,
    slug,
    jurisdiction_key: 'state:ZZ',
    district_key: districtKey,
    office_type_id: officeTypeId,
    title: 'Fixture office',
    placeholder: false,
    seats: 1,
    body_size: null,
    seats_up_next: null,
    vacant_seats_up_next: null,
    term_years: null,
    term_limit_terms: null,
    partisan: null,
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
}

function holder(key: string, officeKey: string, person: string, until: string | null) {
  return BOfficeholderSchema.parse({
    source_key: key,
    office_key: officeKey,
    person_key: person,
    seat_label: null,
    since: null,
    until,
    seat_up_next: null,
    term_limited: null,
    not_running: null,
    cash_on_hand_cents: null,
    cash_as_of: null,
    cash_source_url: null,
  });
}

function election(key: string, officeKey: string, date: string) {
  return BElectionSchema.parse({
    source_key: key,
    office_key: officeKey,
    election_date: date,
    kind: 'general',
    party: null,
    turnout_class: 'midterm_general',
    deadline_conflict: null,
    field_meta: {},
  });
}

function result(key: string, officeKey: string, certified: boolean) {
  return BResultSchema.parse({
    source_key: key,
    office_key: officeKey,
    election_key: null,
    election_date: '2026-11-03',
    kind: 'general',
    party: null,
    turnout_class: 'midterm_general',
    total_votes: null,
    winner_votes: null,
    margin_votes: null,
    contested: null,
    candidates: null,
    certified,
    source_url: null,
    checked_at: null,
  });
}

function filing(key: string, officeHint: string | null, candidateId: string) {
  return BFilingSchema.parse({
    source_key: key,
    filing_key: key,
    source: 'fec',
    state: 'ZZ',
    election_kind: 'general',
    office_hint: officeHint,
    raw: {
      name: 'Fixture Candidate',
      first_name: 'Fixture',
      middle_name: null,
      last_name: 'Candidate',
      suffix: null,
      office_text: 'House',
      district_text: '01',
      jurisdiction_text: null,
      party: null,
      filed_on: null,
      status: 'filed',
      election_date: '2026-11-03',
      source_url: `https://www.fec.gov/data/candidate/${candidateId}/`,
    },
  });
}

function stage(id: StageId, files: Readonly<Record<string, readonly object[]>>): StageModule {
  return {
    id,
    milestone: 14,
    blockingChecks: [],
    states: () => Promise.resolve(['ZZ']),
    async run(_ctx, _state, opts) {
      const written = [];
      for (const [name, rows] of Object.entries(files)) {
        written.push(await opts.out.writeRows(name, rows as Record<string, unknown>[]));
      }
      return { files: written, checks: [], datasets: {} };
    },
  };
}

async function context(): Promise<{
  ctx: RunContext;
  bucket: DataBucket;
  warnings: () => Record<string, unknown>[];
  events: () => Record<string, unknown>[];
}> {
  const { bucket } = await getTestBucket('data');
  const { log, lines } = captureLogger();
  const ctx = createRunContext({
    env: { ...ENV, PIPELINE_RUN_ID: testRunId() },
    now: new Date('2026-12-04T12:00:00.000Z'),
    bucket,
    fetcher: NO_FETCHER,
    log,
  });
  return {
    ctx,
    bucket,
    warnings: () =>
      lines.map((line) => line.parsed).filter((line) => line['event'] === 'money.input_missing'),
    events: () => lines.map((line) => line.parsed),
  };
}

async function writeAll(ctx: RunContext): Promise<void> {
  const offices = [
    office(HOUSE, 'us-house', 'tiger:cd:9901'),
    office(SENATE, 'us-senate', 'tiger:state:99'),
    office(STATE_HOUSE, 'state-house', 'tiger:sldl:99001'),
  ];
  await runStage(
    stage('s02-known', {
      offices,
      officeholders: [
        holder('h1', HOUSE, 'bioguide:Z000001', null),
        holder('h2', SENATE, 'bioguide:Z000002', null),
        holder('h3', SENATE, 'bioguide:Z000003', '2025-01-03'),
        holder('h4', STATE_HOUSE, 'openstates:ocd-person/fixture', null),
      ],
    }),
    ctx,
    ['ZZ'],
    { dryRun: false },
  );
  await runStage(
    stage('s04-expand', {
      elections: [
        election('e1', HOUSE, '2026-11-03'),
        election('e2', SENATE, '2026-11-03'),
        election('e3', STATE_HOUSE, '2026-11-03'),
      ],
    }),
    ctx,
    ['ZZ'],
    { dryRun: false },
  );
  await runStage(
    stage('s07-results', {
      results: [result('r1', SENATE, true), result('r2', SENATE, false), result('r3', HOUSE, true)],
    }),
    ctx,
    ['ZZ'],
    { dryRun: false },
  );
  await runStage(
    stage('s08-filings', {
      fec: [
        filing('fec:zz-fixture-1', HOUSE, 'H6ZZ01001'),
        filing('fec:zz-fixture-2', null, 'H6ZZ01002'),
      ],
    }),
    ctx,
    ['ZZ'],
    { dryRun: false },
  );
}

const LEGISLATORS = [
  'last_name,first_name,middle_name,suffix,nickname,full_name,birthday,gender,type,state,district,senate_class,party,url,address,phone,contact_form,rss_url,twitter,facebook,youtube,youtube_id,bioguide_id,thomas_id,opensecrets_id,lis_id,fec_ids,cspan_id,govtrack_id,votesmart_id,ballotpedia_id,washington_post_id,icpsr_id,wikipedia_id',
  'Member,Fixture,,,,Fixture Member,,,rep,WY,1,,Fixture,,,,,,,,,,Z000001,,,,"H6ZZ01001,H8ZZ01001",,,,,,,',
  "O'Senator,Fixture,Q.,Jr.,Fix,Fixture O'Senator,,,sen,WY,,2,Fixture,,,,,,,,,,Z000002,,,,S6ZZ00001,,,,,,,",
].join('\n');

async function writeLegislators(bucket: DataBucket, edition: string, text: string, sha?: string) {
  const bytes = new TextEncoder().encode(text);
  await bucket.putBytes(
    bucketKeys.dataset('congress-legislators', edition, 'legislators-current.csv'),
    bytes,
    'text/csv',
  );
  await bucket.putBytes(
    bucketKeys.dataset('congress-legislators', edition, '_edition.json'),
    new TextEncoder().encode(
      JSON.stringify({
        dataset: 'congress-legislators',
        edition,
        downloaded_on: edition,
        source_url: 'https://unitedstates.github.io/congress-legislators/legislators-current.csv',
        seeded: false,
        files: [
          {
            name: 'legislators-current.csv',
            url: null,
            sha256: sha ?? createHash('sha256').update(bytes).digest('hex'),
            bytes: bytes.length,
            etag: null,
            last_modified: null,
          },
        ],
      }),
    ),
    'application/json',
  );
}

beforeEach(async () => {
  await resetStorage();
});

describe('the money inputs', () => {
  it('fixture stage outputs load', async () => {
    const { ctx, bucket, warnings } = await context();
    await writeAll(ctx);
    await writeLegislators(bucket, '2026-12-01', LEGISLATORS);
    const offices = await loadFederalOffices(ctx);
    expect(offices).toEqual([
      {
        officeKey: HOUSE,
        officeType: 'us-house',
        state: 'ZZ',
        district: '01',
        districtKey: 'tiger:cd:9901',
      },
      {
        officeKey: SENATE,
        officeType: 'us-senate',
        state: 'ZZ',
        district: null,
        districtKey: 'tiger:state:99',
      },
    ]);
    expect(
      (await loadFederalElections(ctx, offices)).map((e) => [e.electionKey, e.officeType]),
    ).toEqual([
      ['e1', 'us-house'],
      ['e2', 'us-senate'],
    ]);
    expect((await loadCurrentOfficeholders(ctx, offices)).map((h) => h.person_key)).toEqual([
      'bioguide:Z000001',
      'bioguide:Z000002',
    ]);
    const filings = await loadFederalFilings(ctx, offices);
    expect(filings.map((f) => [f.filingKey, f.officeKey, f.fecCandidateId])).toEqual([
      ['fec:zz-fixture-1', HOUSE, 'H6ZZ01001'],
    ]);
    expect((await loadCertifiedSenateResults(ctx, offices)).map((r) => r.source_key)).toEqual([
      'r1',
    ]);
    const legislators = await loadLegislators(ctx);
    expect(legislators).toEqual([
      {
        personKey: 'bioguide:Z000001',
        bioguideId: 'Z000001',
        fecIds: ['H6ZZ01001', 'H8ZZ01001'],
        senateClass: null,
        chamber: 'house',
        state: 'WY',
        district: '1',
        nameTokens: ['FIXTURE', 'MEMBER'],
      },
      {
        personKey: 'bioguide:Z000002',
        bioguideId: 'Z000002',
        fecIds: ['S6ZZ00001'],
        senateClass: 2,
        chamber: 'senate',
        state: 'WY',
        district: null,
        nameTokens: ['FIXTURE', 'Q', 'OSENATOR', 'JR', 'FIX'],
      },
    ]);
    expect(warnings()).toEqual([]);
  });

  it('a stage with a missing _meta.json gives [] and the money.input_missing warning', async () => {
    const { ctx, bucket, warnings } = await context();
    await bucket.putBytes(
      bucketKeys.stageOut('s04-expand', 'ZZ', 'elections.ndjson.gz'),
      encodeNdjsonGz([election('e1', HOUSE, '2026-11-03')]),
      'application/gzip',
    );
    expect(await loadFederalElections(ctx, [])).toEqual([]);
    expect(await loadLegislators(ctx)).toEqual([]);
    expect(warnings()).toEqual([
      expect.objectContaining({ stage: 's04-expand', file: 'elections' }),
      expect.objectContaining({ stage: 'congress-legislators', file: 'legislators-current.csv' }),
    ]);
  });

  it('a file whose SHA-256 differs from _meta.json is not read', async () => {
    const { ctx, bucket, warnings } = await context();
    await writeAll(ctx);
    await bucket.putBytes(
      bucketKeys.stageOut('s02-known', 'ZZ', 'offices.ndjson.gz'),
      encodeNdjsonGz([office(HOUSE, 'us-house', 'tiger:cd:9901')]),
      'application/gzip',
    );
    expect(await loadFederalOffices(ctx)).toEqual([]);
    expect(warnings()).toEqual([
      expect.objectContaining({ stage: 's02-known', scope: 'ZZ', file: 'offices' }),
    ]);
    // A legislators edition whose bytes differ from its record is passed over for an older one.
    await writeLegislators(bucket, '2026-11-01', LEGISLATORS);
    await writeLegislators(bucket, '2026-12-01', LEGISLATORS, 'f'.repeat(64));
    expect((await loadLegislators(ctx)).map((l) => l.bioguideId)).toEqual(['Z000001', 'Z000002']);
  });

  it('a legislators file without fec_ids fails the load', async () => {
    const { ctx, bucket } = await context();
    await writeLegislators(bucket, '2026-12-01', LEGISLATORS.replace('fec_ids', 'fec_numbers'));
    await expect(loadLegislators(ctx)).rejects.toThrow(/fec_ids/);
  });

  it('excludes territorial delegates outside covered states and logs the excluded count', async () => {
    const { ctx, bucket, events } = await context();
    const csv = [
      LEGISLATORS,
      'Delegate,Fixture,,,,Fixture Delegate,,,rep,GU,0,,Fixture,,,,,,,,,,Z000009,,,,H6GU00009,,,,,,,',
    ].join('\n');
    await writeLegislators(bucket, '2026-12-01', csv);
    const loaded = await loadLegislators(ctx);
    expect(loaded.map((member) => [member.bioguideId, member.state])).toEqual([
      ['Z000001', 'WY'],
      ['Z000002', 'WY'],
    ]);
    expect(events().filter((line) => line['event'] === 'money.members_outside_coverage')).toEqual([
      expect.objectContaining({ event: 'money.members_outside_coverage', members: 1 }),
    ]);
  });
});
