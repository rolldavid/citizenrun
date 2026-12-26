// A made-up state ZZ for PIPE-derived's tests: offices, holders, results, a candidate list read in
// full, a Legistar client's stored state and a stage 9b vacancy. Every name, number and address is
// invented for the tests.
import { createHash } from 'node:crypto';
import type {
  BElection,
  BFiling,
  BFilingTrack,
  BOffice,
  BOfficeholder,
  BPerson,
  BResult,
} from '@citizenrun/shared';
import { election, holder, office, person, proof, track } from '../../bundle/testing/rows.ts';
import { bucketKeys } from '../../lib/bucket.ts';
import type { DataBucket } from '../../lib/bucket.ts';
import { encodeNdjsonGz } from '../../lib/ndjson.ts';
import { StageMetaSchema } from '../../lib/runner.ts';
import type { StageId, StageMeta } from '../../lib/runner.ts';
import {
  FILINGS_STAGE,
  metaFileName,
  rowsSha256,
  sortFilings,
  sourceFileKey,
} from '../../filings/state-files.ts';
import type { SourceSnapshot } from '../../filings/state-files.ts';
import { fixtureFilingRow } from '../../testing/filings.ts';
import type { VacancyRow } from '../local/holders.ts';
import { emptyClientState, writeClientState } from '../local/state.ts';
import type { LegistarClientState } from '../local/state.ts';
import type { DeriveFilingAdapter, S10Deps } from '../s10-derive.ts';

export const STATE = 'ZZ';
export const NOW = '2027-03-20T12:00:00.000Z';
export const TODAY = '2027-03-20';
export const FINISHED = '2027-03-19T06:00:00.000Z';
export const RESULTS_URL = 'https://example.test/zz/results-2024';
export const LIST_URL = 'https://example.test/zz/candidates';
export const LIST_FETCHED = '2027-03-15T09:29:00.000Z';
export const CITY_RECORDS = 'https://webapi.legistar.com/v1/zz-city/Bodies/7/OfficeRecords';
export const CITY_PROCESSED = '2027-03-19T03:00:00.000Z';

export const DISTRICT_1 = 'zz-a-county-commission-district-1';
export const SHERIFF = 'zz-a-county-sheriff';
export const COUNCIL_2 = 'zz-a-city-council-district-2';
export const COUNCIL_3 = 'zz-a-city-council-district-3';
export const COUNCIL_4 = 'zz-a-city-council-district-4';
export const HOUSE_1 = 'zz-us-house-district-1';
export const WATER = 'zz-a-water-board';

export const NEXT_GENERAL = '2027-11-02';

export const ADAPTERS: readonly DeriveFilingAdapter[] = [
  { id: 'zz-list', state: STATE, coversLocalOffices: true },
];

export const DEPS: S10Deps = {
  filingAdapters: ADAPTERS,
  officeLevels: () =>
    Promise.resolve(
      new Map([
        ['county-commission', 'county'],
        ['sheriff', 'county'],
        ['city-council', 'local'],
        ['us-house', 'federal'],
        ['state-house', 'state'],
        ['water-board', 'special'],
      ]),
    ),
};

export function result(officeKey: string, date: string, extra: Partial<BResult> = {}): BResult {
  return {
    source_key: `${officeKey}|${date}|general|`,
    office_key: officeKey,
    election_key: null,
    election_date: date,
    kind: 'general',
    party: null,
    turnout_class: 'presidential_general',
    total_votes: 2000,
    winner_votes: 1200,
    margin_votes: 400,
    contested: true,
    yes_votes: null,
    no_votes: null,
    retained: null,
    takes_office_on: null,
    takes_office_basis: null,
    candidates: [
      { name: 'Pat Q. Rivera', party: null, votes: 1200, winner: true },
      { name: 'Robin Hale', party: null, votes: 800, winner: false },
    ],
    certified: true,
    source_url: RESULTS_URL,
    checked_at: '2024-12-01T00:00:00.000Z',
    ...extra,
  };
}

export function filing(
  officeHint: string | null,
  first: string,
  last: string,
  date = NEXT_GENERAL,
): BFiling {
  const raw = fixtureFilingRow({
    name: `${first} ${last}`,
    first_name: first,
    last_name: last,
    election_date: date,
    office_text: `Fixture office ${officeHint ?? 'unknown'}`,
  });
  const key = `${STATE}|zz-list|${date}|${raw.office_text.toLowerCase()}|${raw.name}`;
  return {
    source_key: key,
    filing_key: key,
    source: 'zz-list',
    state: STATE,
    election_kind: 'general',
    office_hint: officeHint,
    raw,
  };
}

