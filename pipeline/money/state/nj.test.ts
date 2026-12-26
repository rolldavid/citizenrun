// Unit tests for the New Jersey campaign finance adapter (`nj-elec`) using synthetic fixtures.
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { SourceEntrySchema } from '../../lib/data-files.ts';
import type { SourceEntry } from '../../lib/data-files.ts';
import type { FetchRequest, Fetcher, StreamMeta, StreamResult } from '../../lib/fetch/types.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  NJ_CONTRIBUTION_COLUMNS,
  NJ_CONTRIB_CSV_URL,
  NJ_COUNT_COLUMNS,
  NJ_DATASET_ID,
  NJ_ENTITY_CSV_URL,
  NJ_FILE_HOST,
  NJ_OFFICES,
  NJ_SEARCH_PAGE,
  NJ_TEXT_COLUMNS,
  NjElecError,
  NjExportFailed,
  NjFieldsChanged,
  NjSourceNotCleared,
  NjSourceRefused,
  cleanAmount,
  makeNjElecAdapter,
  njElectionYears,
  njElecEntry,
  njElecProfile,
  njFilerOf,
  njOrganisationNamed,
  parseNjDate,
} from '../../sources/states/nj-elec.ts';
import type { NjAdapterDeps } from '../../sources/states/nj-elec.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import type { StatePerson } from './inputs.ts';
import { proposeLinks } from './join.ts';
import { recordingClassifier } from './__fixtures__/zz-recording-classifier.ts';
import type { StateContributionRow, StateFiler, StateWindow } from './types.ts';

const NOW = new Date('2019-12-20T12:00:00.000Z');
const TODAY = '2019-12-20';

const ENTITY_HEADER = [
  'FIRST_NAME',
  'MIDDLE_INITIAL',
  'LAST_NAME',
  'SUFFIX',
  'NON_IND_NAME',
  'OFFICE',
  'PARTY',
  'LOCATION',
  'ELECTIONYEAR',
  'ELECTIONTYPE',
] as const;

const CONTRIB_HEADER = [
  'IsIndividual',
  'FirstName',
  'MI',
  'LastName',
  'Suffix',
  'NonIndName',
  'EmpName',
  'OccupationName',
  'ContributorType',
  'ContributionType',
  'ContributionDate',
  'ContributionAmount',
  'EntityName',
  'Location',
  'ElectionYear',
] as const;

