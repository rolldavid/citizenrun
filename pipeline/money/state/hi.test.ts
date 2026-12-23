// Hawaii Campaign Spending Commission (`hi-csc`) adapter tests on synthetic fixtures only.
// Verifies Socrata metadata checks, SoQL queries, pagination, filer discovery, monetary and
// in-kind receipts, person-name and personal-data guards, transfer/refund drops, transaction-ID
// deduplication, expenditure purpose/payee handling, and negative purpose group withholding.
import { Readable } from 'node:stream';
import { looksPersonal } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type {
  FetchRequest,
  FetchResult,
  Fetcher,
  StreamMeta,
  StreamResult,
} from '../../lib/fetch/types.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  HI_CF_DATASET_ID,
  HI_CF_ID,
  HI_CSC_CONTRIBUTIONS,
  HI_CSC_EXPENDITURES,
  HI_CSC_METADATA,
  HI_EXPENDITURES_DATASET_ID,
  HI_EXPENDITURES_ID,
  HI_PAYEE_ENTITY_CLASSES,
  HI_PURPOSE_CLASSES,
  HI_REQUIRED_COLUMNS,
  HI_VENDOR_TYPE_CODES,
  HiCscError,
  HiCscFieldsChanged,
  cleanCandidateName,
  createHiCscAdapter,
  hiCscEntry,
  hiCscProfile,
  hiLocalOfficeOf,
  parseExpenditureRows,
  parseFilerRows,
  parseNamedRows,
  parseSumRows,
  windowDates,
} from '../../sources/states/hi-csc.ts';
import type { HiDatasetId, HiRecordedFields } from '../../sources/states/hi-csc.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { recordingClassifier } from './__fixtures__/zz-recording-classifier.ts';
import { stateAdapterFor } from './adapters.ts';
import { jurisdictionKeyOf, seatLabelKey } from './local.ts';
import type { JurisdictionName } from './local.ts';
import { NO_PURPOSE_MAP, buildStateSpendingLines } from './spending.ts';
import type { StateWindow } from './types.ts';

const NOW = new Date('2026-12-23T12:00:00.000Z');
const TODAY = '2026-12-23';

const HI_CF_ALL_COLUMNS = [
  'candidate_name',
  'contributor_type',
  'contributor_name',
  'date',
  'amount',
  'aggregate',
  'employer',
  'occupation',
  'street_address_1',
  'street_address_2',
  'city',
  'state',
  'zip_code',
  'non_resident_yes_or_no_',
  'non_monetary_yes_or_no',
  'non_monetary_category',
  'non_monetary_description',
  'office',
  'district',
  'county',
  'party',
  'reg_no',
  'election_period',
  'mapping_address',
  'inoutstate',
  'range',
] as const;

const HI_EXP_ALL_COLUMNS = [
  'candidate_name',
  'vendor_type',
  'vendor_name',
  'date',
  'amount',
  'authorized_use',
  'expenditure_category',
  'purpose_of_expenditure',
  'address_1',
  'address_2',
  'city',
  'state',
  'zip_code',
  'office',
  'district',
  'county',
  'party',
  'reg_no',
  'election_period',
  'location_1',
  'inoutstate',
] as const;

/** Personal address and location columns that must never appear in any SoQL request. */
const NEVER_REQUESTED_COLUMNS = [
  'street_address_1',
  'street_address_2',
  'city',
  'state',
  'mapping_address',
  'address_1',
  'address_2',
  'location_1',
] as const;

const RECORDED_FIELDS: HiRecordedFields = {
  [HI_CF_ID]: HI_CF_ALL_COLUMNS,
  [HI_EXPENDITURES_ID]: HI_EXP_ALL_COLUMNS,
};

const HI_JURISDICTIONS: readonly JurisdictionName[] = [
  { source_key: 'census:183701', name: 'Urban Honolulu CDP', kind: 'city' },
  { source_key: 'census:184856', name: 'Hawaii County', kind: 'county' },
  { source_key: 'census:189877', name: 'Maui County', kind: 'county' },
  { source_key: 'census:162013', name: 'Kauai County', kind: 'county' },
];

type Answer = { body: string; lastModified?: string | null };
type Route = (url: URL) => Answer | null;