export function stateRecord(
  personId: string,
  personName: string,
  start: string,
  end: string | null,
  title = 'Council Member District 2',
) {
  return {
    recordId: `${personId}${start.replaceAll('-', '')}`,
    personId,
    personName,
    title,
    memberType: 'Council Member',
    start,
    end,
  };
}

export function cityState(): LegistarClientState {
  return {
    ...emptyClientState('zz-city'),
    main_body_id: '7',
    processed_on: '2027-03-19',
    processed_at: CITY_PROCESSED,
    records: [
      stateRecord('201', 'Sam Ortiz', '2025-01-01', '2026-12-31'),
      stateRecord('201', 'Sam Ortiz', '2027-01-01', '2028-12-31'),
      stateRecord('202', 'Jo Park', '2025-01-01', '2028-12-31', 'Council Member District 3'),
      stateRecord('900', 'Vacant', '2027-02-01', null, 'Council Member District 4'),
    ],
  };
}

export const vacancyRow: VacancyRow = {
  office_key: COUNCIL_4,
  seat_label: null,
  start: '2027-02-01',
  end: null,
  source_url: CITY_RECORDS,
  checked_at: CITY_PROCESSED,
};

/** The fixture state's rows, by the stage that writes them. */
export function fixtureRows() {
  const offices: BOffice[] = [
    office(DISTRICT_1, { term_years: 4, seats_up_next: 1 }),
    office(SHERIFF, { office_type_id: 'sheriff', term_years: 4 }),
    office(COUNCIL_2, {
      office_type_id: 'city-council',
      term_years: 1,
      // One-year terms since the start of 2025: the third runs on TODAY.
      term_limit_terms: 3,
      field_meta: {
        term_limit_terms: proof({ rule_citation: 'Fixture City Charter 2-1' }),
      },
    }),
    office(COUNCIL_3, { office_type_id: 'city-council', term_years: 2 }),
    office(COUNCIL_4, { office_type_id: 'city-council', term_years: 2, seats_up_next: 1 }),
    office(WATER, { office_type_id: 'water-board' }),
  ];
  const known = {
    offices: [office(HOUSE_1, { office_type_id: 'us-house', term_years: 2 })],
    people: [person('bioguide:Z000001')],
    officeholders: [holder(HOUSE_1, 'bioguide:Z000001', { since: '2023-01-03' })],
  };
  const local = {
    people: [
      person('legistar:zz-county:101', {
        name: 'Lee Morgan',
        first_name: 'Lee',
        last_name: 'Morgan',
      }),
      person('legistar:zz-city:201', { name: 'Sam Ortiz', first_name: 'Sam', last_name: 'Ortiz' }),
      person('legistar:zz-city:202', { name: 'Jo Park', first_name: 'Jo', last_name: 'Park' }),
    ] satisfies BPerson[],
    officeholders: [
      holder(SHERIFF, 'legistar:zz-county:101', {
        source_key: `${SHERIFF}|legistar:zz-county:101|2021-01-01`,
        since: '2021-01-01',
        field_meta: { person: proof() },
      }),
      holder(COUNCIL_2, 'legistar:zz-city:201', {
        source_key: `${COUNCIL_2}|legistar:zz-city:201|2025-01-01`,
        since: '2025-01-01',
      }),
      holder(COUNCIL_3, 'legistar:zz-city:202', {
        source_key: `${COUNCIL_3}|legistar:zz-city:202|2025-01-01`,
        since: '2025-01-01',
      }),
    ] satisfies BOfficeholder[],
    vacancies: [vacancyRow],
  };
  const elections: BElection[] = [
    election(COUNCIL_2, NEXT_GENERAL),
    election(COUNCIL_3, NEXT_GENERAL),
    election(DISTRICT_1, '2028-11-07'),
  ];
  const tracks: BFilingTrack[] = [
    track(`${COUNCIL_2}|${NEXT_GENERAL}|general|`, { closes_on: '2027-03-01' }),
    track(`${COUNCIL_3}|${NEXT_GENERAL}|general|`, { closes_on: '2027-03-01' }),
  ];
  const results: BResult[] = [
    result(DISTRICT_1, '2024-11-05'),
    result(SHERIFF, '2024-11-05', {
      candidates: [{ name: 'Dana Fox', party: null, votes: 900, winner: true }],
    }),
    result(WATER, '2024-11-05'),
  ];
  const filings: BFiling[] = [filing(COUNCIL_2, 'Avery', 'Chen'), filing(COUNCIL_3, 'Jo', 'Park')];
  return { offices, known, local, elections, tracks, results, filings };
}

