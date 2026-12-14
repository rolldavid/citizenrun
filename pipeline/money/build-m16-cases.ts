// End-to-end test suite for the federal money additions (Form 3L, LD-203/LD-2 registrant fields,
// platform totals, leadership PAC sponsor links, and the 2022 cycle fallback). Shared between the
// integration harness (storage bucket) and the unit harness (memory bucket). Test code only.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { crc32, deflateRawSync, gunzipSync } from 'node:zlib';
import {
  BElectionSchema,
  BFilingSchema,
  BOfficeSchema,
  BOfficeholderSchema,
  BUNDLE_SCHEMA_REVISION,
  BUNDLE_SCHEMA_VERSION,
  ISSUE_IDS,
} from '@citizenrun/shared';
import { KindManifestSchema } from '@citizenrun/shared/kinds';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { bucketKeys, form3lCacheKey } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import {
  Form3lThresholdsFileSchema,
  FundingScopesFileSchema,
  LdaRegistrantsFileSchema,
  LinksFileSchema,
  PlatformsFileSchema,
  loadFundingFiles,
} from '../lib/data-files-funding.ts';
import type { FundingFiles } from '../lib/data-files-funding.ts';
import { TestClock, makeFetcher, removeStateDirs, robotsAnswer } from '../lib/fetch/test-fakes.ts';
import type { Scripted } from '../lib/fetch/test-fakes.ts';
import { encodeNdjsonGz } from '../lib/ndjson.ts';
import { repoRoot } from '../lib/paths.ts';
import { createRunContext, runStage } from '../lib/runner.ts';
import type { RunContext, StageId, StageMeta, StageModule } from '../lib/runner.ts';
import { HOUSE_LDA_FORMAT, HOUSE_LDA_HOST } from '../sources/house-lda.ts';
import { captureLogger } from '../testing/capture-log.ts';
import {
  BUILD_RUN_REPORT,
  BuildRunReportSchema,
  moneyBuildExitCode,
  runMoneyBuild,
} from './build.ts';
import type { BuildDeps } from './build.ts';
import { BUILD_ENV, BUILD_NOW, readFundingOutput, rowsOf } from './build-testing.ts';
import { moneyBundleExitCode, runMoneyBundle } from './bundle.ts';
import { ConduitsStateSchema } from './conduits.ts';
import { Form3lCacheLineSchema } from './form3l.ts';
import { PrivateTxnLineSchema } from './platforms.ts';
import { reportFileName } from './reports.ts';
import type { TopicStepInput } from './topics-run.ts';
import { FilingHeaderEntrySchema } from './types.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__', 'm16-federal');
const HOUSE_LDA_FIXTURES = join(import.meta.dirname, '..', 'sources', '__fixtures__', 'house-lda');
const CASE_TIMEOUT_MS = 120_000;
const LDA_STATEMENT =
  'Senate Office of Public Records cannot vouch for the data or analyses derived from these data after the data have been retrieved from LDA.gov';

type Rows = Record<string, Record<string, unknown>[]>;
type JsonFiles = Record<string, unknown>;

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

type BulkFixture = { files: Rows; datasets: StageMeta['datasets'] };
type LinksFixture = { files: Rows };
type ConduitsFixture = { files: Rows; jsonFiles: JsonFiles; state: unknown };
type RawFixture = {
  files: Rows;
  headers: unknown[];
  filingsLog: Record<string, unknown>[];
  form3lCache: Record<string, unknown[]>;
  privateTxn: { recipient: string; committee: string; lines: unknown[] }[];
};
type FundingFixture = {
  scopes: unknown;
  form3lThresholds: unknown;
  ldaRegistrants: unknown;
  links: unknown;
  platforms: unknown;
};

function loadJson(name: string): unknown {
  return JSON.parse(readFileSync(join(FIXTURES, name), 'utf8')) as unknown;
}

/** A deflated zip built in memory for the House Clerk fixtures. */
function zipOf(entries: Readonly<Record<string, string>>): Uint8Array {
  const parts: Buffer[] = [];
  const u16 = (n: number) => {
    const b = Buffer.alloc(2);
    b.writeUInt16LE(n);
    return b;
  };
  const u32 = (n: number) => {
    const b = Buffer.alloc(4);
    b.writeUInt32LE(n >>> 0);
    return b;
  };
  for (const [name, text] of Object.entries(entries)) {
    const data = Buffer.from(text, 'utf8');
    const body = deflateRawSync(data);
    const nameBytes = Buffer.from(name, 'utf8');
    parts.push(
      u32(0x04034b50),
      u16(20),
      u16(0x0008),
      u16(8),
      u16(0),
      u16(0),
      u32(0),
      u32(0),
      u32(0),
      u16(nameBytes.length),
      u16(0),
      nameBytes,
      body,
      u32(0x08074b50),
      u32(crc32(data)),
      u32(body.length),
      u32(data.length),
    );
  }
  parts.push(u32(0x02014b50), Buffer.alloc(42));
  return new Uint8Array(Buffer.concat(parts));
}

