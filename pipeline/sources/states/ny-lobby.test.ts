import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadSources } from '../../lib/data-files.ts';
import type { SourceEntry } from '../../lib/data-files.ts';
import { writeStateEditions } from '../../money/lobbying-state/editions.ts';
import { buildStateLobbyingRows, lobbyingYears } from '../../money/lobbying-state/run.ts';
import { StateLobbyingRowSchema, personalFields } from '../../money/lobbying-state/rows.ts';
import {
  fixtureReview,
  streamFetcher,
  term,
  zzMetadata,
} from '../../money/lobbying-state/testing.ts';
import type { StreamAnswer } from '../../money/lobbying-state/testing.ts';
import { LobbyDatasetError } from '../../money/lobbying-state/types.ts';
import type { LobbyOfficialRecord } from '../../money/lobbying-state/types.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import {
  NY_LOBBY_BIMONTHLY,
  NY_LOBBY_BIMONTHLY_CHUNK,
  NY_LOBBY_CLIENT,
  NY_LOBBY_CURRENT_FIRST_YEAR,
  NY_LOBBY_FIELDS_CHANGED,
  NY_LOBBY_JCOPE_BIMONTHLY,
  NY_LOBBY_JCOPE_CLIENT,
  NY_LOBBY_JCOPE_UNREGISTERED,
  NY_LOBBY_TARGET_CHUNK,
  createNyLobbyAdapter,
  isNyLobbyStaffTarget,
  normalizeNyBillNumber,
  nyBenefitKind,
  nyClientReportUrl,
  nyEmployerId,
  nyJcopeClientUrl,
} from './ny-lobby.ts';

const DIR = join(import.meta.dirname, '__fixtures__', 'ny-lobby');
const NOW = new Date('2026-12-13T12:00:00.000Z');
const EDITION = 1792526303; // 2026-10-20T19:58:23.000Z
const SOCRATA: Readonly<Record<string, string>> = {
  [NY_LOBBY_CLIENT]: 'qym9-xzj6',
  [NY_LOBBY_BIMONTHLY]: 't9kf-dqbc',
};
const YEARS = [2024, 2025, 2026];

async function saved(name: string): Promise<unknown[]> {
  const sample = await readSavedSample(join(DIR, name));
  return JSON.parse(Buffer.from(sample.bytes).toString('utf8')) as unknown[];
}

async function madeUp(name: string): Promise<unknown[]> {
  return JSON.parse(await readFile(join(DIR, name), 'utf8')) as unknown[];
}

let sourcesCache: Promise<readonly SourceEntry[]> | null = null;
function sources(): Promise<readonly SourceEntry[]> {
  sourcesCache ??= loadSources();
  return sourcesCache;
}

/** data/sources.yaml without the former commission's sets, as it was before they were registered. */
async function withoutFormerSets(): Promise<readonly SourceEntry[]> {
  const former: readonly string[] = [NY_LOBBY_JCOPE_CLIENT, NY_LOBBY_JCOPE_BIMONTHLY];
  return (await sources()).filter((source) => !former.includes(source.id));
}

async function fieldsOf(dataset: string): Promise<readonly string[]> {
  const entry = (await sources()).find((source) => source.id === dataset);
  if (entry?.fields === undefined) throw new Error(`${dataset} is not registered with fields`);
  return entry.fields;
}

type Row = { readonly form_submission_id?: string; readonly reporting_year?: string };

type Spec = {
  /** The grouped rows each set answers, filtered by the queried range of report ids. */
  readonly rows: Readonly<Record<string, readonly unknown[]>>;
  /** The itemized-expense rows, filtered by the queried year. */
  readonly details?: readonly unknown[];
  readonly bounds?: Readonly<Record<string, { lo: number; hi: number }>>;
  /** A range of report ids wider than this does not answer in time. */
  readonly timeoutAbove?: number;
  readonly fields?: Readonly<Record<string, readonly string[]>>;
  readonly editions?: Readonly<Record<string, number>>;
  readonly refuse?: string;
  /** The rows each former set answers, by Socrata id, filtered by the queried years. */
  readonly jcope?: Readonly<Record<string, readonly unknown[]>>;
};