function fakeFetcher(routes: readonly Route[]): Fetcher & { readonly urls: string[] } {
  const urls: string[] = [];
  return {
    urls,
    fetch(): Promise<FetchResult> {
      return Promise.reject(new Error('unexpected fetch() call'));
    },
    download(): Promise<FetchResult> {
      return Promise.reject(new Error('unexpected download() call'));
    },
    async stream(
      req: FetchRequest,
      consume: (body: Readable, meta: StreamMeta) => Promise<'done' | 'abort'>,
    ): Promise<StreamResult> {
      urls.push(req.url);
      const url = new URL(req.url);
      const answer = routes
        .map((route) => route(url))
        .find((found): found is Answer => found !== null);
      if (answer === undefined) {
        throw new Error(`unhandled URL: ${req.url}`);
      }
      const bytes = Buffer.from(answer.body, 'utf8');
      const verdict = await consume(Readable.from([bytes]), {
        status: 200,
        contentType: 'application/json',
        etag: null,
        lastModified: answer.lastModified ?? 'Wed, 23 Dec 2026 08:00:00 GMT',
        contentRange: null,
        contentLength: bytes.length,
      });
      return {
        kind: 'streamed',
        finalUrl: req.url,
        status: 200,
        bytes: bytes.length,
        aborted: verdict === 'abort',
      };
    },
  };
}

function metadataRoute(overrides: Partial<Record<HiDatasetId, readonly string[]>> = {}): Route {
  return (url) => {
    if (url.href === HI_CSC_METADATA(HI_CF_ID)) {
      const cols = overrides[HI_CF_ID] ?? HI_CF_ALL_COLUMNS;
      return { body: JSON.stringify({ columns: cols.map((fieldName) => ({ fieldName })) }) };
    }
    if (url.href === HI_CSC_METADATA(HI_EXPENDITURES_ID)) {
      const cols = overrides[HI_EXPENDITURES_ID] ?? HI_EXP_ALL_COLUMNS;
      return { body: JSON.stringify({ columns: cols.map((fieldName) => ({ fieldName })) }) };
    }
    return null;
  };
}

function makeCtx(fetcher: Fetcher): RunContext {
  return fixtureContext({ now: NOW, bucket: createMemoryBucket(), fetcher });
}