function csvLine(cells: readonly string[]): string {
  return cells.map((c) => (/[",\r\n]/u.test(c) ? `"${c.replace(/"/gu, '""')}"` : c)).join(',');
}

function makeCsv(header: readonly string[], rows: readonly (readonly string[])[]): Buffer {
  return Buffer.from(`${[header, ...rows].map(csvLine).join('\r\n')}\r\n`, 'utf8');
}

function contribRow(overrides: Partial<Record<(typeof CONTRIB_HEADER)[number], string>>): string[] {
  return CONTRIB_HEADER.map((col) => overrides[col] ?? '');
}

const ENTITY_2018_CSV = makeCsv(ENTITY_HEADER, []);
const ENTITY_2019_CSV = makeCsv(ENTITY_HEADER, [
  [
    'MORGAN',
    '',
    'HARBOR',
    '',
    '',
    'STATE ASSEMBLY',
    'DEMOCRAT',
    '19TH LEGISLATIVE DISTRICT',
    '2019',
    'GENERAL',
  ],
  ['CASEY', '', 'SHORE', '', '', 'GOVERNOR', 'REPUBLICAN', 'STATEWIDE', '2019', 'GENERAL'],
]);

const ASM_2019_ROWS: readonly (readonly string[])[] = [
  // 1. Organisation monetary contribution
  contribRow({
    IsIndividual: 'N',
    NonIndName: 'Garden State Builders Association',
    ContributorType: 'TRADE ASSOCIATION PAC',
    ContributionType: 'MONETARY',
    ContributionDate: '06/10/2019',
    ContributionAmount: '500.00',
    EntityName: 'HARBOR, MORGAN',
    Location: '19TH LEGISLATIVE DISTRICT',
    ElectionYear: '2019',
  }),
  // 2. In-kind party committee contribution
  contribRow({
    IsIndividual: 'N',
    NonIndName: 'Shore County Democratic Committee',
    ContributorType: 'POLITICAL PARTY CMTE',
    ContributionType: 'IN-KIND',
    ContributionDate: '06/15/2019',
    ContributionAmount: '250.00',
    EntityName: 'HARBOR, MORGAN',
    Location: '19TH LEGISLATIVE DISTRICT',
    ElectionYear: '2019',
  }),
  // 3. Individual contribution (employer & occupation classified, name hashed and dropped)
  contribRow({
    IsIndividual: 'Y',
    FirstName: 'Example',
    LastName: 'Donor',
    EmpName: 'Bay Hospital',
    OccupationName: 'Nurse',
    ContributorType: 'INDIVIDUAL',
    ContributionType: 'CURRENCY',
    ContributionDate: '06/20/2019',
    ContributionAmount: '100.00',
    EntityName: 'HARBOR, MORGAN',
    Location: '19TH LEGISLATIVE DISTRICT',
    ElectionYear: '2019',
  }),
  // 4. Misfiled individual flag on BUSINESS/CORP -> forced into individual sum, never named
  contribRow({
    IsIndividual: 'Y',
    FirstName: 'Second',
    LastName: 'Person',
    EmpName: 'Bay Hospital',
    OccupationName: 'Physician',
    ContributorType: 'BUSINESS/CORP',
    ContributionType: 'MONETARY',
    ContributionDate: '06/21/2019',
    ContributionAmount: '75.00',
    EntityName: 'HARBOR, MORGAN',
    Location: '19TH LEGISLATIVE DISTRICT',
    ElectionYear: '2019',
  }),
  // 5. Person-shaped name under BUSINESS/CORP -> kept unnamed, never sent to classifier
  contribRow({
    IsIndividual: 'N',
    NonIndName: 'Jordan, Taylor',
    ContributorType: 'BUSINESS/CORP',
    ContributionType: 'MONETARY',
    ContributionDate: '06/22/2019',
    ContributionAmount: '150.00',
    EntityName: 'HARBOR, MORGAN',
    Location: '19TH LEGISLATIVE DISTRICT',
    ElectionYear: '2019',
  }),
  // 6. Candidate Committee -> withheld unnamed
  contribRow({
    IsIndividual: 'N',
    NonIndName: 'Friends of Another Candidate',
    ContributorType: 'CANDIDATE COMMITTEE',
    ContributionType: 'MONETARY',
    ContributionDate: '06/23/2019',
    ContributionAmount: '200.00',
    EntityName: 'HARBOR, MORGAN',
    Location: '19TH LEGISLATIVE DISTRICT',
    ElectionYear: '2019',
  }),
  // 7. Unclassified NOT PROVIDED
  contribRow({
    IsIndividual: 'N',
    ContributorType: 'NOT PROVIDED',
    ContributionType: 'MONETARY',
    ContributionDate: '06/24/2019',
    ContributionAmount: '25.00',
    EntityName: 'HARBOR, MORGAN',
    Location: '19TH LEGISLATIVE DISTRICT',
    ElectionYear: '2019',
  }),
  // 8. Dropped: ADJUSTMENTS
  contribRow({
    IsIndividual: 'N',
    ContributorType: 'BUSINESS/CORP',
    ContributionType: 'ADJUSTMENTS',
    ContributionDate: '06/25/2019',
    ContributionAmount: '50.00',
    EntityName: 'HARBOR, MORGAN',
    Location: '19TH LEGISLATIVE DISTRICT',
    ElectionYear: '2019',
  }),
  // 9. Dropped: INTEREST
  contribRow({
    IsIndividual: 'N',
    ContributorType: 'INTEREST',
    ContributionType: 'INTEREST',
    ContributionDate: '06/26/2019',
    ContributionAmount: '12.50',
    EntityName: 'HARBOR, MORGAN',
    Location: '19TH LEGISLATIVE DISTRICT',
    ElectionYear: '2019',
  }),
  // 10. Dropped: LOAN
  contribRow({
    IsIndividual: 'N',
    ContributorType: 'BUSINESS/CORP',
    ContributionType: 'LOAN',
    ContributionDate: '06/27/2019',
    ContributionAmount: '1000.00',
    EntityName: 'HARBOR, MORGAN',
    Location: '19TH LEGISLATIVE DISTRICT',
    ElectionYear: '2019',
  }),
  // 11. Dropped: PUB FUNDS
  contribRow({
    IsIndividual: 'N',
    ContributorType: 'NOT PROVIDED',
    ContributionType: 'PUB FUNDS',
    ContributionDate: '06/28/2019',
    ContributionAmount: '2500.00',
    EntityName: 'HARBOR, MORGAN',
    Location: '19TH LEGISLATIVE DISTRICT',
    ElectionYear: '2019',
  }),
  // 12. Dropped: transfer
  contribRow({
    IsIndividual: 'N',
    ContributorType: 'POLITICAL CMTE',
    ContributionType: 'TRANSFER',
    ContributionDate: '06/29/2019',
    ContributionAmount: '300.00',
    EntityName: 'HARBOR, MORGAN',
    Location: '19TH LEGISLATIVE DISTRICT',
    ElectionYear: '2019',
  }),
];

const GOV_2019_ROWS: readonly (readonly string[])[] = [
  contribRow({
    IsIndividual: 'N',
    NonIndName: 'Atlantic Energy PAC',
    ContributorType: 'REGULATED INDUSTRIES PAC',
    ContributionType: 'MONETARY',
    ContributionDate: '11/10/2018',
    ContributionAmount: '1000.00',
    EntityName: 'SHORE, CASEY',
    Location: 'STATEWIDE',
    ElectionYear: '2019',
  }),
];

function clearedSource(): SourceEntry {
  return SourceEntrySchema.parse({
    id: NJ_DATASET_ID,
    kind: 'dataset',
    name: 'New Jersey ELEC fixture',
    publisher: 'New Jersey Election Law Enforcement Commission',
    url: NJ_SEARCH_PAGE,
    terms_url: 'https://www.nj.gov/nj/legal.shtml',
    terms_read_on: TODAY,
    basis: 'Public campaign finance records.',
    licence_spdx: null,
    attribution: 'New Jersey Election Law Enforcement Commission',
    robots_checked_on: TODAY,
    ci_status: 'unknown',
    state: 'NJ',
    notes: 'Synthetic fixture.',
    hosts: ['www.njelecefilesearch.com', NJ_FILE_HOST],
    fields: [...CONTRIB_HEADER],
  });
}

const ENT_2018_BLOB = `https://${NJ_FILE_HOST}/elecreportscontainer/DownloadCache/ent_2018.csv`;
const ENT_2019_BLOB = `https://${NJ_FILE_HOST}/elecreportscontainer/DownloadCache/ent_2019.csv`;
const ASM_2019_BLOB = `https://${NJ_FILE_HOST}/elecreportscontainer/DownloadCache/asm_2019.csv`;
const GOV_2019_BLOB = `https://${NJ_FILE_HOST}/elecreportscontainer/DownloadCache/gov_2019.csv`;

type RouteHandler = (
  req: FetchRequest,
  bodyText: string,
) => Buffer | Exclude<StreamResult, { kind: 'streamed' }>;

function makeFetcher(handler: RouteHandler): Fetcher & { calls: FetchRequest[] } {
  const calls: FetchRequest[] = [];
  return {
    calls,
    fetch: () => Promise.reject(new Error('unexpected fetch')),
    download: () => Promise.reject(new Error('unexpected download')),
    async stream(
      req: FetchRequest,
      consume: (body: Readable, meta: StreamMeta) => Promise<'done' | 'abort'>,
    ): Promise<StreamResult> {
      calls.push(req);
      const bodyText = req.body ? new TextDecoder().decode(req.body) : '';
      const res = handler(req, bodyText);
      if (!Buffer.isBuffer(res)) {
        return res;
      }
      const decision = await consume(Readable.from([res]), {
        status: 200,
        contentType: 'application/octet-stream',
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: res.length,
      });
      return {
        kind: 'streamed',
        finalUrl: req.url,
        status: 200,
        bytes: res.length,
        aborted: decision === 'abort',
      };
    },
  };
}

function defaultHandler(asmCsv: Buffer = makeCsv(CONTRIB_HEADER, ASM_2019_ROWS)): RouteHandler {
  return (req, bodyText) => {
    if (req.url === NJ_ENTITY_CSV_URL) {
      if (bodyText.includes('ElectionYears=2018'))
        return Buffer.from(JSON.stringify(ENT_2018_BLOB));
      if (bodyText.includes('ElectionYears=2019'))
        return Buffer.from(JSON.stringify(ENT_2019_BLOB));
    }
    if (req.url === NJ_CONTRIB_CSV_URL) {
      if (bodyText.includes('OfficeCodes=2')) return Buffer.from(JSON.stringify(ASM_2019_BLOB));
      if (bodyText.includes('OfficeCodes=0')) return Buffer.from(JSON.stringify(GOV_2019_BLOB));
    }
    if (req.url === ENT_2018_BLOB) return ENTITY_2018_CSV;
    if (req.url === ENT_2019_BLOB) return ENTITY_2019_CSV;
    if (req.url === ASM_2019_BLOB) return asmCsv;
    if (req.url === GOV_2019_BLOB) return makeCsv(CONTRIB_HEADER, GOV_2019_ROWS);
    return { kind: 'error', status: 404, reason: 'http_status' };
  };
}

function runCtx(fetcher: Fetcher): RunContext {
  return fixtureContext({ now: NOW, fetcher, bucket: createMemoryBucket() });
}

async function collect<T>(iter: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of iter) out.push(item);
  return out;
}

describe('nj-elec pure helpers', () => {
  it('parses dates, amounts, capped election years, and filer records', () => {
    expect(parseNjDate('06/13/2025')).toBe('2025-06-13');
    expect(parseNjDate('02/30/2025')).toBeNull();
    expect(cleanAmount('1,250.50')).toBe('1250.50');
    expect(njElectionYears('2020-06-01')).toEqual([2018, 2019, 2020]);
    const asmOffice = NJ_OFFICES['STATE ASSEMBLY'];
    const govOffice = NJ_OFFICES.GOVERNOR;
    expect(asmOffice).toBeDefined();
    expect(govOffice).toBeDefined();
    if (asmOffice === undefined || govOffice === undefined) return;
    expect(
      njFilerOf('HARBOR, MORGAN', asmOffice, '19TH LEGISLATIVE DISTRICT', 2019),
    ).toEqual<StateFiler>({
      filerId: 'A19:2019:HARBOR.MORGAN',
      officeText: 'STATE ASSEMBLY',
      district: '19',
      candidateName: 'HARBOR, MORGAN',
      electionYear: 2019,
    });
    expect(njFilerOf('SHORE, CASEY', govOffice, 'STATEWIDE', 2019)).toEqual<StateFiler>({
      filerId: 'GOVSW:2019:SHORE.CASEY',
      officeText: 'GOVERNOR',
      district: null,
      candidateName: 'SHORE, CASEY',
      electionYear: 2019,
    });
    expect(njFilerOf('HARBOR, MORGAN', asmOffice, 'MONMOUTH COUNTY', 2019)).toBeNull();
  });

  it('withholds Candidate Committee, Campaign Fund, personal contact data, and person-shaped names', () => {
    expect(njOrganisationNamed('BUSINESS/CORP', 'Garden State Builders Association')).toBe(true);
    expect(njOrganisationNamed('BUSINESS/CORP', 'Jordan, Taylor')).toBe(false);
    expect(njOrganisationNamed('BUSINESS/CORP', '123 Main St')).toBe(false);
    expect(njOrganisationNamed('CANDIDATE COMMITTEE', 'Friends of Candidate')).toBe(false);
    expect(njOrganisationNamed('CAMPAIGN FUND', 'Candidate Campaign Fund')).toBe(false);
  });
});

describe('nj-elec adapter end-to-end on synthetic fixtures', () => {
  it('discovers active offices, keeps monetary/in-kind/currency, drops non-contributions, hashes individuals, and caches once per run', async () => {
    const fetcher = makeFetcher(defaultHandler());
    const classifier = recordingClassifier({
      'Bay Hospital': 'healthcare',
      'Garden State Builders Association': 'construction',
    });
    const deps: NjAdapterDeps = {
      sources: () => Promise.resolve([clearedSource()]),
      classifier,
    };
    const adapter = makeNjElecAdapter(deps);
    const ctx = runCtx(fetcher);

    const filers = await collect(adapter.filers(ctx));
    expect(filers.map((f) => f.filerId)).toEqual([
      'A19:2019:HARBOR.MORGAN',
      'GOVSW:2019:SHORE.CASEY',
    ]);

    const window2019: StateWindow = {
      rule: 'latest_campaign',
      cycle: 2019,
      from: '2018-01-01',
      to: '2019-12-31',
      chamber: null,
      filerIds: ['A19:2019:HARBOR.MORGAN', 'GOVSW:2019:SHORE.CASEY'],
    };
    const rows = await collect(adapter.contributions(ctx, window2019));
    // Reuses cached single-pass index for subsequent window reads.
    expect(await collect(adapter.contributions(ctx, { ...window2019, cycle: 2018 }))).toEqual([]);
    // 2 entity URL+blob pairs (2018 empty, 2019 active Gov+Asm) + 2 contrib URL+blob pairs = 8 calls.
    expect(fetcher.calls.length).toBe(8);

    const byFiler = (id: string): StateContributionRow[] => rows.filter((r) => r.filerId === id);
    expect(byFiler('A19:2019:HARBOR.MORGAN')).toEqual([
      {
        filerId: 'A19:2019:HARBOR.MORGAN',
        reportId: 'election 2019',
        date: '2019-06-10',
        amountCents: 50_000,
        contributorClass: 'TRADE ASSOCIATION PAC',
        organisationName: 'Garden State Builders Association',
        industryKey: 'construction',
        contributorsCapped: null,
      },
      {
        filerId: 'A19:2019:HARBOR.MORGAN',
        reportId: 'election 2019',
        date: '2019-06-15',
        amountCents: 25_000,
        contributorClass: 'POLITICAL PARTY CMTE',
        organisationName: 'Shore County Democratic Committee',
        industryKey: null,
        contributorsCapped: null,
      },
      {
        filerId: 'A19:2019:HARBOR.MORGAN',
        reportId: 'election 2019',
        date: '2019-06-22',
        amountCents: 15_000,
        contributorClass: 'BUSINESS/CORP',
        organisationName: null,
        industryKey: null,
        contributorsCapped: null,
      },
      {
        filerId: 'A19:2019:HARBOR.MORGAN',
        reportId: 'election 2019',
        date: '2019-06-23',
        amountCents: 20_000,
        contributorClass: 'CANDIDATE COMMITTEE',
        organisationName: null,
        industryKey: null,
        contributorsCapped: null,
      },
      {
        filerId: 'A19:2019:HARBOR.MORGAN',
        reportId: 'election 2019',
        date: '2019-06-21',
        amountCents: 17_500,
        contributorClass: 'INDIVIDUAL',
        organisationName: null,
        industryKey: 'healthcare',
        contributorsCapped: 2,
      },
      {
        filerId: 'A19:2019:HARBOR.MORGAN',
        reportId: 'election 2019',
        date: '2019-06-24',
        amountCents: 2_500,
        contributorClass: 'NOT PROVIDED',
        organisationName: null,
        industryKey: null,
        contributorsCapped: null,
      },
    ]);

    // Early 2018 contribution for the 2019 Governor campaign stays inside the 2019 latest_campaign window.
    expect(byFiler('GOVSW:2019:SHORE.CASEY')).toEqual([
      {
        filerId: 'GOVSW:2019:SHORE.CASEY',
        reportId: 'election 2019',
        date: '2018-11-10',
        amountCents: 100_000,
        contributorClass: 'REGULATED INDUSTRIES PAC',
        organisationName: 'Atlantic Energy PAC',
        industryKey: null,
        contributorsCapped: null,
      },
    ]);

    // Person-shaped names and Candidate Committee names were never sent to the organisation classifier.
    const orgCalls = classifier.texts.filter((c) => c.kind === 'organisation');
    expect(orgCalls.map((c) => c.name)).toEqual([
      'Atlantic Energy PAC',
      'Garden State Builders Association',
      'Shore County Democratic Committee',
    ]);

    const report = adapter.report();
    expect(report.rowsRead).toBe(ASM_2019_ROWS.length + GOV_2019_ROWS.length);
    expect(report.categoryCents).toEqual({ rule: 17_500, model: 0, none: 0 });
    expect(report.rowsDropped).toEqual([
      { reason: 'adjustment', count: 1 },
      { reason: 'entity_unnamed', count: 2 },
      { reason: 'interest', count: 1 },
      { reason: 'loan', count: 1 },
      { reason: 'public_funds', count: 1 },
      { reason: 'transfer', count: 1 },
    ]);
    expect(report.datasets[NJ_DATASET_ID]).toEqual({
      edition: TODAY,
      downloaded_on: TODAY,
      source_url: NJ_SEARCH_PAGE,
    });
  });

  it('proposes office-checked links for legislative and statewide filers under latest_campaign', async () => {
    const adapter = makeNjElecAdapter({ sources: () => Promise.resolve([clearedSource()]) });
    const filers = await collect(adapter.filers(runCtx(makeFetcher(defaultHandler()))));
    const persons: StatePerson[] = [
      {
        personKey: 'openstates:nj-asm-19',
        role: 'officeholder',
        name: 'Morgan Harbor',
        firstName: 'Morgan',
        lastName: 'Harbor',
        officeKey: 'nj-house-district-19',
        chamber: 'house',
        district: 19,
        raceKey: null,
        electionKey: null,
        electionYear: null,
      },
      {
        personKey: 'openstates:nj-gov',
        role: 'officeholder',
        name: 'Casey Shore',
        firstName: 'Casey',
        lastName: 'Shore',
        officeKey: 'nj-governor',
        chamber: null,
        district: null,
        officeTypeId: 'governor',
        raceKey: null,
        electionKey: null,
        electionYear: null,
      },
    ];
    const { proposals } = proposeLinks({
      persons,
      filers,
      profile: njElecProfile,
      rule: 'latest_campaign',
      today: TODAY,
      pairs: new Set(),
    });
    expect(
      proposals.some(
        (p) =>
          p.personKey === 'openstates:nj-asm-19' &&
          p.outcome === 'proposed' &&
          p.tier === 'chamber_district_family' &&
          p.cycle === 2019,
      ),
    ).toBe(true);
    expect(
      proposals.some(
        (p) =>
          p.personKey === 'openstates:nj-gov' &&
          p.outcome === 'proposed' &&
          p.tier === 'office_full_name' &&
          p.cycle === 2019,
      ),
    ).toBe(true);
  });

  it('handles clearance failures, refusals, host mismatch, schema changes, export errors, and unsupported windows', async () => {
    const ctx = runCtx(makeFetcher(defaultHandler()));
    await expect(
      collect(makeNjElecAdapter({ sources: () => Promise.resolve([]) }).filers(ctx)),
    ).rejects.toThrow(NjSourceNotCleared);
    await expect(
      collect(
        makeNjElecAdapter({
          sources: () => Promise.resolve([{ ...clearedSource(), link_only: true }]),
        }).filers(ctx),
      ),
    ).rejects.toThrow(NjSourceNotCleared);

    const challenged = makeFetcher(() => ({ kind: 'challenge', status: 403 }));
    await expect(
      collect(
        makeNjElecAdapter({ sources: () => Promise.resolve([clearedSource()]) }).filers(
          runCtx(challenged),
        ),
      ),
    ).rejects.toThrow(NjSourceRefused);

    const badHost = makeFetcher(() => Buffer.from(JSON.stringify('https://evil.example/data.csv')));
    await expect(
      collect(
        makeNjElecAdapter({ sources: () => Promise.resolve([clearedSource()]) }).filers(
          runCtx(badHost),
        ),
      ),
    ).rejects.toThrow(NjFieldsChanged);

    const badCsv = Buffer.from('IsIndividual,FirstName\r\nY,Example\r\n');
    await expect(
      collect(
        makeNjElecAdapter({ sources: () => Promise.resolve([clearedSource()]) }).filers(
          runCtx(makeFetcher(defaultHandler(badCsv))),
        ),
      ),
    ).rejects.toThrow(NjFieldsChanged);

    await expect(
      collect(
        makeNjElecAdapter({ sources: () => Promise.resolve([clearedSource()]) }).filers(
          runCtx(makeFetcher(defaultHandler(Buffer.alloc(0)))),
        ),
      ),
    ).rejects.toThrow(NjFieldsChanged);

    const errFetcher = makeFetcher(() => ({ kind: 'error', status: null, reason: 'timeout' }));
    await expect(
      collect(
        makeNjElecAdapter({ sources: () => Promise.resolve([clearedSource()]) }).filers(
          runCtx(errFetcher),
        ),
      ),
    ).rejects.toThrow(NjExportFailed);

    const adapter = njElecEntry.create(recordingClassifier());
    await expect(
      collect(
        adapter.contributions(ctx, {
          rule: 'two_year_dated',
          cycle: 2020,
          from: '2019-01-01',
          to: '2020-12-31',
          chamber: null,
          filerIds: ['A19:2019:HARBOR.MORGAN'],
        }),
      ),
    ).rejects.toThrow(NjElecError);

    expect(NJ_CONTRIBUTION_COLUMNS.length).toBeGreaterThan(0);
    expect(NJ_TEXT_COLUMNS.employer).toBe('EmpName');
    expect(NJ_COUNT_COLUMNS.first).toBe('FirstName');
  });
});