/** The former commission's sets' column lists, as their metadata on the portal gives them. */
const JCOPE_FIELDS: Readonly<Record<string, readonly string[]>> = {
  '8bmh-tuz3': [
    'reporting_year',
    'reporting_period',
    'client_name',
    'csr_third_party_name',
    'client_address_1',
    'client_address_2',
    'client_city',
    'client_state',
    'client_zip',
    'client_phone',
    'csr_responsible_person_first_name',
    'csr_responsible_person_last_name',
    'total_compensation',
    'total_expenses',
    'bill_details_1',
    'bill_details_2',
    'title_details_1',
    'title_details_2',
    'lobbyist_subjects_1',
    'lobbyist_subjects_2',
    'person_1',
    'person_2',
    'procurement_number_1',
    'procurement_number_2',
    'procurement_subjects_1',
    'procurement_subjects_2',
  ],
  'djsm-9cw7': [
    'reporting_year',
    'reporting_period',
    'lobbyist_name',
    'lobbyist_address_1',
    'lobbyist_address_2',
    'lobbyist_city',
    'lobbyist_state',
    'lobbyist_zip',
    'lobbyist_phone',
    'lobbying_type',
    'government_level',
    'lobbyist_type',
    'additional_lobbyists_lr',
    'additional_lobbyists_lbr',
    'client_name',
    'client_address_1',
    'client_address_2',
    'client_city',
    'client_state',
    'client_zip',
    'client_phone',
    'client_business_nature',
    'lr_responsible_party_first_name',
    'lr_responsible_party_last_name',
    'total_expenses',
    'total_compensation',
    'total_reimbursed',
    'bill_details_1',
    'bill_details_2',
    'procurement_details_1',
    'procurement_details_2',
    'lobbyist_subjects_1',
    'lobbyist_subjects_2',
    'person_1',
    'person_2',
    'procurement_number_1',
    'procurement_number_2',
    'procurement_subjects_1',
    'procurement_subjects_2',
  ],
};
const JCOPE_EDITION = 1559747431; // 2019-06-05T15:10:31.000Z

function idsOf(rows: readonly unknown[]): number[] {
  return rows.map((row) => Number((row as Row).form_submission_id));
}

async function harness(spec: Spec) {
  const metadata: Record<string, string> = {};
  for (const [dataset, id] of Object.entries(SOCRATA)) {
    metadata[id] = zzMetadata(
      spec.fields?.[id] ?? (await fieldsOf(dataset)),
      spec.editions?.[id] ?? EDITION,
    );
  }
  for (const [id, fields] of Object.entries(JCOPE_FIELDS)) {
    metadata[id] = zzMetadata(fields, JCOPE_EDITION);
  }
  const ranges: string[] = [];
  const fetcher = streamFetcher((raw): StreamAnswer | undefined => {
    const url = new URL(raw);
    const view = /^\/api\/views\/([a-z0-9-]+)\.json$/.exec(url.pathname)?.[1];
    if (view !== undefined) return { body: metadata[view] ?? '{}' };
    const id = /^\/resource\/([a-z0-9-]+)\.json$/.exec(url.pathname)?.[1] ?? '';
    if (id === spec.refuse) return { kind: 'disallowed', reason: 'blocked_host' };
    const select = url.searchParams.get('$select') ?? '';
    const where = url.searchParams.get('$where') ?? '';
    const former = spec.jcope?.[id];
    if (former !== undefined) {
      // The former sets are read by year, a page at a time.
      const years = [...where.matchAll(/(\d{4})/g)].map((match) => match[1]);
      const offset = Number(url.searchParams.get('$offset') ?? '0');
      const limit = Number(url.searchParams.get('$limit') ?? '1000');
      const rows = former.filter((row) => years.includes((row as Row).reporting_year));
      return { body: JSON.stringify(rows.slice(offset, offset + limit)) };
    }
    const pool = spec.rows[id] ?? [];
    if (select.startsWith('min(form_submission_id)')) {
      const ids = idsOf(pool);
      const found = spec.bounds?.[id] ?? { lo: Math.min(...ids), hi: Math.max(...ids) };
      return { body: JSON.stringify(ids.length === 0 ? [{}] : [found]) };
    }
    if (select.includes('record_id')) {
      const year = /^reporting_year = (\d{4}) /.exec(where)?.[1];
      const offset = Number(url.searchParams.get('$offset') ?? '0');
      const limit = Number(url.searchParams.get('$limit') ?? '1000');
      const rows = (spec.details ?? []).filter((row) => (row as Row).reporting_year === year);
      return { body: JSON.stringify(rows.slice(offset, offset + limit)) };
    }
    const range = /^form_submission_id between (\d+) and (\d+)$/.exec(where);
    if (range === null) return { body: '[]' };
    const from = Number(range[1]);
    const to = Number(range[2]);
    ranges.push(`${id}:${String(from)}-${String(to)}`);
    if (spec.timeoutAbove !== undefined && to - from + 1 > spec.timeoutAbove) {
      return { kind: 'error', status: null, reason: 'timeout' };
    }
    const rows = pool.filter((row) => {
      const formId = Number((row as Row).form_submission_id);
      return formId >= from && formId <= to;
    });
    return { body: JSON.stringify(rows) };
  });
  const bucket = createMemoryBucket();
  const ctx = fixtureContext({ bucket, fetcher, now: NOW });
  return { ctx, fetcher, ranges };
}

async function all<T>(items: AsyncIterable<T> | Iterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of items) out.push(item);
  return out;
}

