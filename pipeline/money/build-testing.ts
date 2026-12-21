// Test support for the money build: the made-up fixture stage outputs of `__fixtures__/build/`
// written to their stage keys in a test bucket, with the earlier stages' rows they need. Fixture
// people and committees only (state ZZ, committee ids of the C99999xxx range). Test code only.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import {
  BElectionSchema,
  BFilingSchema,
  BOfficeSchema,
  BOfficeholderSchema,
} from '@citizenrun/shared';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { encodeNdjsonGz } from '../lib/ndjson.ts';
import { NO_FETCHER, createRunContext, readStageMeta, runStage } from '../lib/runner.ts';
import type { RunContext, StageId, StageMeta, StageModule } from '../lib/runner.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { testRunId } from '../testing/setup.ts';
import type { PipelineEnv } from '../env.ts';
import { ConduitsStateSchema } from './conduits.ts';
import { FilingHeaderEntrySchema } from './types.ts';

export const BUILD_FIXTURES = join(import.meta.dirname, '__fixtures__', 'build');

export const BUILD_NOW = '2026-12-04T12:00:00.000Z';

export const BUILD_ENV: PipelineEnv = Object.freeze({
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

type Rows = Record<string, Record<string, unknown>[]>;
type StageFixture = {
  files: Rows;
  datasets?: StageMeta['datasets'];
  state?: unknown;
  headers?: unknown[];
  filingsLog?: Record<string, unknown>[];
};
type BaseFixture = {
  offices: { key: string; type: string; district: string }[];
  officeholders: { key: string; office: string; person: string }[];
  elections: { key: string; office: string; date: string; turnout: string }[];
  filings: {
    key: string;
    office: string;
    candidateId: string;
    first: string;
    last: string;
    electionDate: string;
  }[];
  legislators: string[];
};

/** A made-up fixture of the build folder, parsed. */
export function buildFixture(name: string): StageFixture {
  return JSON.parse(readFileSync(join(BUILD_FIXTURES, name), 'utf8')) as StageFixture;
}

/** A run context over the test bucket, with no fetcher and a captured log. */
export function buildContext(
  bucket: DataBucket,
  now: string = BUILD_NOW,
  runId: string = testRunId(),
): { ctx: RunContext; events: () => Record<string, unknown>[] } {
  const { log, lines } = captureLogger();
  const ctx = createRunContext({
    env: { ...BUILD_ENV, PIPELINE_RUN_ID: runId },
    now: new Date(now),
    bucket,
    fetcher: NO_FETCHER,
    log,
  });
  return { ctx, events: () => lines.map((line) => line.parsed) };
}

function stubStage(
  id: StageId,
  scope: string,
  files: Rows,
  datasets: StageMeta['datasets'] = {},
): StageModule {
  return {
    id,
    milestone: 14,
    blockingChecks: [],
    states: () => Promise.resolve([scope]),
    async run(_ctx, _state, opts) {
      const written = [];
      for (const [name, rows] of Object.entries(files)) {
        written.push(await opts.out.writeRows(name, rows));
      }
      return { files: written, checks: [], datasets };
    },
  };
}

/** Writes one stage output (parts, final names, `_meta.json`) with the runner itself. */
export async function writeStage(
  ctx: RunContext,
  id: StageId,
  scope: string,
  files: Rows,
  datasets?: StageMeta['datasets'],
): Promise<void> {
  const result = await runStage(stubStage(id, scope, files, datasets), ctx, [scope], {
    dryRun: false,
  });
  if (result.exitCode !== 0) {
    throw new Error(`the fixture stage ${id} was not written`);
  }
}

function office(key: string, type: string, district: string) {
  return BOfficeSchema.parse({
    source_key: key,
    slug: key,
    jurisdiction_key: 'state:ZZ',
    district_key: district,
    office_type_id: type,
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

function holder(key: string, officeKey: string, person: string) {
  return BOfficeholderSchema.parse({
    source_key: key,
    office_key: officeKey,
    person_key: person,
    seat_label: null,
    since: null,
    until: null,
    seat_up_next: null,
    term_limited: null,
    not_running: null,
    cash_on_hand_cents: null,
    cash_as_of: null,
    cash_source_url: null,
  });
}

function election(key: string, officeKey: string, date: string, turnout: string) {
  return BElectionSchema.parse({
    source_key: key,
    office_key: officeKey,
    election_date: date,
    kind: 'general',
    party: null,
    turnout_class: turnout,
    deadline_conflict: null,
    field_meta: {},
  });
}

function filing(spec: BaseFixture['filings'][number]) {
  return BFilingSchema.parse({
    source_key: spec.key,
    filing_key: spec.key,
    source: 'fec',
    state: 'ZZ',
    election_kind: 'general',
    office_hint: spec.office,
    raw: {
      name: `${spec.first} ${spec.last}`,
      first_name: spec.first,
      middle_name: null,
      last_name: spec.last,
      suffix: null,
      office_text: 'House',
      district_text: '01',
      jurisdiction_text: null,
      party: null,
      filed_on: null,
      status: 'filed',
      election_date: spec.electionDate,
      source_url: `https://www.fec.gov/data/candidate/${spec.candidateId}/`,
    },
  });
}

/**
 * A synthetic, open race for worked financial examples. The link keys must also exist
 * in the filing ledger. No legislator, current officeholder or result is implied.
 */
export async function writeCandidateRace(
  ctx: RunContext,
  candidates: readonly { key: string; candidateId: string }[],
): Promise<void> {
  const seat = 'zz-u-s-representative-district-1';
  const date = '2026-11-03';
  await writeStage(ctx, 's02-known', 'ZZ', {
    offices: [office(seat, 'us-house', 'tiger:cd:9901')],
    officeholders: [],
  });
  await writeStage(ctx, 's04-expand', 'ZZ', {
    elections: [election('zz-e-house-2026', seat, date, 'midterm_general')],
  });
  await writeStage(ctx, 's07-results', 'ZZ', { results: [] });
  await writeStage(ctx, 's08-filings', 'ZZ', {
    fec: candidates.map((candidate, i) =>
      filing({
        ...candidate,
        office: seat,
        first: 'Fixture',
        last: 'Zzmarker' + String.fromCharCode(97 + i),
        electionDate: date,
      }),
    ),
  });
}

/** The earlier stages' rows the money build reads: offices, holders, elections, filings, legislators. */
export async function writeBaseInputs(ctx: RunContext): Promise<void> {
  const base = JSON.parse(
    readFileSync(join(BUILD_FIXTURES, 'zz-base.json'), 'utf8'),
  ) as BaseFixture;
  await writeStage(ctx, 's02-known', 'ZZ', {
    offices: base.offices.map((o) => office(o.key, o.type, o.district)),
    officeholders: base.officeholders.map((h) => holder(h.key, h.office, h.person)),
  });
  await writeStage(ctx, 's04-expand', 'ZZ', {
    elections: base.elections.map((e) => election(e.key, e.office, e.date, e.turnout)),
  });
  await writeStage(ctx, 's07-results', 'ZZ', { results: [] });
  await writeStage(ctx, 's08-filings', 'ZZ', { fec: base.filings.map(filing) });
  const bytes = new TextEncoder().encode(`${base.legislators.join('\n')}\n`);
  const edition = '2026-12-01';
  await ctx.bucket.putBytes(
    bucketKeys.dataset('congress-legislators', edition, 'legislators-current.csv'),
    bytes,
    'text/csv',
  );
  await ctx.bucket.putBytes(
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
            sha256: createHash('sha256').update(bytes).digest('hex'),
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

/** The `s07-money-bulk` output, with `edit` applied to its files first. */
export async function writeBulk(ctx: RunContext, edit: (files: Rows) => void = () => undefined) {
  const bulk = buildFixture('zz-bulk.json');
  edit(bulk.files);
  await writeStage(ctx, 's07-money-bulk', 'US', bulk.files, bulk.datasets);
}

/** Every fixture input of the money build, written to its key in the test bucket. */
export async function writeBuildInputs(
  ctx: RunContext,
  edit: { bulk?: (files: Rows) => void } = {},
): Promise<void> {
  await writeBaseInputs(ctx);
  await writeBulk(ctx, edit.bulk);
  await writeStage(ctx, 's07-money-links', 'US', buildFixture('zz-links.json').files);
  const conduits = buildFixture('zz-conduits.json');
  await writeStage(ctx, 's07-money-conduits', 'US', conduits.files);
  await ctx.bucket.putJson(
    bucketKeys.fundingStateKey('conduits.json'),
    ConduitsStateSchema.parse(conduits.state),
    ConduitsStateSchema,
  );
  const raw = buildFixture('zz-raw.json');
  await writeStage(ctx, 's07-money-raw', 'US', raw.files);
  for (const header of raw.headers ?? []) {
    const value = FilingHeaderEntrySchema.parse(header);
    await ctx.bucket.putJson(
      bucketKeys.filingHeaderKey(value.fileNumber),
      value,
      FilingHeaderEntrySchema,
    );
  }
  await ctx.bucket.putBytes(
    bucketKeys.fundingStateKey('filings.ndjson.gz'),
    encodeNdjsonGz(raw.filingsLog ?? []),
    'application/gzip',
  );
}

/** The `s07-funding` output: each file's bytes (gunzipped text) and its `_meta.json`. */
export async function readFundingOutput(
  bucket: DataBucket,
): Promise<{ meta: StageMeta | null; text: Map<string, string>; sha: Map<string, string> }> {
  const meta = await readStageMeta(bucket, 's07-funding', 'US');
  const text = new Map<string, string>();
  const sha = new Map<string, string>();
  for (const file of meta?.files ?? []) {
    const json = file.name.endsWith('.json');
    const bytes = await bucket.getBytes(
      bucketKeys.stageOut('s07-funding', 'US', json ? file.name : `${file.name}.ndjson.gz`),
    );
    if (bytes !== null) {
      text.set(file.name, (json ? Buffer.from(bytes) : gunzipSync(bytes)).toString('utf8'));
      sha.set(file.name, file.sha256);
    }
  }
  return { meta, text, sha };
}

/** The rows of one output file, each parsed from its line. */
export function rowsOf(text: Map<string, string>, name: string): Record<string, unknown>[] {
  return (text.get(name) ?? '')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}