function houseLdaXml(name: string): string {
  return readFileSync(join(HOUSE_LDA_FIXTURES, name), 'utf8');
}

const LC_ZIP = zipOf({
  '701291235.xml': houseLdaXml('ld203-org-701291235.xml'),
  '701302124.xml': houseLdaXml('ld203-org-701302124.xml'),
  'zz-lobbyist.xml': houseLdaXml('zz-ld203-lobbyist.xml'),
});
const LD_ZIP = zipOf({
  '301890185.xml': houseLdaXml('ld2-301890185.xml'),
  '301917261.xml': houseLdaXml('ld2-301917261.xml'),
});
const LC_LIST = JSON.stringify([{ name: '2026 MidYear XML', file: '2026_MidYear_XML.zip' }]);
const LD_LIST = JSON.stringify([{ name: '2026 4th Quarter XML', file: '2026_4thQuarter_XML.zip' }]);
const LAST_MODIFIED = 'Tue, 01 Dec 2026 06:00:00 GMT';

function houseLdaAnswer(url: URL, failHouseLda: boolean): Scripted {
  if (url.hostname !== HOUSE_LDA_HOST) {
    return { status: 404, headers: { 'content-type': 'text/plain' }, body: 'not found' };
  }
  if (url.pathname === '/robots.txt') {
    return robotsAnswer(url);
  }
  if (failHouseLda) {
    return { status: 503, headers: { 'content-type': 'text/plain' }, body: 'unavailable' };
  }
  if (url.pathname === '/data/LC/LcSearchPastFilings.json') {
    return {
      status: 200,
      headers: { 'content-type': 'application/json', 'last-modified': LAST_MODIFIED },
      body: LC_LIST,
    };
  }
  if (url.pathname === '/data/LD/LdSearchPastFilings.json') {
    return {
      status: 200,
      headers: { 'content-type': 'application/json', 'last-modified': LAST_MODIFIED },
      body: LD_LIST,
    };
  }
  if (url.pathname === '/data/LC/2026_MidYear_XML.zip') {
    return {
      status: 200,
      headers: { 'content-type': 'application/zip', 'last-modified': LAST_MODIFIED },
      body: LC_ZIP,
    };
  }
  if (url.pathname === '/data/LD/2026_4thQuarter_XML.zip') {
    return {
      status: 200,
      headers: { 'content-type': 'application/zip', 'last-modified': LAST_MODIFIED },
      body: LD_ZIP,
    };
  }
  return { status: 404, headers: { 'content-type': 'text/plain' }, body: 'not found' };
}

const EMPTY_TOPICS: TopicStepInput['files'] = {
  blocks: [],
  identityTerms: ['JEWISH'],
  decisions: new Map(),
  issueIds: [...ISSUE_IDS],
};