describe('New York lobbying reader', () => {
  it('employer years parse', async () => {
    const { ctx, fetcher } = await harness({
      rows: { 'qym9-xzj6': await saved('forms-770200.json') },
    });
    const adapter = createNyLobbyAdapter({ sources });
    const rows = await all(adapter.employerYears(ctx, YEARS));
    expect(
      rows.map((r) => [r.employerNameAsFiled, r.year, r.compensationCents, r.expensesCents]),
    ).toEqual(
      expect.arrayContaining([
        ['PACIFIC PARK DEVELOPMENT, LLC', 2025, 4_000_000, 0],
        // Two lobbyist relationships of one report, each its own figure.
        ['TAKEDA PHARMACEUTICALS AMERICA, INC.', 2025, 3_600_000, 0],
        ['COMMON JUSTICE, INC.', 2025, 11_239_200, 0],
      ]),
    );
    // A relationship that lobbied municipal bodies only is not state lobbying.
    expect(rows).toHaveLength(3);
    expect(rows.some((r) => r.employerNameAsFiled.startsWith('GIGAMON'))).toBe(false);
    const takeda = rows.find((r) => r.employerNameAsFiled.startsWith('TAKEDA'));
    // The id is the normalised name's, so another spelling of the same name has the same id.
    expect(takeda?.employerId).toBe(nyEmployerId('Takeda Pharmaceuticals America, Inc.'));
    expect(takeda?.sourceUrl).toBe(nyClientReportUrl(770231));
    expect(adapter.report().rowsDropped).toEqual([{ reason: 'municipal_only', count: 1 }]);
    expect(adapter.report().datasets[NY_LOBBY_CLIENT]).toEqual({
      edition: '2026-10-20T19:58:23.000Z',
      downloaded_on: '2026-12-13',
      source_url: 'https://data.ny.gov/resource/qym9-xzj6.json',
    });
    expect(fetcher.requests.every((req) => req.class === 'api')).toBe(true);
    const group = new URL(fetcher.requests[2]?.url ?? '');
    // The relationship is grouped on, never read.
    expect(group.searchParams.get('$select')?.split(',')).not.toContain('principal_lobbyist');
    expect(group.searchParams.get('$group')?.split(',')).toContain('principal_lobbyist');
  });

  it('an amended report replaces its original and two periods sum into one year', async () => {
    const { ctx } = await harness({ rows: { 'qym9-xzj6': await madeUp('zz-forms-1.json') } });
    const adapter = createNyLobbyAdapter({ sources });
    const rows = await all(adapter.employerYears(ctx, YEARS));
    expect(
      rows.map((r) => [r.employerNameAsFiled, r.year, r.compensationCents, r.expensesCents]),
    ).toEqual([
      // 900200 replaces 900100; 900300 is the second half of the year.
      ['Fixture Employer 11 Inc', 2025, 350_000, 550],
      ['Fixture Employer 12', 2026, 30_000, 0],
    ]);
    expect(rows[0]?.sourceUrl).toBe(nyClientReportUrl(900300));
    expect(adapter.report().rowsDropped).toEqual([
      { reason: 'municipal_only', count: 1 },
      { reason: 'superseded', count: 1 },
    ]);
  });

  it('the report ranges walk down from the newest, split when slow, and stop below the window', async () => {
    const row = (id: number, year: number) => ({
      form_submission_id: String(id),
      reporting_year: String(year),
      reporting_period: 'Jan/June',
      filing_type: 'Original',
      contractual_client_name: `Fixture Employer ${String(id)}`,
      level_of_government: 'State',
      current_period_compensation: '100',
      current_period_reimbursement: '0',
    });
    const { ctx, ranges } = await harness({
      rows: {
        'qym9-xzj6': [
          row(100_000, 2022),
          row(105_000, 2023),
          row(110_000, 2024),
          row(115_000, 2025),
        ],
      },
      bounds: { 'qym9-xzj6': { lo: 90_000, hi: 116_000 } },
      timeoutAbove: 2000,
    });
    const adapter = createNyLobbyAdapter({ sources, clientChunk: 4000 });
    const rows = await all(adapter.employerYears(ctx, YEARS));
    expect(rows.map((r) => r.year)).toEqual([2024, 2025]);
    expect(ranges).toEqual([
      'qym9-xzj6:112001-116000',
      'qym9-xzj6:114001-116000',
      'qym9-xzj6:112001-114000',
      'qym9-xzj6:108001-112000',
      'qym9-xzj6:110001-112000',
      'qym9-xzj6:108001-110000',
      'qym9-xzj6:104001-108000',
      'qym9-xzj6:106001-108000',
      'qym9-xzj6:104001-106000',
    ]);
  });

  it('a range that stays slow at the smallest width fails the dataset', async () => {
    const { ctx } = await harness({
      rows: { 'qym9-xzj6': await madeUp('zz-forms-1.json') },
      timeoutAbove: 0,
    });
    const adapter = createNyLobbyAdapter({ sources, minChunk: 200 });
    const failure = await all(adapter.employerYears(ctx, YEARS)).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(LobbyDatasetError);
    expect((failure as LobbyDatasetError).reason).toBe('failed');
  });

  it('official records parse from the newest reports only', async () => {
    const { ctx, fetcher } = await harness({
      rows: { 'qym9-xzj6': await madeUp('zz-forms-1.json') },
      details: await madeUp('zz-details-1.json'),
    });
    const adapter = createNyLobbyAdapter({ sources, pageRows: 2 });
    const records = await all(adapter.officialRecords(ctx, YEARS));
    expect(records.map((r) => r.recordId)).toEqual([
      '900200-1-0-0-0-1-1-0',
      '900300-1-0-0-0-1-2-0',
      '900300-1-0-0-0-1-3-0',
    ]);
    expect(records[0]).toEqual<LobbyOfficialRecord>({
      recordId: '900200-1-0-0-0-1-1-0',
      kind: 'official_benefit',
      employerId: nyEmployerId('Fixture Employer 11 Inc'),
      employerNameAsFiled: 'Fixture Employer 11 Inc',
      officialNameAsFiled: 'Fixture Member 1',
      roleText: 'State Senator',
      year: 2025,
      amountText: '$120',
      benefitKind: 'entertainment',
      sourceUrl: nyClientReportUrl(900200),
    });
    // The expense's own date gives the year when it falls in the window.
    expect(records[1]).toMatchObject({
      year: 2024,
      amountText: 'Paid for lodging',
      benefitKind: 'travel',
    });
    expect(records[2]?.benefitKind).toBe('other');
    expect(adapter.report().rowsDropped).toEqual([
      { reason: 'form_unknown', count: 1 },
      { reason: 'superseded', count: 1 },
    ]);
    const detail = fetcher.requests
      .map((req) => new URL(req.url))
      .find((url) => (url.searchParams.get('$select') ?? '').includes('record_id'));
    const select = detail?.searchParams.get('$select')?.split(',') ?? [];
    for (const column of [
      'itemized_expense_paid_to',
      'principal_lobbyist',
      'unstructured_coalition_name',
    ]) {
      expect(select).not.toContain(column);
    }
  });

  it('the cross-check sums the newest bi-monthly reports per client and year', async () => {
    const { ctx, fetcher } = await harness({
      rows: { 't9kf-dqbc': await madeUp('zz-bimonthly-1.json') },
    });
    const adapter = createNyLobbyAdapter({ sources });
    if (adapter.crossCheck === undefined) throw new Error('New York has a second source');
    const checks = await all(adapter.crossCheck(ctx, YEARS));
    expect(checks).toEqual([
      // 1,200 (900210 amends 900110) + 500 (another lobbyist) + 300 (one figure over two lines).
      { employerId: nyEmployerId('Fixture Employer 11 Inc'), year: 2025, totalCents: 200_000 },
      { employerId: nyEmployerId('Fixture Employer 12'), year: 2026, totalCents: 25_000 },
    ]);
    expect(adapter.report().rowsDropped).toEqual([
      { reason: 'cross_check_municipal_only', count: 1 },
      { reason: 'cross_check_superseded', count: 1 },
    ]);
    expect(fetcher.requests.some((req) => req.url.includes('/qym9-xzj6.json?'))).toBe(false);
  });

  it('no lobbyist, firm or address value appears in the read', async () => {
    const { ctx } = await harness({
      rows: {
        'qym9-xzj6': await madeUp('zz-forms-1.json'),
        't9kf-dqbc': await madeUp('zz-bimonthly-1.json'),
      },
      details: await madeUp('zz-details-1.json'),
    });
    const adapter = createNyLobbyAdapter({ sources });
    const read = JSON.stringify([
      await all(adapter.employerYears(ctx, YEARS)),
      await all(adapter.crossCheck?.(ctx, YEARS) ?? []),
      await all(adapter.officialRecords(ctx, YEARS)),
      adapter.report(),
    ]);
    // The lobbyists of the made-up replies are Fixture Member 91 and 92.
    expect(read).not.toMatch(/Member 9\d/i);
  });

  it('a changed field list fails with ny_lobby_fields_changed', async () => {
    const fields = [...(await fieldsOf(NY_LOBBY_CLIENT))];
    fields[4] = 'client_name';
    const { ctx, fetcher } = await harness({
      rows: { 'qym9-xzj6': await madeUp('zz-forms-1.json') },
      fields: { 'qym9-xzj6': fields },
    });
    const failure = await all(createNyLobbyAdapter({ sources }).employerYears(ctx, YEARS)).catch(
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(LobbyDatasetError);
    expect((failure as LobbyDatasetError).reason).toBe(NY_LOBBY_FIELDS_CHANGED);
    expect((failure as LobbyDatasetError).dataset).toBe(NY_LOBBY_CLIENT);
    // Only the metadata was asked for: no row is requested from a changed dataset.
    expect(fetcher.requests).toHaveLength(1);
  });

  it('a refused host fails the dataset as refused', async () => {
    const { ctx } = await harness({ rows: {}, refuse: 't9kf-dqbc' });
    const adapter = createNyLobbyAdapter({ sources });
    const failure = await all(adapter.crossCheck?.(ctx, YEARS) ?? []).catch(
      (error: unknown) => error,
    );
    expect((failure as LobbyDatasetError).reason).toBe('refused');
  });

  it('changed compares both editions with the stored editions', async () => {
    const { ctx } = await harness({ rows: {} });
    expect(await createNyLobbyAdapter({ sources: withoutFormerSets }).changed(ctx)).toBe(true);
    const stored = new Date(EDITION * 1000).toISOString();
    await writeStateEditions(ctx, 'NY', {
      [NY_LOBBY_CLIENT]: stored,
      [NY_LOBBY_BIMONTHLY]: stored,
    });
    expect(await createNyLobbyAdapter({ sources: withoutFormerSets }).changed(ctx)).toBe(false);
    await writeStateEditions(ctx, 'NY', {
      [NY_LOBBY_CLIENT]: stored,
      [NY_LOBBY_BIMONTHLY]: '2026-01-01T00:00:00.000Z',
    });
    expect(await createNyLobbyAdapter({ sources: withoutFormerSets }).changed(ctx)).toBe(true);
  });

  it('the benefit kind follows the purpose filed', () => {
    expect(nyBenefitKind('Social Event – Buses/transportation for Lobby Day')).toBe('travel');
    expect(nyBenefitKind('Social Event – Reception/Banquet')).toBe('entertainment');
    expect(nyBenefitKind('Gifts')).toBe('gift');
    expect(nyBenefitKind('Advocacy – Civic Engagement/Community Organizing')).toBe('other');
    expect(nyBenefitKind(null)).toBe('other');
  });

  it('what it reads builds rows through the run under a reviewed table', async () => {
    const { ctx } = await harness({
      rows: {
        'qym9-xzj6': await madeUp('zz-forms-1.json'),
        't9kf-dqbc': await madeUp('zz-bimonthly-1.json'),
      },
      details: await madeUp('zz-details-1.json'),
    });
    const adapter = createNyLobbyAdapter({ sources });
    const built = buildStateLobbyingRows({
      state: 'NY',
      review: fixtureReview({
        state: 'NY',
        employers: [
          {
            key: 'lobby-employer:NY:fixture-employer-1',
            display_name: 'Fixture Employer One',
            spellings: ['Fixture Employer 11 Inc'],
            kind: 'organisation',
            entity: null,
          },
        ],
        officials: [
          {
            person_key: 'openstates:zz-member-1',
            filed_names: ['Fixture Member 1'],
            role_text: null,
          },
        ],
        not_organisation: [],
      }),
      people: {
        terms: [term({ personKey: 'openstates:zz-member-1', officeTypeId: 'state-senate' })],
        missing: [],
      },
      keyDatasets: adapter.keyDatasets,
      employerYears: await all(adapter.employerYears(ctx, YEARS)),
      officials: await all(adapter.officialRecords(ctx, YEARS)),
      crossChecks: await all(adapter.crossCheck?.(ctx, YEARS) ?? []),
      checkedAt: NOW.toISOString(),
    });
    const keys = built.rows.map((row) => [row.source_key, row.kind, row.cross_check]);
    expect(keys).toHaveLength(2);
    expect(keys).toEqual(
      expect.arrayContaining([
        [
          `lobby:NY:${NY_LOBBY_CLIENT}:${nyEmployerId('Fixture Employer 11 Inc')}-2025`,
          'employer_year',
          'conflict',
        ],
        [`lobby:NY:${NY_LOBBY_CLIENT}:900200-1-0-0-0-1-1-0`, 'official_benefit', 'single_source'],
      ]),
    );
    const employer = built.rows.find((row) => row.kind === 'employer_year');
    expect(employer?.cross_check_cents).toBe(200_000);
    expect(employer?.compensation_cents).toBe(350_000);
    expect(built.conflicts).toHaveLength(1);
    for (const row of built.rows) {
      expect(StateLobbyingRowSchema.safeParse(row).success).toBe(true);
      expect(personalFields(row)).toEqual([]);
    }
  });
});

describe('New York lobbying from 2018', () => {
  const FROM_2018 = lobbyingYears('2026-12-14');

  /** data/sources.yaml with the former sets registered as their registration would give them. */
  async function withFormerSets(): Promise<readonly SourceEntry[]> {
    const real = await sources();
    const client = real.find((source) => source.id === NY_LOBBY_CLIENT);
    if (client === undefined) throw new Error('the client set is not registered');
    return [
      ...real,
      {
        ...client,
        id: NY_LOBBY_JCOPE_CLIENT,
        url: 'https://data.ny.gov/resource/8bmh-tuz3.json',
        fields: [...(JCOPE_FIELDS['8bmh-tuz3'] ?? [])],
      },
      {
        ...client,
        id: NY_LOBBY_JCOPE_BIMONTHLY,
        url: 'https://data.ny.gov/resource/djsm-9cw7.json',
        fields: [...(JCOPE_FIELDS['djsm-9cw7'] ?? [])],
      },
    ];
  }

  /** Made-up rows in the former client set's layout (fixture values). */
  const FORMER_CLIENT = [
    {
      reporting_year: '2018',
      reporting_period: 'JJ',
      client_name: 'Fixture Employer 11 Inc',
      total_compensation: '1000',
      total_expenses: '50',
    },
    {
      reporting_year: '2018',
      reporting_period: 'JD',
      client_name: 'FIXTURE EMPLOYER 11 INC',
      total_compensation: '2000.50',
      total_expenses: '0',
    },
    // Two different reports of one client and half: no report id tells which stands.
    {
      reporting_year: '2018',
      reporting_period: 'JJ',
      client_name: 'Fixture Employer 12',
      total_compensation: '300',
      total_expenses: '0',
    },
    {
      reporting_year: '2018',
      reporting_period: 'JJ',
      client_name: 'Fixture Employer 12',
      total_compensation: '400',
      total_expenses: '0',
    },
    {
      reporting_year: '2018',
      reporting_period: 'JD',
      client_name: 'Fixture Employer 13',
      total_compensation: '900',
      total_expenses: '0',
    },
    // A line of bill text that ran into the period column.
    {
      reporting_year: '2018',
      reporting_period: 'Fixture bill text, referred to committee',
      client_name: 'Fixture Employer 14',
    },
    {
      reporting_year: '2017',
      reporting_period: 'JD',
      client_name: 'Fixture Employer 11 Inc',
      total_compensation: '5000',
      total_expenses: '0',
    },
  ];
  /** Made-up rows in the former bi-monthly set's layout (fixture values; no lobbyist is read). */
  const FORMER_BIMONTHLY = [
    {
      reporting_year: '2018',
      reporting_period: 'JF',
      client_name: 'Fixture Employer 11 Inc',
      government_level: 'S',
      total_compensation: '1000',
      total_reimbursed: '25',
    },
    {
      reporting_year: '2018',
      reporting_period: 'MA',
      client_name: 'Fixture Employer 11 Inc',
      government_level: 'B',
      total_compensation: '2000.50',
      total_reimbursed: '25',
    },
    {
      reporting_year: '2018',
      reporting_period: 'JF',
      client_name: 'Fixture Employer 13',
      government_level: 'L',
      total_compensation: '900',
      total_reimbursed: '0',
    },
    {
      reporting_year: '2018',
      reporting_period: 'XX',
      client_name: 'Fixture Employer 11 Inc',
      government_level: 'S',
      total_compensation: '1',
    },
  ];

  async function formerHarness() {
    return harness({
      rows: { 'qym9-xzj6': await madeUp('zz-forms-1.json') },
      jcope: { '8bmh-tuz3': FORMER_CLIENT, 'djsm-9cw7': FORMER_BIMONTHLY },
    });
  }

  it('an NY 2018 fixture row from the former commission layout maps to the same row shape', async () => {
    expect(NY_LOBBY_CURRENT_FIRST_YEAR).toBe(2019);
    const { ctx } = await formerHarness();
    const adapter = createNyLobbyAdapter({ sources: withFormerSets });
    const rows = await all(adapter.employerYears(ctx, FROM_2018));
    const id11 = nyEmployerId('Fixture Employer 11 Inc');
    const old = rows.find((row) => row.year === 2018 && row.employerId === id11);
    const current = rows.find((row) => row.year === 2025 && row.employerId === id11);
    // Both sets give the client one id and one row shape.
    expect(old).toEqual({
      employerId: id11,
      // The spelling of the latest half's report; the two halves summed.
      employerNameAsFiled: 'FIXTURE EMPLOYER 11 INC',
      year: 2018,
      compensationCents: 300_050,
      expensesCents: 5_000,
      sourceUrl: nyJcopeClientUrl('8bmh-tuz3', 'FIXTURE EMPLOYER 11 INC', 2018),
    });
    expect(Object.keys(old ?? {}).sort()).toEqual(Object.keys(current ?? {}).sort());
    expect(old?.sourceUrl).toBe(
      'https://data.ny.gov/resource/8bmh-tuz3.json?reporting_year=2018&client_name=FIXTURE%20EMPLOYER%2011%20INC',
    );
    // Two reports of one client and half: the year's figures are not known.
    const id12 = nyEmployerId('Fixture Employer 12');
    expect(rows.find((row) => row.year === 2018 && row.employerId === id12)).toMatchObject({
      year: 2018,
      compensationCents: null,
      expensesCents: null,
    });
    // A client whose every bi-monthly report lobbied local bodies only is not state lobbying.
    const id13 = nyEmployerId('Fixture Employer 13');
    expect(rows.some((row) => row.year === 2018 && row.employerId === id13)).toBe(false);
    expect(rows.some((row) => row.year === 2017)).toBe(false);
    // The current set's own municipal relationship is counted beside the former set's client.
    const currentOnly = createNyLobbyAdapter({ sources: withFormerSets });
    await all(
      currentOnly.employerYears(
        ctx,
        FROM_2018.filter((year) => year >= 2019),
      ),
    );
    const count = (drops: readonly { reason: string; count: number }[], reason: string) =>
      drops.find((d) => d.reason === reason)?.count ?? 0;
    const dropped = adapter.report().rowsDropped;
    expect(count(dropped, 'jcope_ambiguous_report')).toBe(1);
    expect(count(dropped, 'row_unreadable')).toBe(1);
    expect(count(dropped, 'municipal_only')).toBe(
      count(currentOnly.report().rowsDropped, 'municipal_only') + 1,
    );
    expect(adapter.report().datasets[NY_LOBBY_JCOPE_CLIENT]).toEqual({
      edition: '2019-06-05T15:10:31.000Z',
      downloaded_on: '2026-12-13',
      source_url: 'https://data.ny.gov/resource/8bmh-tuz3.json',
    });
  });

  it('the 2018 cross-check sums the state-level bi-monthly reports, and the rows build under a reviewed table', async () => {
    const { ctx, fetcher } = await formerHarness();
    const adapter = createNyLobbyAdapter({ sources: withFormerSets });
    const id11 = nyEmployerId('Fixture Employer 11 Inc');
    const checks = await all(adapter.crossCheck?.(ctx, FROM_2018) ?? []);
    expect(checks.filter((check) => check.year === 2018)).toEqual([
      { employerId: id11, year: 2018, totalCents: 305_050 },
    ]);
    // The lobbyist is grouped on and never asked for; no address, phone or person column is.
    const former = fetcher.requests
      .map((req) => new URL(req.url))
      .filter((url) => /\/resource\/(8bmh-tuz3|djsm-9cw7)\.json$/.test(url.pathname));
    expect(former.length).toBeGreaterThan(0);
    for (const url of former) {
      const select = (url.searchParams.get('$select') ?? '').split(',');
      expect(
        select.some((column) => /lobbyist_name|address|phone|zip|city|person/.test(column)),
      ).toBe(false);
    }
    const bimonthly = former.find((url) => url.pathname.includes('djsm-9cw7'));
    expect(bimonthly?.searchParams.get('$group')?.split(',')).toContain('lobbyist_name');
    expect(bimonthly?.searchParams.get('$where')).toBe("reporting_year in ('2018')");

    const built = buildStateLobbyingRows({
      state: 'NY',
      review: fixtureReview({
        state: 'NY',
        employers: [
          {
            key: 'lobby-employer:NY:fixture-employer-1',
            display_name: 'Fixture Employer One',
            spellings: ['Fixture Employer 11 Inc'],
            kind: 'organisation',
            entity: null,
          },
        ],
        officials: [],
        not_organisation: [],
      }),
      people: { terms: [], missing: [] },
      keyDatasets: adapter.keyDatasets,
      employerYears: await all(adapter.employerYears(ctx, FROM_2018)),
      officials: await all(adapter.officialRecords(ctx, FROM_2018)),
      crossChecks: checks,
      checkedAt: NOW.toISOString(),
    });
    const row2018 = built.rows.find((row) => row.year === 2018);
    expect(row2018).toMatchObject({
      source_key: `lobby:NY:${NY_LOBBY_CLIENT}:${id11}-2018`,
      kind: 'employer_year',
      compensation_cents: 300_050,
      expenses_cents: 5_000,
      cross_check: 'agrees',
      cross_check_cents: 305_050,
    });
    for (const row of built.rows) {
      expect(StateLobbyingRowSchema.safeParse(row).success).toBe(true);
      expect(personalFields(row)).toEqual([]);
    }
  });

  it('with the former sets not registered the years before 2019 are counted and never asked for, and no 2018 official is read', async () => {
    const { ctx, fetcher } = await formerHarness();
    const adapter = createNyLobbyAdapter({ sources: withoutFormerSets });
    const rows = await all(adapter.employerYears(ctx, FROM_2018));
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((row) => row.year >= 2019)).toBe(true);
    const records = await all(adapter.officialRecords(ctx, FROM_2018));
    expect(records.every((record) => record.year >= 2019)).toBe(true);
    expect(adapter.report().rowsDropped).toContainEqual({
      reason: NY_LOBBY_JCOPE_UNREGISTERED,
      count: 1,
    });
    const asked = fetcher.requests.map((req) => new URL(req.url));
    expect(asked.some((url) => /8bmh-tuz3|djsm-9cw7/.test(url.pathname))).toBe(false);
    // The current sets are never asked for a year before they start.
    expect(
      asked.some((url) => (url.searchParams.get('$where') ?? '').includes('reporting_year = 2018')),
    ).toBe(false);
  });

  it('uses 300-id bi-monthly chunks and extracts deduplicated legislator and bill targets while splitting on timeout and filtering staff', async () => {
    expect(NY_LOBBY_BIMONTHLY_CHUNK).toBe(300);
    expect(NY_LOBBY_TARGET_CHUNK).toBe(300);
    expect(isNyLobbyStaffTarget('Chief of Staff to Senator Fixture')).toBe(true);
    expect(isNyLobbyStaffTarget('Senator Ada Fixture')).toBe(false);
    expect(normalizeNyBillNumber('S. 1234A')).toBe('S1234A');
    expect(normalizeNyBillNumber('A00456')).toBe('A00456');

    const bimonthlyFields = await fieldsOf(NY_LOBBY_BIMONTHLY);
    const targetRows = [
      // Earlier superseded report (id 100) vs newer amended report (id 250)
      {
        form_submission_id: '100',
        reporting_year: '2026',
        reporting_period: 'Jan/Feb',
        principal_lobbyist_name: 'Hidden Lobbyist Firm LLC',
        contractual_client_name: 'Empire Energy Alliance',
        beneficial_client_name: '',
        level_of_government: 'State',
        lobbying_focus_type: 'Bill',
        focus_identifying_number: 'S. 999',
        government_body: 'State Senate',
        party_name: 'Senator Old Superseded',
        monitoring_only: 'No',
      },
      {
        form_submission_id: '250',
        reporting_year: '2026',
        reporting_period: 'Jan/Feb',
        principal_lobbyist_name: 'Hidden Lobbyist Firm LLC',
        contractual_client_name: 'Empire Energy Alliance',
        beneficial_client_name: '',
        level_of_government: 'State',
        lobbying_focus_type: 'Bill',
        focus_identifying_number: 'S. 1234A',
        government_body: 'State Senate',
        party_name: 'Senator Ada Fixture',
        monitoring_only: 'No',
      },
      // Staff mention -> skipped from legislator targets while bill still recorded
      {
        form_submission_id: '250',
        reporting_year: '2026',
        reporting_period: 'Jan/Feb',
        principal_lobbyist_name: 'Hidden Lobbyist Firm LLC',
        contractual_client_name: 'Empire Energy Alliance',
        beneficial_client_name: '',
        level_of_government: 'State',
        lobbying_focus_type: 'Bill',
        focus_identifying_number: 'A 456',
        government_body: 'State Assembly',
        party_name: 'Legislative Aide to Assemblymember',
        monitoring_only: 'Yes',
      },
      // Municipal-only lobbying -> dropped
      {
        form_submission_id: '260',
        reporting_year: '2026',
        reporting_period: 'Jan/Feb',
        principal_lobbyist_name: 'Hidden Lobbyist Firm LLC',
        contractual_client_name: 'Local City Client',
        beneficial_client_name: '',
        level_of_government: 'Municipal',
        lobbying_focus_type: 'Resolution',
        focus_identifying_number: 'R 10',
        government_body: 'City Council',
        party_name: 'Council Member Example',
        monitoring_only: 'No',
      },
    ];

    const fetcher = streamFetcher((rawUrl): StreamAnswer => {
      const url = new URL(rawUrl);
      if (url.pathname === '/api/views/t9kf-dqbc.json') {
        return { body: zzMetadata(bimonthlyFields, EDITION) };
      }
      if (url.pathname === '/resource/t9kf-dqbc.json') {
        const select = url.searchParams.get('$select') ?? '';
        if (select.includes('min(form_submission_id)')) {
          return { body: JSON.stringify([{ lo: '1', hi: '500' }]) };
        }
        const where = url.searchParams.get('$where') ?? '';
        const match = /between (\d+) and (\d+)/.exec(where);
        if (match !== null) {
          const from = Number(match[1]);
          const to = Number(match[2]);
          // Simulate Socrata timeout for ranges wider than 200 ids -> forces adaptive binary split.
          if (to - from + 1 > 200) {
            return { kind: 'error', status: null, reason: 'timeout' };
          }
          const slice = targetRows.filter((row) => {
            const id = Number(row.form_submission_id);
            return id >= from && id <= to;
          });
          return { body: JSON.stringify(slice) };
        }
      }
      return { kind: 'error', status: 404, reason: 'http_status' };
    });

    const ctx = fixtureContext({ bucket: createMemoryBucket(), fetcher, now: NOW });
    const adapter = createNyLobbyAdapter({ sources });
    const targets = await all(adapter.lobbyingTargets(ctx, [2026]));

    expect(targets).toEqual([
      {
        employerId: nyEmployerId('Empire Energy Alliance'),
        employerNameAsFiled: 'Empire Energy Alliance',
        year: 2026,
        sessionYear: 2025,
        targetKind: 'bill',
        targetName: 'A456',
        billNumber: 'A456',
        focusType: 'Bill',
        governmentBody: 'State Assembly',
        monitoringOnly: true,
        sourceUrl: 'https://data.ny.gov/resource/t9kf-dqbc.json?form_submission_id=250',
      },
      {
        employerId: nyEmployerId('Empire Energy Alliance'),
        employerNameAsFiled: 'Empire Energy Alliance',
        year: 2026,
        sessionYear: 2025,
        targetKind: 'bill',
        targetName: 'S1234A',
        billNumber: 'S1234A',
        focusType: 'Bill',
        governmentBody: 'State Senate',
        monitoringOnly: false,
        sourceUrl: 'https://data.ny.gov/resource/t9kf-dqbc.json?form_submission_id=250',
      },
      {
        employerId: nyEmployerId('Empire Energy Alliance'),
        employerNameAsFiled: 'Empire Energy Alliance',
        year: 2026,
        sessionYear: 2025,
        targetKind: 'legislator',
        targetName: 'Senator Ada Fixture',
        billNumber: 'S1234A',
        focusType: 'Bill',
        governmentBody: 'State Senate',
        monitoringOnly: false,
        sourceUrl: 'https://data.ny.gov/resource/t9kf-dqbc.json?form_submission_id=250',
      },
    ]);
    // Never leaks lobbyist firm name.
    expect(JSON.stringify(targets)).not.toContain('Hidden Lobbyist Firm LLC');
    expect(adapter.report().rowsDropped).toEqual(
      expect.arrayContaining([
        { reason: 'target_superseded', count: 1 },
        { reason: 'target_staff_skipped', count: 1 },
        { reason: 'target_municipal_only', count: 1 },
      ]),
    );
  });
});