describe('Hawaii Campaign Spending Commission adapter (hi-csc)', () => {
  it('registers HI in the adapter registry with expected profile metadata', () => {
    expect(stateAdapterFor('HI')).toBe(hiCscEntry);
    expect(hiCscEntry.id).toBe('hi-csc');
    expect(hiCscEntry.state).toBe('HI');
    expect(hiCscProfile.nameFormat).toBe('last_first');
    expect(hiCscProfile.termYears).toBeNull();
    expect(hiCscProfile.reportUrl('2026', 'CC10001')).toBeNull();
    expect(hiCscProfile.datasets).toEqual([HI_CF_DATASET_ID, HI_EXPENDITURES_DATASET_ID]);

    expect(hiCscProfile.chamberOf('House')).toBe('house');
    expect(hiCscProfile.chamberOf('Senate')).toBe('senate');
    expect(hiCscProfile.chamberOf('Governor')).toBeNull();

    expect(hiCscProfile.statewideOfficeOf?.('Governor')).toBe('governor');
    expect(hiCscProfile.statewideOfficeOf?.('Lt. Governor')).toBe('statewide-executive-other');
    expect(hiCscProfile.statewideOfficeOf?.('OHA')).toBe('statewide-executive-other');
    expect(hiCscProfile.statewideOfficeOf?.('House')).toBeNull();

    expect(Object.keys(HI_PURPOSE_CLASSES).length).toBe(28);
    expect(Object.keys(HI_PAYEE_ENTITY_CLASSES).length).toBe(6);
    for (const code of Object.values(HI_VENDOR_TYPE_CODES)) {
      expect(code).toMatch(/^[A-Za-z0-9._-]{1,32}$/);
    }
  });

  it('resolves Hawaii local offices and Honolulu Roman council districts to pilot jurisdictions', () => {
    const honoluluMayor = hiLocalOfficeOf('Mayor', 'Honolulu');
    expect(honoluluMayor).toEqual({
      officeTypeId: 'mayor',
      jurisdictionName: 'Urban Honolulu CDP',
      district: null,
    });
    expect(jurisdictionKeyOf(honoluluMayor?.jurisdictionName ?? null, HI_JURISDICTIONS)).toBe(
      'census:183701',
    );

    const honoluluCouncil = hiLocalOfficeOf('Honolulu Council', 'Honolulu', '4');
    expect(honoluluCouncil).toEqual({
      officeTypeId: 'city-council',
      jurisdictionName: 'Urban Honolulu CDP',
      district: 'IV',
    });
    expect(seatLabelKey(honoluluCouncil?.district ?? null)).toBe(seatLabelKey('District IV'));

    const hawaiiCouncil = hiLocalOfficeOf('Hawaii Council', 'Hawaii', '07');
    expect(hawaiiCouncil).toEqual({
      officeTypeId: 'county-commission',
      jurisdictionName: 'Hawaii County',
      district: '7',
    });
    expect(jurisdictionKeyOf(hawaiiCouncil?.jurisdictionName ?? null, HI_JURISDICTIONS)).toBe(
      'census:184856',
    );

    expect(hiLocalOfficeOf('Maui Council', 'Maui', 'South Maui')).toEqual({
      officeTypeId: 'county-commission',
      jurisdictionName: 'Maui County',
      district: null,
    });
    expect(hiLocalOfficeOf('Kauai Council', 'Kauai', 'At-Large')).toEqual({
      officeTypeId: 'county-commission',
      jurisdictionName: 'Kauai County',
      district: null,
    });
    expect(hiLocalOfficeOf('Mayor', 'Maui')).toEqual({
      officeTypeId: 'county-executive',
      jurisdictionName: 'Maui County',
      district: null,
    });
    expect(hiLocalOfficeOf('Prosecuting Attorney', 'Kauai')).toEqual({
      officeTypeId: 'district-attorney',
      jurisdictionName: 'Kauai County',
      district: null,
    });
    // Countywide offices filed without a county cannot be placed.
    expect(hiLocalOfficeOf('Mayor', null)).toBeNull();
    expect(hiLocalOfficeOf('Prosecuting Attorney', null)).toBeNull();
  });

  it('caps window dates at today and returns null for windows starting after today', () => {
    const future: StateWindow = {
      rule: 'two_year_dated',
      cycle: 2026,
      chamber: null,
      from: '2025-01-01',
      to: '2026-12-31',
      filerIds: ['CC10001'],
    };
    expect(windowDates(future, TODAY)).toEqual({ from: '2025-01-01', to: TODAY });

    const past: StateWindow = {
      rule: 'two_year_dated',
      cycle: 2024,
      chamber: null,
      from: '2023-01-01',
      to: '2024-12-31',
      filerIds: ['CC10001'],
    };
    expect(windowDates(past, TODAY)).toEqual({ from: '2023-01-01', to: '2024-12-31' });

    const nextCycle: StateWindow = {
      rule: 'two_year_dated',
      cycle: 2028,
      chamber: null,
      from: '2027-01-01',
      to: '2028-12-31',
      filerIds: ['CC10001'],
    };
    expect(windowDates(nextCycle, TODAY)).toBeNull();
  });

  it('parses filers with electionYear null, strips trailing asterisks, and drops uncovered offices', () => {
    expect(cleanCandidateName('Alder, Morgan*')).toBe('Alder, Morgan');
    const parsed = parseFilerRows([
      {
        reg_no: 'CC10001',
        candidate_name: 'Alder, Morgan*',
        office: 'House',
        district: '12',
        county: null,
        row_count: '15',
      },
      {
        reg_no: 'CC10001',
        candidate_name: 'Alder, M.',
        office: 'House',
        district: '12',
        county: null,
        row_count: '2',
      },
      {
        reg_no: 'CC10002',
        candidate_name: 'Banyan, Casey',
        office: 'Honolulu Council',
        district: '3',
        county: 'Honolulu',
        row_count: '8',
      },
      {
        reg_no: 'CC10003',
        candidate_name: 'Cedar, Riley',
        office: 'Governor',
        district: null,
        county: null,
        row_count: '20',
      },
      {
        reg_no: 'CC10004',
        candidate_name: 'Drift, Sam',
        office: 'Mayor',
        district: null,
        county: null,
        row_count: '4',
      },
      {
        reg_no: 'BADID',
        candidate_name: 'Invalid, Row',
        office: 'Senate',
        district: '1',
        county: null,
        row_count: '1',
      },
    ]);

    expect(parsed.filers).toEqual([
      {
        filerId: 'CC10001',
        officeText: 'House',
        district: '12',
        candidateName: 'Alder, Morgan',
        electionYear: null,
      },
      {
        filerId: 'CC10002',
        officeText: 'Honolulu Council',
        district: 'III',
        candidateName: 'Banyan, Casey',
        electionYear: null,
        jurisdictionText: 'Honolulu',
      },
      {
        filerId: 'CC10003',
        officeText: 'Governor',
        district: null,
        candidateName: 'Cedar, Riley',
        electionYear: null,
      },
    ]);
    expect(parsed.dropped).toEqual({ filer_invalid: 1, office_not_covered: 1 });
  });

  it('counts in-kind receipts, drops transfers/refunds/zeros, withholds person-shaped names from the classifier, and dedupes by transaction ID', () => {
    const classifier = recordingClassifier({
      'Koa Builders, LLC': 'construction',
      'Pacific Harbor PAC': 'construction',
    });
    const parsed = parseNamedRows(
      [
        // Monetary org contribution (older version of same tx id)
        {
          ':id': 'row-tx-001',
          reg_no: 'CC10001',
          date: '2026-03-01T00:00:00.000',
          amount: '500.00',
          contributor_type: 'Other Entity',
          contributor_name: 'Koa Builders, LLC',
          non_monetary_yes_or_no: 'N',
        },
        // Updated filing for same transaction ID (should replace older row)
        {
          ':id': 'row-tx-001',
          reg_no: 'CC10001',
          date: '2026-03-05T00:00:00.000',
          amount: '750.00',
          contributor_type: 'Other Entity',
          contributor_name: 'Koa Builders, LLC',
          non_monetary_yes_or_no: 'N',
        },
        // In-kind contribution (must be counted!)
        {
          ':id': 'row-tx-002',
          reg_no: 'CC10001',
          date: '2026-04-10T00:00:00.000',
          amount: '225.50',
          contributor_type: 'Noncandidate Committee',
          contributor_name: 'Pacific Harbor PAC',
          non_monetary_yes_or_no: 'Y',
        },
        // Person-shaped name under Other Entity: withheld and NEVER sent to classifier
        {
          ':id': 'row-tx-003',
          reg_no: 'CC10001',
          date: '2026-04-11T00:00:00.000',
          amount: '100.00',
          contributor_type: 'Other Entity',
          contributor_name: 'Mercer, Jordan',
          non_monetary_yes_or_no: 'N',
        },
        // Personal contact string in name: withheld and NEVER sent to classifier
        {
          ':id': 'row-tx-004',
          reg_no: 'CC10001',
          date: '2026-04-12T00:00:00.000',
          amount: '150.00',
          contributor_type: 'Other Entity',
          contributor_name: 'fixture@example.test',
          non_monetary_yes_or_no: 'N',
        },
        // Committee transfer: dropped and filer withheld
        {
          ':id': 'row-tx-005',
          reg_no: 'CC10002',
          date: '2026-04-12T00:00:00.000',
          amount: '1000.00',
          contributor_type: 'Candidate Committee',
          contributor_name: 'Friends of Fixture',
          non_monetary_yes_or_no: 'N',
        },
        // Refund (negative): dropped
        {
          ':id': 'row-tx-006',
          reg_no: 'CC10001',
          date: '2026-04-13T00:00:00.000',
          amount: '-50.00',
          contributor_type: 'Other Entity',
          contributor_name: 'Koa Builders, LLC',
          non_monetary_yes_or_no: 'N',
        },
        // Zero amount: dropped
        {
          ':id': 'row-tx-007',
          reg_no: 'CC10001',
          date: '2026-04-14T00:00:00.000',
          amount: '0.00',
          contributor_type: 'Political Party',
          contributor_name: 'Fixture State Party',
          non_monetary_yes_or_no: 'N',
        },
        // Unreadable row: dropped and filer withheld
        {
          ':id': 'row-tx-008',
          reg_no: 'CC10003',
          date: 'not-a-date',
          amount: '200.00',
          contributor_type: 'Other Entity',
          contributor_name: 'Island Freight Corp',
          non_monetary_yes_or_no: 'N',
        },
      ],
      { classifier, text: { employer: 'employer', occupation: 'occupation' } },
    );

    expect(parsed.duplicatesRemoved).toBe(1);
    expect(parsed.dropped).toEqual({
      organisation_name_withheld: 2,
      transfer: 1,
      refund: 1,
      zero_amount: 1,
      row_invalid: 1,
    });
    expect([...parsed.withheld].sort()).toEqual(['CC10002', 'CC10003']);

    // Verify latest tx-001 amount (75000), in-kind tx-002 (22550), and withheld org names
    expect(parsed.rows.map((r) => [r.amountCents, r.organisationName, r.industryKey])).toEqual([
      [75000, 'Koa Builders, LLC', 'construction'],
      [22550, 'Pacific Harbor PAC', 'construction'],
      [10000, null, null],
      [15000, null, null],
    ]);

    // Person-shaped and personal-data names must NEVER reach the classifier
    expect(classifier.texts).toEqual([
      { kind: 'organisation', name: 'Koa Builders, LLC', connectedOrg: null },
      { kind: 'organisation', name: 'Koa Builders, LLC', connectedOrg: null },
      { kind: 'organisation', name: 'Pacific Harbor PAC', connectedOrg: null },
    ]);
    for (const row of parsed.rows) {
      if (row.organisationName !== null) {
        expect(looksPersonal(row.organisationName)).toBe(false);
      }
    }
  });

  it('classifies individuals and immediate family without leaking names, and never classifies candidate self-funding', () => {
    const classifier = recordingClassifier({ 'Island Clinic': 'healthcare' });
    const parsed = parseSumRows(
      [
        {
          reg_no: 'CC10001',
          contributor_type: 'Individual',
          contributor_name: 'Quarry, Alex',
          zip_code: '96813',
          employer: 'Island Clinic',
          occupation: 'Nurse',
          amount_sum: '400.00',
          row_count: '2',
          last_date: '2026-05-01T00:00:00.000',
        },
        {
          reg_no: 'CC10001',
          contributor_type: 'Immediate Family',
          contributor_name: 'Quarry, Taylor',
          zip_code: '96813',
          employer: 'Island Clinic',
          occupation: 'Pharmacist',
          amount_sum: '250.00',
          row_count: '1',
          last_date: '2026-05-02T00:00:00.000',
        },
        {
          reg_no: 'CC10001',
          contributor_type: 'Candidate',
          contributor_name: 'Alder, Morgan',
          zip_code: '96814',
          employer: 'Self',
          occupation: 'Candidate',
          amount_sum: '1500.00',
          row_count: '1',
          last_date: '2026-05-03T00:00:00.000',
        },
      ],
      { classifier, text: { employer: 'employer', occupation: 'occupation' } },
    );

    expect(parsed.parts).toHaveLength(3);
    expect(parsed.parts[0]?.classified).toBe(true);
    expect(parsed.parts[1]?.classified).toBe(true);
    expect(parsed.parts[2]?.classified).toBe(false);
    expect(parsed.parts[2]?.category).toEqual({ code: null, method: null });
    expect(classifier.texts).toHaveLength(2);
    expect(classifier.texts).toEqual([
      { kind: 'individual', employer: 'Island Clinic', occupation: 'Nurse' },
      { kind: 'individual', employer: 'Island Clinic', occupation: 'Pharmacist' },
    ]);
  });

  it('preserves negative expenditures so buildStateSpendingLines gives negative purpose groups no lines, and dedupes by transaction ID', () => {
    const parsed = parseExpenditureRows([
      {
        ':id': 'exp-1',
        reg_no: 'CC10001',
        date: '2026-06-01T00:00:00.000',
        amount: '300.00',
        expenditure_category: 'Advertising, Media & Collateral Materials',
        purpose_of_expenditure: 'Radio spot',
        vendor_type: 'Other Entity',
        vendor_name: 'Pacific Media Corp',
        zip_code: '96813',
      },
      // Updated filing for exp-1
      {
        ':id': 'exp-1',
        reg_no: 'CC10001',
        date: '2026-06-02T00:00:00.000',
        amount: '450.00',
        expenditure_category: 'Advertising, Media & Collateral Materials',
        purpose_of_expenditure: 'Radio spot updated',
        vendor_type: 'Other Entity',
        vendor_name: 'Pacific Media Corp',
        zip_code: '96813',
      },
      // Negative purpose group for CC10002 (must yield NO spending lines for CC10002)
      {
        ':id': 'exp-2',
        reg_no: 'CC10002',
        date: '2026-06-03T00:00:00.000',
        amount: '100.00',
        expenditure_category: 'Travel & Lodging',
        purpose_of_expenditure: 'Airfare',
        vendor_type: 'Other Entity',
        vendor_name: 'Island Air Inc',
        zip_code: '96819',
      },
      {
        ':id': 'exp-3',
        reg_no: 'CC10002',
        date: '2026-06-04T00:00:00.000',
        amount: '-250.00',
        expenditure_category: 'Travel & Lodging',
        purpose_of_expenditure: 'Refund credit',
        vendor_type: 'Other Entity',
        vendor_name: 'Island Air Inc',
        zip_code: '96819',
      },
      // Unreadable amount row for CC10003
      {
        ':id': 'exp-4',
        reg_no: 'CC10003',
        date: '2026-06-05T00:00:00.000',
        amount: 'bad-amount',
        expenditure_category: 'Office Supplies',
        purpose_of_expenditure: 'Paper',
        vendor_type: 'Other Entity',
        vendor_name: 'Island Paper Corp',
        zip_code: '96813',
      },
    ]);

    expect(parsed.duplicatesRemoved).toBe(1);
    expect(parsed.dropped).toEqual({ expenditure_unreadable: 1 });

    const window: StateWindow = {
      rule: 'two_year_dated',
      cycle: 2026,
      chamber: null,
      from: '2025-01-01',
      to: '2026-12-31',
      filerIds: ['CC10001', 'CC10002', 'CC10003'],
    };
    const built = buildStateSpendingLines({
      scope: 'HI',
      profile: hiCscProfile,
      stateSiteUrl: 'https://hicscdata.hawaii.gov/',
      reads: [{ window, rows: parsed.expenditures, totals: [] }],
      purposeMap: NO_PURPOSE_MAP,
      now: NOW.toISOString(),
    });

    // CC10001 gets its updated 45000 advertising line + organisation payee; CC10002 is withheld!
    expect(built.lines.map((l) => [l.state_filer_id, l.purpose, l.amount_cents])).toEqual([
      ['CC10001', 'advertising', 45000],
    ]);
    expect(built.payees.map((p) => [p.payee_name, p.amount_cents])).toEqual([
      ['Pacific Media Corp', 45000],
    ]);
    expect(built.report.filers_withheld.negative_group).toBe(1);
    expect(built.report.rows.unreadable).toBe(1);
  });

  it('fails closed with HiCscFieldsChanged when a required metadata column is missing', async () => {
    const missing = HI_CF_ALL_COLUMNS.filter((c) => c !== 'non_monetary_yes_or_no');
    const fetcher = fakeFetcher([metadataRoute({ [HI_CF_ID]: missing })]);
    const adapter = createHiCscAdapter({ recordedFields: RECORDED_FIELDS });

    await expect(adapter.filers(makeCtx(fetcher))[Symbol.asyncIterator]().next()).rejects.toThrow(
      HiCscFieldsChanged,
    );

    expect(HI_REQUIRED_COLUMNS[HI_CF_ID]).toContain('non_monetary_yes_or_no');
  });

  it('rejects unsupported window rules', async () => {
    const fetcher = fakeFetcher([metadataRoute()]);
    const adapter = createHiCscAdapter({ recordedFields: RECORDED_FIELDS });
    const badWindow = {
      rule: 'latest_campaign',
      cycle: 2026,
      from: '2025-01-01',
      to: '2026-12-31',
      filerIds: ['CC10001'],
    } as unknown as StateWindow;

    await expect(
      adapter.contributions(makeCtx(fetcher), badWindow)[Symbol.asyncIterator]().next(),
    ).rejects.toThrow(HiCscError);
  });

  it('streams paginated filers, contributions, and expenditures without requesting personal address columns', async () => {
    const fetcher = fakeFetcher([
      metadataRoute(),
      (url) => {
        if (!url.href.startsWith(HI_CSC_CONTRIBUTIONS)) return null;
        const offset = Number(url.searchParams.get('$offset') ?? '0');
        const group = url.searchParams.get('$group') ?? '';
        const where = url.searchParams.get('$where') ?? '';

        // Filer discovery (paginated across 2 pages with pageRows=2)
        if (group.startsWith('reg_no,candidate_name')) {
          if (offset === 0) {
            return {
              body: JSON.stringify([
                {
                  reg_no: 'CC10001',
                  candidate_name: 'Alder, Morgan',
                  office: 'House',
                  district: '10',
                  county: null,
                  row_count: '5',
                },
                {
                  reg_no: 'CC10002',
                  candidate_name: 'Banyan, Casey',
                  office: 'Honolulu Council',
                  district: '2',
                  county: 'Honolulu',
                  row_count: '3',
                },
              ]),
            };
          }
          return { body: JSON.stringify([]) };
        }

        // Named org query
        if (where.includes("'Other Entity'")) {
          if (offset === 0) {
            return {
              body: JSON.stringify([
                {
                  ':id': 'row-1',
                  reg_no: 'CC10001',
                  date: '2026-02-01T00:00:00.000',
                  amount: '100.00',
                  contributor_type: 'Other Entity',
                  contributor_name: 'Koa Builders, LLC',
                  non_monetary_yes_or_no: 'N',
                },
                {
                  ':id': 'row-2',
                  reg_no: 'CC10001',
                  date: '2026-02-02T00:00:00.000',
                  amount: '200.00',
                  contributor_type: 'Political Party',
                  contributor_name: 'Fixture State Party',
                  non_monetary_yes_or_no: 'Y',
                },
              ]),
            };
          }
          return { body: JSON.stringify([]) };
        }

        // Individual grouped query
        if (where.includes("'Individual'")) {
          return {
            body: JSON.stringify([
              {
                reg_no: 'CC10001',
                contributor_type: 'Individual',
                contributor_name: 'Quarry, Alex',
                zip_code: '96813',
                employer: 'Island Clinic',
                occupation: 'Nurse',
                amount_sum: '300.00',
                row_count: '2',
                last_date: '2026-02-10T00:00:00.000',
              },
            ]),
          };
        }
        return null;
      },
      (url) => {
        if (!url.href.startsWith(HI_CSC_EXPENDITURES)) return null;
        return {
          body: JSON.stringify([
            {
              ':id': 'exp-1',
              reg_no: 'CC10001',
              date: '2026-03-01T00:00:00.000',
              amount: '125.00',
              expenditure_category: 'Printing, Postage, Mailing & Freight',
              purpose_of_expenditure: 'Flyers',
              vendor_type: 'Other Entity',
              vendor_name: 'Aloha Print Corp',
              zip_code: '96813',
            },
          ]),
        };
      },
    ]);

    const classifier = recordingClassifier({ 'Island Clinic': 'healthcare' });
    const adapter = createHiCscAdapter({
      classifier,
      recordedFields: RECORDED_FIELDS,
      pageRows: 2,
    });
    const ctx = makeCtx(fetcher);

    const filers = [];
    for await (const f of adapter.filers(ctx)) filers.push(f);
    expect(filers).toHaveLength(2);

    const window: StateWindow = {
      rule: 'two_year_dated',
      cycle: 2026,
      chamber: null,
      from: '2025-01-01',
      to: '2026-12-31',
      filerIds: ['CC10001'],
    };
    const contributions = [];
    for await (const c of adapter.contributions(ctx, window)) contributions.push(c);
    expect(contributions).toHaveLength(3);
    // Individual sum row carries zero name/employer/occupation text!
    const indRow = contributions.find((c) => c.contributorClass === 'Individual');
    expect(indRow).toEqual({
      filerId: 'CC10001',
      reportId: '2026',
      date: '2026-02-10',
      amountCents: 30000,
      contributorClass: 'Individual',
      organisationName: null,
      industryKey: 'healthcare',
      contributorsCapped: 1,
    });

    const expenditures = [];
    for await (const e of adapter.expenditures?.(ctx, window) ?? []) expenditures.push(e);
    expect(expenditures).toHaveLength(1);
    expect(expenditures[0]?.payeeEntityCode).toBe('OTHER_ENTITY');

    // Verify pagination fired ($offset=2 on full first pages) and zero address columns were requested
    expect(fetcher.urls.some((u) => u.includes('%24offset=2'))).toBe(true);
    for (const reqUrl of fetcher.urls) {
      const select = new URL(reqUrl).searchParams.get('$select') ?? '';
      for (const forbidden of NEVER_REQUESTED_COLUMNS) {
        expect(select, `${reqUrl} requested ${forbidden}`).not.toContain(forbidden);
      }
      // Verify dates were capped at TODAY (2026-12-23), never 2026-12-31
      const where = new URL(reqUrl).searchParams.get('$where') ?? '';
      expect(where).not.toContain('2026-12-31');
    }

    const report = adapter.report();
    expect(report.datasets[HI_CF_DATASET_ID]).toBeDefined();
    expect(report.datasets[HI_EXPENDITURES_DATASET_ID]).toBeDefined();
    expect(report.rowsRead).toBe(6);
    expect(report.categoryCents.rule).toBe(30000);
  });
});