const META_TIMES = { started_at: '2027-03-19T05:00:00.000Z', finished_at: FINISHED };

/** Writes a complete stage output of the state: each file's rows, then `_meta.json` listing them. */
export async function writeOutput(
  bucket: DataBucket,
  stage: StageId,
  files: Readonly<Record<string, readonly unknown[]>>,
  datasets: StageMeta['datasets'] = {},
): Promise<void> {
  const entries = [];
  for (const [name, rows] of Object.entries(files)) {
    const bytes = encodeNdjsonGz(rows as readonly Readonly<Record<string, unknown>>[]);
    await bucket.putBytes(
      bucketKeys.stageOut(stage, STATE, `${name}.ndjson.gz`),
      bytes,
      'application/gzip',
    );
    entries.push({
      name,
      rows: rows.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    });
  }
  await bucket.putJson(
    bucketKeys.stageMeta(stage, STATE),
    {
      stage,
      state: STATE,
      run_id: 'fixture-run',
      ...META_TIMES,
      git_sha: null,
      files: entries,
      checks: [],
      datasets,
    },
    StageMetaSchema,
  );
}

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** Writes the state's filings output: one source's full snapshot, its rows and its facts. */
export async function writeFilings(
  bucket: DataBucket,
  rows: readonly BFiling[],
  facts: readonly unknown[] = [],
  parseErrors = 0,
): Promise<void> {
  const source = 'zz-list';
  const sorted = sortFilings(rows);
  const rowBytes = encodeNdjsonGz(sorted);
  const factBytes = encodeNdjsonGz(facts as readonly Readonly<Record<string, unknown>>[]);
  const snapshot: SourceSnapshot = {
    source,
    state: STATE,
    snapshot: 'full',
    url: LIST_URL,
    fetched_at: LIST_FETCHED,
    rows: sorted.length,
    rows_sha256: rowsSha256(sorted),
    parse_errors: parseErrors,
    raw_key: `raw/filings/${STATE}/2027-03-15/${source}/092900Z.csv`,
    raw_sha256: 'c'.repeat(64),
    etag: null,
    last_modified: null,
    party_labels: [],
    status_labels: [],
    run_id: 'fixture-run',
  };
  const snapshotBytes = new TextEncoder().encode(JSON.stringify(snapshot));
  await bucket.putBytes(sourceFileKey(STATE, source, 'rows'), rowBytes, 'application/gzip');
  await bucket.putBytes(sourceFileKey(STATE, source, 'facts'), factBytes, 'application/gzip');
  await bucket.putBytes(
    sourceFileKey(STATE, source, 'snapshot'),
    snapshotBytes,
    'application/json',
  );
  await bucket.putJson(
    bucketKeys.stageMeta(FILINGS_STAGE, STATE),
    {
      stage: FILINGS_STAGE,
      state: STATE,
      run_id: 'fixture-run',
      ...META_TIMES,
      git_sha: null,
      files: [
        { name: metaFileName(source, 'rows'), rows: sorted.length, sha256: sha256(rowBytes) },
        { name: metaFileName(source, 'facts'), rows: facts.length, sha256: sha256(factBytes) },
        { name: metaFileName(source, 'snapshot'), rows: 1, sha256: sha256(snapshotBytes) },
      ],
      checks: [],
      datasets: {},
    },
    StageMetaSchema,
  );
}

/** Seeds every input of the fixture state. */
export async function seedDeriveInputs(
  bucket: DataBucket,
  opts: { readonly stage8Facts?: readonly unknown[]; readonly listErrors?: number } = {},
): Promise<void> {
  const rows = fixtureRows();
  await writeOutput(bucket, 's02-known', {
    offices: rows.known.offices,
    people: rows.known.people,
    officeholders: rows.known.officeholders,
    elections: [],
  });
  await writeOutput(bucket, 's04-expand', { offices: rows.offices, elections: rows.elections });
  await writeOutput(bucket, 's05-deadlines', { filing_tracks: rows.tracks });
  await writeOutput(
    bucket,
    's07-results',
    { results: rows.results },
    {
      'zz-results': {
        edition: '2024',
        downloaded_on: '2024-12-01',
        source_url: RESULTS_URL,
      },
    },
  );
  await writeOutput(bucket, 's09-local', {
    people: rows.local.people,
    officeholders: rows.local.officeholders,
    vacancies: rows.local.vacancies,
  });
  await writeFilings(bucket, rows.filings, opts.stage8Facts ?? [], opts.listErrors ?? 0);
  await writeClientState({ bucket }, cityState());
}