function fixtureFundingFiles(overrides: Partial<FundingFiles> = {}): FundingFiles {
  const raw = loadJson('zz-funding-files.json') as FundingFixture;
  return {
    ...loadFundingFiles(repoRoot()),
    scopes: FundingScopesFileSchema.parse(raw.scopes),
    form3lThresholds: Form3lThresholdsFileSchema.parse(raw.form3lThresholds),
    ldaRegistrants: LdaRegistrantsFileSchema.parse(raw.ldaRegistrants),
    links: LinksFileSchema.parse(raw.links),
    platforms: PlatformsFileSchema.parse(raw.platforms),
    ...overrides,
  };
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

async function writeStage(
  ctx: RunContext,
  id: StageId,
  scope: string,
  files: Rows,
  opts: { datasets?: StageMeta['datasets']; jsonFiles?: JsonFiles } = {},
): Promise<void> {
  const module: StageModule = {
    id,
    milestone: 14,
    blockingChecks: [],
    states: () => Promise.resolve([scope]),
    async run(_ctx, _state, stageOpts) {
      const written = [];
      for (const [name, rows] of Object.entries(files)) {
        written.push(await stageOpts.out.writeRows(name, rows));
      }
      for (const [name, value] of Object.entries(opts.jsonFiles ?? {})) {
        if (stageOpts.out.writeJson === undefined) {
          throw new Error('stage writer lacks writeJson');
        }
        written.push(await stageOpts.out.writeJson(name, value, z.unknown()));
      }
      return { files: written, checks: [], datasets: opts.datasets ?? {} };
    },
  };
  const result = await runStage(module, ctx, [scope], { dryRun: false });
  if (result.exitCode !== 0) {
    throw new Error(`fixture stage ${id} failed`);
  }
}

async function writeM16Inputs(ctx: RunContext): Promise<void> {
  const base = loadJson('zz-base.json') as BaseFixture;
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

  const bulk = loadJson('zz-bulk.json') as BulkFixture;
  await writeStage(ctx, 's07-money-bulk', 'US', bulk.files, { datasets: bulk.datasets });
  const links = loadJson('zz-links.json') as LinksFixture;
  await writeStage(ctx, 's07-money-links', 'US', links.files);
  const conduits = loadJson('zz-conduits.json') as ConduitsFixture;
  await writeStage(ctx, 's07-money-conduits', 'US', conduits.files, {
    jsonFiles: conduits.jsonFiles,
  });
  await ctx.bucket.putJson(
    bucketKeys.fundingStateKey('conduits.json'),
    ConduitsStateSchema.parse(conduits.state),
    ConduitsStateSchema,
  );

  const raw = loadJson('zz-raw.json') as RawFixture;
  await writeStage(ctx, 's07-money-raw', 'US', raw.files);
  for (const header of raw.headers) {
    const value = FilingHeaderEntrySchema.parse(header);
    await ctx.bucket.putJson(
      bucketKeys.filingHeaderKey(value.fileNumber),
      value,
      FilingHeaderEntrySchema,
    );
  }
  await ctx.bucket.putBytes(
    bucketKeys.fundingStateKey('filings.ndjson.gz'),
    encodeNdjsonGz(raw.filingsLog),
    'application/gzip',
  );
  for (const [recipient, lines] of Object.entries(raw.form3lCache)) {
    const parsed = lines.map((line) => Form3lCacheLineSchema.parse(line));
    await ctx.bucket.putBytes(
      form3lCacheKey(2026, recipient),
      encodeNdjsonGz(parsed),
      'application/gzip',
    );
  }
  for (const txn of raw.privateTxn) {
    const parsed = txn.lines.map((line) => PrivateTxnLineSchema.parse(line));
    await ctx.bucket.putBytes(
      bucketKeys.txnKey(2026, txn.recipient, txn.committee),
      encodeNdjsonGz(parsed),
      'application/gzip',
    );
  }
  await ctx.bucket.putBytes(
    bucketKeys.loaderInfo(),
    Buffer.from(
      JSON.stringify({
        schema_version: BUNDLE_SCHEMA_VERSION,
        schema_revision: BUNDLE_SCHEMA_REVISION,
        updated_at: '2026-12-04T09:00:00.000Z',
      }),
    ),
    'application/json',
  );
}

async function keysOf(bucket: DataBucket, prefix = ''): Promise<string[]> {
  const keys: string[] = [];
  for await (const info of bucket.list(prefix)) {
    keys.push(info.key);
  }
  return keys.sort();
}

export type BuildM16Harness = {
  readonly getBucket: (name: 'data' | 'target') => Promise<DataBucket>;
  readonly reset: () => Promise<void>;
  readonly runId: () => string;
};

export function defineBuildM16Suite(name: string, harness: BuildM16Harness): void {
  async function context(
    bucket: DataBucket,
    opts: { now?: string; failHouseLda?: boolean } = {},
  ): Promise<RunContext> {
    const now = opts.now ?? BUILD_NOW;
    const { log } = captureLogger();
    const { fetcher } = await makeFetcher({
      bucket,
      log,
      clock: new TestClock(now),
      handler: (_req, url) => houseLdaAnswer(url, opts.failHouseLda === true),
    });
    return createRunContext({
      env: { ...BUILD_ENV, PIPELINE_RUN_ID: harness.runId() },
      now: new Date(now),
      bucket,
      fetcher,
      log,
    });
  }

  function deps(overrides: Partial<FundingFiles> = {}): BuildDeps {
    return { fundingFiles: fixtureFundingFiles(overrides), topicFiles: EMPTY_TOPICS };
  }

  beforeEach(async () => {
    await harness.reset();
  });

  afterEach(async () => {
    await removeStateDirs();
  });

  describe(name, { timeout: CASE_TIMEOUT_MS }, () => {
    it("the build carries one bundled_3l row for C99999902 and none for C99999901, whose earmarks went to the person's other committee", async () => {
      const bucket = await harness.getBucket('data');
      const ctx = await context(bucket);
      await writeM16Inputs(ctx);
      const result = await runMoneyBuild(
        ctx,
        { spendingOnly: false, houseLdaFormat: HOUSE_LDA_FORMAT },
        deps(),
      );
      expect(moneyBuildExitCode(result), JSON.stringify(result.checks)).toBe(0);
      const out = await readFundingOutput(bucket);
      const bundled = rowsOf(out.text, 'money_receipts').filter(
        (row) => row['channel'] === 'bundled_3l',
      );
      expect(bundled).toEqual([
        expect.objectContaining({
          recipient_committee_id: 'C99999101',
          committee_id: 'C99999902',
          entity_key: 'fec:C99999902',
          channel: 'bundled_3l',
          built_from: 'raw_form3l',
          amount_net_cents: 500_000,
          gross_cents: 500_000,
          voids_cents: 0,
          refunds_cents: 0,
          source_files: [9100001, 9100002],
          filer_status: 'complete',
        }),
      ]);
      // C99999901's earmarked row to Z000001's second committee C99999102 suppressed its Form 3L row.
      expect(
        rowsOf(out.text, 'money_receipts').filter(
          (row) => row['committee_id'] === 'C99999901' && row['channel'] === 'bundled_3l',
        ),
      ).toEqual([]);
      expect(
        rowsOf(out.text, 'money_filers').some((f) => f['source_key'] === 'fec:C99999902|2026'),
      ).toBe(true);
    });

    it("the lobbyist columns hold the largest one report's count and the cents of every kept report", async () => {
      const bucket = await harness.getBucket('data');
      const ctx = await context(bucket);
      await writeM16Inputs(ctx);
      await runMoneyBuild(ctx, { spendingOnly: false, houseLdaFormat: HOUSE_LDA_FORMAT }, deps());
      const out = await readFundingOutput(bucket);
      const cycles = new Map(
        rowsOf(out.text, 'money_person_cycles').map((row) => [String(row['source_key']), row]),
      );
      // First kept report has 6 lobbyists (1,200,000 cents), second has 2 (400,000 cents): max is 6, sum is 1,600,000.
      expect(cycles.get('bioguide:Z000001|federal|2026')).toMatchObject({
        form3l_lobbyist_count: 6,
        form3l_lobbyist_cents: 1_600_000,
      });
      // Z000002's two campaigns list 3 lobbyists each: largest in any one kept report is 3 (< 5) -> both null.
      expect(cycles.get('bioguide:Z000002|federal|2026')).toMatchObject({
        form3l_lobbyist_count: null,
        form3l_lobbyist_cents: null,
      });
    });

    it('the reviewed registrant PAC carries lda_registrant_ids, lda_registrant_name and lda_issue_codes, and an unreviewed match is only in queue-lda-registrants.json', async () => {
      const bucket = await harness.getBucket('data');
      const ctx = await context(bucket);
      await writeM16Inputs(ctx);
      await runMoneyBuild(ctx, { spendingOnly: false, houseLdaFormat: HOUSE_LDA_FORMAT }, deps());
      const out = await readFundingOutput(bucket);
      const entities = new Map(
        rowsOf(out.text, 'donor_entities').map((row) => [String(row['source_key']), row]),
      );
      expect(entities.get('fec:C99999701')).toMatchObject({
        lda_registrant_ids: ['31866'],
        lda_registrant_name: 'Distilled Spirits Council of the U.S., Inc.',
        lda_issue_codes: ['ADV', 'ALC', 'BUD', 'CSP', 'GOV', 'TAX', 'TRD'],
      });
      expect(entities.get('fec:C99999702')).toMatchObject({
        lda_registrant_ids: null,
        lda_registrant_name: null,
        lda_issue_codes: null,
      });
      const queue = rowsOf(out.text, reportFileName('queue-lda-registrants'))[0] as {
        items: { committeeId: string; registrant: { houseRegId: string | null } }[];
      };
      expect(queue.items).toHaveLength(1);
      expect(queue.items[0]).toMatchObject({
        committeeId: 'C99999702',
        designation: 'B',
        registrant: { houseRegId: '31098' },
      });
    });

    it('queue-links.json holds the leadership_sponsor item; the reviewed sponsor is a D link with method admin', async () => {
      const bucket = await harness.getBucket('data');
      const ctx = await context(bucket);
      await writeM16Inputs(ctx);
      await runMoneyBuild(ctx, { spendingOnly: false, houseLdaFormat: HOUSE_LDA_FORMAT }, deps());
      const out = await readFundingOutput(bucket);
      const queue = rowsOf(out.text, reportFileName('queue-links'))[0] as {
        items: { kind: string; committeeId: string | null; personKey: string | null }[];
      };
      expect(queue.items).toEqual([
        expect.objectContaining({
          kind: 'leadership_sponsor',
          personKey: 'bioguide:Z000003',
          committeeId: 'C99999602',
        }),
      ]);
      const links = rowsOf(out.text, 'finance_filer_links');
      expect(links).toContainEqual(
        expect.objectContaining({
          person_key: 'bioguide:Z000001',
          fec_committee_id: 'C99999601',
          fec_designation: 'D',
          link_kind: 'leadership_pac',
          method: 'admin',
          reviewed_on: '2026-11-20',
        }),
      );
    });

    it('platform_totals carry the summed remainder totals of five or more, and no row, channel or line carries them', async () => {
      const bucket = await harness.getBucket('data');
      const ctx = await context(bucket);
      await writeM16Inputs(ctx);
      await runMoneyBuild(ctx, { spendingOnly: false, houseLdaFormat: HOUSE_LDA_FORMAT }, deps());
      const out = await readFundingOutput(bucket);
      const cycles = new Map(
        rowsOf(out.text, 'money_person_cycles').map((row) => [String(row['source_key']), row]),
      );
      expect(cycles.get('bioguide:Z000001|federal|2026')?.['platform_totals']).toEqual([
        { entity_key: 'fec:C99999801', amount_cents: 300_000, contribution_count: 6 },
      ]);
      // Z000002's P (5 rows, 250,000) and A (7 rows, 350,000) sum into one entry (12 rows, 600,000).
      expect(cycles.get('bioguide:Z000002|federal|2026')?.['platform_totals']).toEqual([
        { entity_key: 'fec:C99999801', amount_cents: 600_000, contribution_count: 12 },
      ]);
      // Z000003 (small), Z000004 (A campaign C99999108 unread), Z000005 (pending_conduit_rows): [].
      expect(cycles.get('bioguide:Z000003|federal|2026')?.['platform_totals']).toEqual([]);
      expect(cycles.get('bioguide:Z000004|federal|2026')?.['platform_totals']).toEqual([]);
      expect(cycles.get('bioguide:Z000005|federal|2026')?.['platform_totals']).toEqual([]);
      // Every 2024 and 2022 person cycle has [].
      for (const row of rowsOf(out.text, 'money_person_cycles')) {
        if (row['cycle'] === 2024 || row['cycle'] === 2022) {
          expect(row['platform_totals'], String(row['source_key'])).toEqual([]);
        }
      }
      // Run report counts C99999802 as not_platform_entity and every left-out reason.
      const report = BuildRunReportSchema.parse(rowsOf(out.text, BUILD_RUN_REPORT)[0]);
      expect(report.platform_totals).toEqual({
        entries: 2,
        persons: 2,
        left_out: {
          campaign_unread: 1,
          small: 1,
          pending: 1,
          not_positive: 0,
          not_platform_entity: 1,
        },
        periods_without_conduits_output: 1,
      });
      // No money_receipts row or group carries a platform total.
      expect(
        rowsOf(out.text, 'money_receipts').filter(
          (row) => row['entity_key'] === 'fec:C99999801' || row['entity_key'] === 'fec:C99999802',
        ),
      ).toEqual([]);
      // report-platform-totals.json lists all seven lines, small and pending with no number.
      const totalsReport = rowsOf(out.text, reportFileName('report-platform-totals'))[0] as {
        totals: {
          campaign_committee_id: string;
          status: string;
          cents: number | null;
          rows: number | null;
        }[];
      };
      expect(totalsReport.totals).toHaveLength(7);
      const smallLine = totalsReport.totals.find((t) => t.status === 'small');
      const pendingLine = totalsReport.totals.find((t) => t.status === 'pending_conduit_rows');
      expect(smallLine).toMatchObject({ cents: null, rows: null });
      expect(pendingLine).toMatchObject({ cents: null, rows: null });
    });

    it('a platforms.yaml committee with no row is an entity flagged is_platform and has no money_receipts row', async () => {
      const bucket = await harness.getBucket('data');
      const ctx = await context(bucket);
      await writeM16Inputs(ctx);
      await runMoneyBuild(ctx, { spendingOnly: false, houseLdaFormat: HOUSE_LDA_FORMAT }, deps());
      const out = await readFundingOutput(bucket);
      const platform = rowsOf(out.text, 'donor_entities').find(
        (row) => row['source_key'] === 'fec:C99999801',
      );
      expect(platform).toMatchObject({
        source_key: 'fec:C99999801',
        fec_committee_id: 'C99999801',
        is_platform: true,
        platform_basis: 'recipient_count',
        is_conduit: false,
        is_major: false,
      });
      expect(
        rowsOf(out.text, 'money_receipts').some(
          (row) => row['entity_key'] === 'fec:C99999801' || row['committee_id'] === 'C99999801',
        ),
      ).toBe(false);
    });

    it("a missing 2026 threshold fails the form3l check and copies the previous build's bundled_3l rows and lobbyist columns forward", async () => {
      const bucket = await harness.getBucket('data');
      const firstCtx = await context(bucket);
      await writeM16Inputs(firstCtx);
      const first = await runMoneyBuild(
        firstCtx,
        { spendingOnly: false, houseLdaFormat: HOUSE_LDA_FORMAT },
        deps(),
      );
      expect(moneyBuildExitCode(first)).toBe(0);
      const before = await readFundingOutput(bucket);
      const beforeBundled = rowsOf(before.text, 'money_receipts').filter(
        (row) => row['channel'] === 'bundled_3l',
      );
      expect(beforeBundled).toHaveLength(1);

      const secondCtx = await context(bucket);
      const second = await runMoneyBuild(
        secondCtx,
        { spendingOnly: false, houseLdaFormat: HOUSE_LDA_FORMAT },
        deps({ form3lThresholds: [{ year: 2025, threshold_cents: 2_330_000 }] }),
      );
      // Non-blocking: exit code stays 0, check form3l fails naming 2026.
      expect(moneyBuildExitCode(second)).toBe(0);
      const form3lCheck = second.checks.find((c) => c.name === 'form3l');
      expect(form3lCheck?.passed).toBe(false);
      expect(form3lCheck?.detail).toContain('2026');

      const after = await readFundingOutput(bucket);
      expect(
        rowsOf(after.text, 'money_receipts').filter((row) => row['channel'] === 'bundled_3l'),
      ).toEqual(beforeBundled);
      const z1 = rowsOf(after.text, 'money_person_cycles').find(
        (row) => row['source_key'] === 'bioguide:Z000001|federal|2026',
      );
      expect(z1).toMatchObject({ form3l_lobbyist_count: 6, form3l_lobbyist_cents: 1_600_000 });
      const report = BuildRunReportSchema.parse(rowsOf(after.text, BUILD_RUN_REPORT)[0]);
      expect(report.form3l).toMatchObject({
        ok: false,
        copied_forward: true,
        thresholds_missing: [2026],
      });
    });

    it('a 2022 set missing fec-ccl leaves 2022 out of the build with cycle_inputs:2022 failed and class 3 persons at window_gap', async () => {
      const bucket = await harness.getBucket('data');
      const ctx = await context(bucket);
      await writeM16Inputs(ctx);
      const result = await runMoneyBuild(
        ctx,
        { spendingOnly: false, houseLdaFormat: HOUSE_LDA_FORMAT },
        deps(),
      );
      expect(moneyBuildExitCode(result), JSON.stringify(result.checks)).toBe(0);
      const check = result.checks.find((c) => c.name === 'cycle_inputs:2022');
      expect(check?.passed).toBe(false);
      expect(check?.detail).toContain('fec-ccl');
      const out = await readFundingOutput(bucket);
      const scope = rowsOf(out.text, 'money_scopes')[0];
      expect(scope?.['cycles']).toEqual([2024, 2026]);
      const z2 = rowsOf(out.text, 'money_person_cycles').find(
        (row) => row['source_key'] === 'bioguide:Z000002|federal|2022',
      );
      expect(z2?.['coverage']).toBe('window_gap');
    });

    it('a failed house-lda download keeps the previous registrant fields of reviewed entities', async () => {
      const bucket = await harness.getBucket('data');
      const firstCtx = await context(bucket);
      await writeM16Inputs(firstCtx);
      await runMoneyBuild(
        firstCtx,
        { spendingOnly: false, houseLdaFormat: HOUSE_LDA_FORMAT },
        deps(),
      );

      // Second run: delete cached house-lda dataset copies and fail the House Clerk host.
      const datasetKeys = await keysOf(bucket, 'datasets/house-lda/');
      if (datasetKeys.length > 0) {
        await bucket.delete(datasetKeys);
      }
      const secondCtx = await context(bucket, { failHouseLda: true });
      const second = await runMoneyBuild(
        secondCtx,
        { spendingOnly: false, houseLdaFormat: HOUSE_LDA_FORMAT },
        deps(),
      );
      expect(moneyBuildExitCode(second)).toBe(0);
      expect(second.checks.find((c) => c.name === 'house_lda')?.passed).toBe(false);
      const out = await readFundingOutput(bucket);
      const entity = rowsOf(out.text, 'donor_entities').find(
        (row) => row['source_key'] === 'fec:C99999701',
      );
      expect(entity).toMatchObject({
        lda_registrant_ids: ['31866'],
        lda_registrant_name: 'Distilled Spirits Council of the U.S., Inc.',
        lda_issue_codes: ['ADV', 'ALC', 'BUD', 'CSP', 'GOV', 'TAX', 'TRD'],
      });
      const report = BuildRunReportSchema.parse(rowsOf(out.text, BUILD_RUN_REPORT)[0]);
      expect(report.house_lda?.registrants_copied_forward).toBe(1);
    });

    it('money-bundle on this build passes money_gate_01 to money_gate_13, its manifest lists fec-lobbyist, fec-lobbyist-bundle and house-lda, and its ATTRIBUTION.md carries the LDA statement', async () => {
      const bucket = await harness.getBucket('data');
      const ctx = await context(bucket);
      await writeM16Inputs(ctx);
      await runMoneyBuild(ctx, { spendingOnly: false, houseLdaFormat: HOUSE_LDA_FORMAT }, deps());
      const outcome = await runMoneyBundle(ctx, {
        exportsDir: null,
        artifactDir: null,
        files: fixtureFundingFiles(),
        topicFiles: EMPTY_TOPICS,
      });
      expect(
        moneyBundleExitCode(outcome),
        JSON.stringify(outcome.result.checks.filter((c) => !c.passed)),
      ).toBe(0);
      expect(outcome.published).not.toBeNull();
      const version = outcome.published as string;
      for (let i = 1; i <= 13; i += 1) {
        const gateName = `money_gate_${String(i).padStart(2, '0')}`;
        expect(outcome.result.checks.find((c) => c.name === gateName)?.passed, gateName).toBe(true);
      }
      const manifest = await bucket.getJson(
        bucketKeys.bundleFile(version, 'manifest.json'),
        KindManifestSchema,
      );
      expect(manifest?.datasets['fec-lobbyist']).toBeDefined();
      expect(manifest?.datasets['fec-lobbyist-bundle']).toBeDefined();
      expect(manifest?.datasets['house-lda']).toBeDefined();
      // The unloaded 2022 cycle does not leak into the bundle manifest.
      expect(manifest?.datasets['fec-cm@2022']).toBeUndefined();
      const attribution = Buffer.from(
        (await bucket.getBytes(bucketKeys.bundleFile(version, 'ATTRIBUTION.md'))) ?? [],
      ).toString('utf8');
      expect(attribution).toContain(LDA_STATEMENT);
      expect(
        await bucket.getBytes(bucketKeys.fundingReportKey(version, 'platform-totals.json')),
      ).not.toBeNull();
      expect(
        await bucket.getBytes(bucketKeys.fundingReportKey(version, 'queues/lda-registrants.json')),
      ).not.toBeNull();
    });

    it('the same inputs twice give byte-identical build files and bundle files', async () => {
      const bucketA = await harness.getBucket('data');
      const bucketB = await harness.getBucket('target');
      const ctxA = await context(bucketA);
      await writeM16Inputs(ctxA);
      // Mirror every input key into bucketB so both runs read byte-identical inputs (including
      // stage _meta.json timestamps).
      for (const key of await keysOf(bucketA)) {
        const bytes = await bucketA.getBytes(key);
        if (bytes !== null) {
          const contentType = key.endsWith('.gz')
            ? 'application/gzip'
            : key.endsWith('.json')
              ? 'application/json'
              : 'application/octet-stream';
          await bucketB.putBytes(key, bytes, contentType);
        }
      }
      const ctxB = await context(bucketB);
      await runMoneyBuild(ctxA, { spendingOnly: false, houseLdaFormat: HOUSE_LDA_FORMAT }, deps());
      await runMoneyBuild(ctxB, { spendingOnly: false, houseLdaFormat: HOUSE_LDA_FORMAT }, deps());
      const buildA = await readFundingOutput(bucketA);
      const buildB = await readFundingOutput(bucketB);
      expect(buildA.sha.size).toBe(buildB.sha.size);
      for (const [file, sha] of buildA.sha) {
        if (file !== BUILD_RUN_REPORT) {
          expect(buildB.sha.get(file), file).toBe(sha);
        }
      }
      const bundleA = await runMoneyBundle(ctxA, {
        exportsDir: null,
        artifactDir: null,
        files: fixtureFundingFiles(),
        topicFiles: EMPTY_TOPICS,
      });
      const bundleB = await runMoneyBundle(ctxB, {
        exportsDir: null,
        artifactDir: null,
        files: fixtureFundingFiles(),
        topicFiles: EMPTY_TOPICS,
      });
      expect(bundleA.published).not.toBeNull();
      expect(bundleB.published).toBe(bundleA.published);
      const version = bundleA.published as string;
      const keysA = await keysOf(bucketA, `bundles/${version}/`);
      const keysB = await keysOf(bucketB, `bundles/${version}/`);
      expect(keysB).toEqual(keysA);
      for (const key of keysA) {
        expect(
          Buffer.from((await bucketA.getBytes(key)) ?? []).equals(
            Buffer.from((await bucketB.getBytes(key)) ?? []),
          ),
          key,
        ).toBe(true);
      }
    });

    it('--spending-only leaves the bundled_3l rows, the lobbyist columns, platform_totals and the registrant fields byte-identical', async () => {
      const bucket = await harness.getBucket('data');
      const ctx = await context(bucket);
      await writeM16Inputs(ctx);
      await runMoneyBuild(ctx, { spendingOnly: false, houseLdaFormat: HOUSE_LDA_FORMAT }, deps());
      const before = await readFundingOutput(bucket);
      const dailyCtx = await context(bucket, { now: '2026-12-05T06:00:00.000Z' });
      const result = await runMoneyBuild(dailyCtx, { spendingOnly: true }, deps());
      expect(moneyBuildExitCode(result), JSON.stringify(result.checks)).toBe(0);
      const after = await readFundingOutput(bucket);
      expect(after.text.get('donor_entities')).toBe(before.text.get('donor_entities'));
      expect(after.text.get('money_person_cycles')).toBe(before.text.get('money_person_cycles'));
      const bundledLines = (text: string | undefined) =>
        (text ?? '')
          .split('\n')
          .filter(
            (line) =>
              line !== '' &&
              (JSON.parse(line) as Record<string, unknown>)['channel'] === 'bundled_3l',
          );
      expect(bundledLines(after.text.get('money_receipts'))).toEqual(
        bundledLines(before.text.get('money_receipts')),
      );
      expect(after.text.get('datasets-build.json')).toBe(before.text.get('datasets-build.json'));
      const report = BuildRunReportSchema.parse(rowsOf(after.text, BUILD_RUN_REPORT)[0]);
      expect(report.mode).toBe('spending_only');
      expect(report.form3l).toBeNull();
      expect(report.house_lda).toBeNull();
      expect(report.platform_totals).toBeNull();
    });

    it("no file of the build, the reports or the bundle holds a lobbyist's fixture name, a transaction id or an earmark amount-and-date pair", async () => {
      const bucket = await harness.getBucket('data');
      const ctx = await context(bucket);
      await writeM16Inputs(ctx);
      await runMoneyBuild(ctx, { spendingOnly: false, houseLdaFormat: HOUSE_LDA_FORMAT }, deps());
      const bundle = await runMoneyBundle(ctx, {
        exportsDir: null,
        artifactDir: null,
        files: fixtureFundingFiles(),
        topicFiles: EMPTY_TOPICS,
      });
      expect(bundle.published).not.toBeNull();
      const version = bundle.published as string;
      const markers = ['Fixture Lobbyist', 'ZZM16TXN001', '123456', '2026-05-15'];
      const prefixes = [
        'stage-out/s07-funding/',
        `reports/funding/${version}/`,
        `bundles/${version}/`,
      ];
      let checked = 0;
      for (const prefix of prefixes) {
        for (const key of await keysOf(bucket, prefix)) {
          const bytes = await bucket.getBytes(key);
          if (bytes === null) continue;
          const text = key.endsWith('.gz')
            ? gunzipSync(bytes).toString('utf8')
            : Buffer.from(bytes).toString('utf8');
          checked += 1;
          for (const marker of markers) {
            expect(text.includes(marker), `${key} holds ${marker}`).toBe(false);
          }
        }
      }
      expect(checked).toBeGreaterThan(20);
    });
  });
}
