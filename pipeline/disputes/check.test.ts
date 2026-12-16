import { describe, expect, it } from 'vitest';
import {
  RecordOverrideExportRowSchema,
  RecordReportExportRowSchema,
} from '@citizenrun/shared/kinds';
import type { RecordOverrideExportRow, RecordReportExportRow } from '@citizenrun/shared/kinds';
import type { FundingFiles } from '../lib/data-files-funding.ts';
import {
  exportRows,
  fixtureRows,
  fundingFiles,
  ndjsonGz,
  passRows,
  writeStageOutput,
} from '../money/bundle-testing.ts';
import type { MoneyRows } from '../money/bundle-rows.ts';
import { citedFileNumbers, moneyFilingsFrom } from '../money/bundle-write.ts';
import { MAPPING, builtFiling, rawContext } from '../money/raw-testing.ts';
import { FilingFactSchema } from '../money/types.ts';
import {
  f3xLine,
  fecLine,
  filingBytes,
  hdrLine,
} from '../sources/fec-raw/__fixtures__/zz-build-filing.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import type { MemoryBucket } from '../testing/memory-bucket.ts';
import { checkReport, citedFiling, isStateTarget, officialValueOf } from './check.ts';
import {
  DisputeChecksSchema,
  overrideResolution,
  reportResolution,
  runDisputeLoop,
} from './resolutions.ts';

const NOW = '2026-12-04T12:00:00.000Z';
const FACTS = fixtureRows('pass', 'filing_facts').map((row) => FilingFactSchema.parse(row));
const R1 = 'fec:2026:C99999201:C99999101:direct';

function build(): MoneyRows {
  const rows = passRows();
  return {
    ...rows,
    money_filings: moneyFilingsFrom(
      FACTS,
      citedFileNumbers({ receipts: rows.money_receipts, filers: rows.money_filers }),
      NOW,
    ),
  };
}

function report(n: number): RecordReportExportRow {
  const row = exportRows('record-reports').find((r) =>
    String(r.report_id).endsWith(String(n).padStart(12, '0')),
  );
  return RecordReportExportRowSchema.parse(row);
}

function override(n: number): RecordOverrideExportRow {
  const row = exportRows('record-overrides').find((r) =>
    String(r.override_id).endsWith(String(n).padStart(12, '0')),
  );
  return RecordOverrideExportRowSchema.parse(row);
}

/** C99999101's filing 1000001 as the FEC posted it: $4,000 and $2,000 to the campaign. */
const FILING_1000001 = builtFiling({
  committee: 'C99999101',
  from: '20260701',
  through: '20260930',
  line23: '6000.00',
  rows: [
    { amount: '4000.00', date: '20260801', recipient: 'C99999201' },
    { amount: '2000.00', date: '20260815', recipient: 'C99999201' },
  ],
});

/** A spender's filing 1000004 with an independent expenditure against the fixture candidate. */
const FILING_1000004 = filingBytes([
  hdrLine(),
  f3xLine(MAPPING, {
    filer_committee_id_number: 'C99999104',
    coverage_from_date: '20260701',
    coverage_through_date: '20260930',
    col_a_independent_expenditures: '3000.00',
  }),
  fecLine(MAPPING, 'SE', {
    filer_committee_id_number: 'C99999104',
    expenditure_amount: '3000.00',
    disbursement_date: '20260910',
    candidate_id_number: 'H6ZZ01001',
    support_oppose_code: 'O',
    election_code: 'G2026',
    transaction_id_number: 'FIXTURE-SE1',
  }),
]);

const PAGE_WITH_QUOTE =
  '<html><body><p>Fixture Action PAC is the political committee of Fixture Organisation.</p></body></html>';
const PAGE_WITHOUT_QUOTE = '<html><body><p>Fixture Organisation news.</p></body></html>';

async function context(
  bucket: MemoryBucket,
  opts: { page?: string; posted?: Map<number, Uint8Array> } = {},
) {
  return rawContext(bucket, opts.posted ?? new Map(), {
    other: (url) =>
      url.hostname === 'fixture-organisation.example' && opts.page !== undefined
        ? { status: 200, headers: { 'content-type': 'text/html' }, body: opts.page }
        : null,
  });
}

const FILES: FundingFiles = fundingFiles();

describe('citedFiling', () => {
  it('reads the committee and file number of a report view and the file number of a posted file', () => {
    expect(citedFiling('https://docquery.fec.gov/cgi-bin/forms/C99999101/1000001/')).toEqual({
      committeeId: 'C99999101',
      fileNumber: 1000001,
    });
    expect(citedFiling('https://docquery.fec.gov/dcdev/posted/1000002.fec')).toEqual({
      committeeId: null,
      fileNumber: 1000002,
    });
    expect(citedFiling('https://www.fec.gov/data/committee/C99999201/')).toBeNull();
    expect(citedFiling('https://example.org/cgi-bin/forms/C99999101/1000001/')).toBeNull();
  });
});

describe('checkReport', () => {
  it('a report citing a page on an unlisted host is host_not_allowed and nothing is fetched', async () => {
    const bucket = createMemoryBucket();
    const { ctx, requests } = await context(bucket);
    const check = await checkReport(ctx, report(2), build(), null, FILES);
    expect(check.sourceCheck).toBe('host_not_allowed');
    expect(requests()).toEqual([]);
  });

  it('a money_row report citing a docquery report view reads the posted file, never the view', async () => {
    const bucket = createMemoryBucket();
    const { ctx, requests } = await context(bucket, {
      posted: new Map([[1000001, FILING_1000001]]),
    });
    await checkReport(ctx, report(1), build(), null, FILES);
    const urls = requests();
    expect(urls.filter((url) => !url.endsWith('/robots.txt'))).toEqual([
      'https://docquery.fec.gov/dcdev/posted/1000001.fec',
    ]);
    expect(urls.some((url) => url.includes('cgi-bin'))).toBe(false);
    expect(bucket.keys().filter((key) => key.startsWith('raw/'))).toEqual([]);
  });

  it('a money_row report whose filing shows a different amount is source_differs with official value; fixed when this build carries it; not_supported when it does not', async () => {
    const bucket = createMemoryBucket();
    const { ctx } = await context(bucket, { posted: new Map([[1000001, FILING_1000001]]) });
    const rows = build();
    const check = await checkReport(ctx, report(1), rows, null, FILES);
    expect(check).toMatchObject({
      sourceCheck: 'source_differs',
      officialValue: { amount_net_cents: 600_000, count: 2 },
    });
    expect(reportResolution(check, report(1), rows)).toMatchObject({
      result: 'not_supported',
      source_check: 'source_differs',
      official_value: { amount_net_cents: 600_000, count: 2 },
    });
    const corrected = build();
    const row = corrected.money_receipts.find((r) => r.source_key === R1);
    if (row === undefined) throw new Error('fixture row');
    Object.assign(row, { amount_net_cents: 600_000, gross_cents: 600_000 });
    expect(reportResolution(check, report(1), corrected)).toMatchObject({ result: 'fixed' });
  });

  it('a filing that matches the row is supported', async () => {
    const bucket = createMemoryBucket();
    const same = builtFiling({
      committee: 'C99999101',
      from: '20260701',
      through: '20260930',
      line23: '5000.00',
      rows: [
        { amount: '3000.00', date: '20260801', recipient: 'C99999201' },
        { amount: '2000.00', date: '20260815', recipient: 'C99999201' },
      ],
    });
    const { ctx } = await context(bucket, { posted: new Map([[1000001, same]]) });
    const check = await checkReport(ctx, report(1), build(), null, FILES);
    expect(check.sourceCheck).toBe('supported');
  });

  it('a funding_none report whose filing shows an SE row the build lacks is source_differs and never fixed', async () => {
    const bucket = createMemoryBucket();
    const { ctx } = await context(bucket, { posted: new Map([[1000004, FILING_1000004]]) });
    const check = await checkReport(ctx, report(3), build(), null, FILES);
    expect(check.sourceCheck).toBe('source_differs');
    expect(check.officialValue).toBeNull();
    const resolution = reportResolution(check, report(3), build());
    expect(resolution).toMatchObject({ result: 'not_supported', official_value: null });
  });

  it('a finance_link report with no P, A, D or J link in ccl is source_differs and never fixed', async () => {
    const bucket = createMemoryBucket();
    const ccl = (designation: string) => ({
      cycle: 2026,
      candidateId: 'H6ZZ01001',
      candidateElectionYear: 2026,
      fecElectionYear: 2026,
      committeeId: 'C99999201',
      committeeType: 'H',
      designation,
      linkageId: '1',
    });
    const cn = (principalCommitteeId: string | null) => ({
      cycle: 2026,
      candidateId: 'H6ZZ01001',
      name: 'FIXTURE, CANDIDATE',
      electionYear: 2026,
      officeState: 'ZZ',
      office: 'H',
      district: '01',
      incumbentChallenger: 'I',
      status: 'C',
      principalCommitteeId,
    });
    await writeStageOutput(bucket, 's07-money-bulk', {
      fec_ccl_2026: [ccl('U')],
      fec_cn_2026: [cn(null)],
    });
    const { ctx, requests } = await context(bucket);
    const check = await checkReport(ctx, report(4), build(), null, FILES);
    expect(check.sourceCheck).toBe('source_differs');
    expect(reportResolution(check, report(4), build()).result).toBe('not_supported');
    expect(requests()).toEqual([]);
    await writeStageOutput(bucket, 's07-money-bulk', {
      fec_ccl_2026: [ccl('P')],
      fec_cn_2026: [cn(null)],
    });
    expect((await checkReport(ctx, report(4), build(), null, FILES)).sourceCheck).toBe(
      'not_supported',
    );
    // The candidate's cn row naming the committee as its principal committee is a P link too.
    await writeStageOutput(bucket, 's07-money-bulk', {
      fec_ccl_2026: [ccl('U')],
      fec_cn_2026: [cn('C99999201')],
    });
    expect((await checkReport(ctx, report(4), build(), null, FILES)).sourceCheck).toBe(
      'not_supported',
    );
    // Without the period's cn rows the check cannot say no link exists.
    await writeStageOutput(bucket, 's07-money-bulk', { fec_ccl_2026: [ccl('U')] });
    expect((await checkReport(ctx, report(4), build(), null, FILES)).sourceCheck).toBe(
      'unreachable',
    );
  });

  it('an own-words entity link whose quote is no longer on the page is source_differs', async () => {
    const gone = createMemoryBucket();
    const missing = await context(gone, { page: PAGE_WITHOUT_QUOTE });
    expect((await checkReport(missing.ctx, report(5), build(), null, FILES)).sourceCheck).toBe(
      'source_differs',
    );
    const kept = createMemoryBucket();
    const present = await context(kept, { page: PAGE_WITH_QUOTE });
    const check = await checkReport(present.ctx, report(5), build(), null, FILES);
    expect(check.sourceCheck).toBe('not_supported');
    expect(reportResolution(check, report(5), build()).result).toBe('not_supported');
  });

  it('an unreachable source gives unreachable', async () => {
    const bucket = createMemoryBucket();
    const { ctx } = await context(bucket);
    expect((await checkReport(ctx, report(6), build(), null, FILES)).sourceCheck).toBe(
      'unreachable',
    );
    const page = await context(createMemoryBucket());
    expect((await checkReport(page.ctx, report(5), build(), null, FILES)).sourceCheck).toBe(
      'unreachable',
    );
  });
});

describe('officialValueOf', () => {
  it('nets voids and refunds and counts the earmarked rows net of voids', () => {
    const rows = [
      {
        type: 'SB23',
        memo: false,
        cents: 10_000,
        recipientCommitteeId: 'C99999201',
        earmarkText: true,
      },
      {
        type: 'SB23',
        memo: false,
        cents: 20_000,
        recipientCommitteeId: 'C99999201',
        earmarkText: true,
      },
      {
        type: 'SB23',
        memo: false,
        cents: -10_000,
        recipientCommitteeId: 'C99999201',
        earmarkText: true,
      },
      {
        type: 'SB23',
        memo: true,
        cents: 99_999,
        recipientCommitteeId: 'C99999201',
        earmarkText: true,
      },
      {
        type: 'SB23',
        memo: false,
        cents: 5_000,
        recipientCommitteeId: 'C99999201',
        earmarkText: false,
      },
      { type: 'SA16', memo: false, cents: 2_500, refundingCommitteeId: 'C99999201' },
    ] as unknown as Parameters<typeof officialValueOf>[1];
    const row = {
      channel: 'earmarked_through',
      recipientCommitteeId: 'C99999201',
      candidateId: null,
    };
    expect(officialValueOf(row, rows, 'contributions')).toEqual({
      amount_net_cents: 17_500,
      count: 1,
    });
    expect(officialValueOf(row, rows, 'none')).toEqual({ amount_net_cents: 17_500, count: null });
    expect(officialValueOf({ ...row, channel: 'via_jfc' }, rows, 'none')).toBeNull();
  });
});

describe('overrideResolution', () => {
  const created = '2026-12-01T10:00:00.000Z';

  it('an override present only in the bucket export is resolved bucket', () => {
    for (const n of [101, 102, 103, 104, 105]) {
      expect(overrideResolution(override(n), FILES).source).toBe('bucket');
    }
  });

  it('the same money_row correction committed to row-corrections.yaml is resolved repository, and an older entry is not', () => {
    const entry = {
      row: R1,
      action: 'set' as const,
      fields: {
        gross_cents: 600_000,
        voids_cents: 0,
        refunds_cents: 0,
        refund_source: null,
        count: 2,
        count_kind: 'contributions' as const,
      },
      source_url: 'https://docquery.fec.gov/cgi-bin/forms/C99999101/1000001/',
      report_id: null,
      override_id: null,
      decided_on: created.slice(0, 10),
    };
    const files = fundingFiles({ rowCorrections: [entry] });
    expect(overrideResolution(override(101), files)).toMatchObject({
      source: 'repository',
      source_key: override(101).override_id,
      target_type: 'money_row',
    });
    const older = fundingFiles({ rowCorrections: [{ ...entry, decided_on: '2026-11-30' }] });
    expect(overrideResolution(override(101), older).source).toBe('bucket');
  });

  it('a finance_link override resolves repository through a links.yaml no_link entry', () => {
    const files = fundingFiles({
      links: [
        {
          person: 'bioguide:Z000001',
          scope: 'federal',
          decision: 'no_link',
          cycle: 2024,
          fec_candidate_id: null,
          fec_committee_id: 'C99999201',
          state_filer_id: null,
          link_kind: 'campaign',
          decided_on: '2026-12-02',
        },
      ],
    });
    expect(overrideResolution(override(102), files).source).toBe('repository');
  });

  it('a funding_none override resolves repository through row-corrections.yaml or links.yaml', () => {
    const rows = build();
    const correction = fundingFiles({
      rowCorrections: [
        {
          row: R1,
          action: 'withdraw',
          fields: null,
          source_url: 'https://docquery.fec.gov/cgi-bin/forms/C99999101/1000001/',
          report_id: null,
          override_id: null,
          decided_on: '2026-12-02',
        },
      ],
    });
    expect(overrideResolution(override(103), correction, rows.finance_filer_links).source).toBe(
      'repository',
    );
    expect(overrideResolution(override(103), correction, []).source).toBe('bucket');
    const link = fundingFiles({
      links: [
        {
          person: 'bioguide:Z000001',
          scope: 'federal',
          decision: 'unregistered',
          cycle: 2026,
          fec_candidate_id: null,
          fec_committee_id: null,
          state_filer_id: null,
          link_kind: null,
          decided_on: '2026-12-02',
        },
      ],
    });
    expect(overrideResolution(override(103), link).source).toBe('repository');
  });

  it('an entity_link override resolves repository through groups.yaml excluded_facts', () => {
    const files = fundingFiles({
      groups: [
        {
          group: 'group:fixture-organisation',
          name: 'Fixture Organisation',
          decided_on: '2026-12-02',
          members: [
            {
              entity: 'fec:C99999101',
              evidence: 'connected_org',
              cycle: null,
              source_url: 'https://www.fec.gov/data/committee/C99999101/',
              quote: null,
              quote_url: null,
              read_on: null,
              saved_copy_sha256: null,
            },
          ],
          excluded_facts: ['fec:C99999101|own_words|org:fixture-organisation|'],
        },
      ],
    });
    expect(overrideResolution(override(104), files).source).toBe('repository');
  });
});

describe('state targets', () => {
  const ZZ_PERSON = 'openstates:ocd-person/zz-fixture-0001';
  const stateReport = (n: number, targetType: string, targetKey: string): RecordReportExportRow =>
    RecordReportExportRowSchema.parse({
      ...report(1),
      report_id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
      target_type: targetType,
      target_key: targetKey,
      source_url: 'https://fixture.example/report/R100-3',
    });
  const STATE_REPORTS = [
    stateReport(
      901,
      'money_row',
      'ZZ:2026:ZZ-F-100:state:ZZ:fixture-builders-association:state_direct',
    ),
    stateReport(902, 'finance_link', `${ZZ_PERSON}|ZZ:ZZ-F-100|2026`),
    stateReport(903, 'funding_none', `${ZZ_PERSON}|ZZ|2026|no_committee_money`),
  ];

  it('a money_row report on a state key, a finance_link report on a state link and a funding_none report on a state scope are counted state_target_unchecked and never fetched', async () => {
    const bucket = createMemoryBucket();
    const { ctx, requests } = await context(bucket, {
      posted: new Map([[1000001, FILING_1000001]]),
    });
    await bucket.putBytes(
      'record-reports/2026-12-02/export-1.ndjson.gz',
      ndjsonGz([...STATE_REPORTS, report(1)]),
      'application/gzip',
    );
    const outcome = await runDisputeLoop(ctx, build(), null, FILES);
    expect(outcome.counts['state_target_unchecked']).toBe(3);
    // Only the federal report is checked and resolved, as before.
    expect(outcome.reportResolutions.map((r) => r.report_id)).toEqual([report(1).report_id]);
    expect(outcome.reportResolutions[0]).toMatchObject({ source_check: 'source_differs' });
    expect(outcome.counts['checked']).toBe(1);
    expect(requests().filter((url) => url.includes('fixture.example'))).toEqual([]);
    expect(requests().filter((url) => !url.endsWith('/robots.txt'))).toEqual([
      'https://docquery.fec.gov/dcdev/posted/1000001.fec',
    ]);
    const kept = await bucket.getJson(
      'pipeline-state/funding/dispute-checks.json',
      DisputeChecksSchema,
    );
    expect(Object.keys(kept ?? {})).toEqual([report(1).report_id]);
  });

  it('isStateTarget tells state targets from federal ones, and checkReport fetches nothing for one', async () => {
    expect(STATE_REPORTS.map(isStateTarget)).toEqual([true, true, true]);
    expect([report(1), report(3), report(4)].map(isStateTarget)).toEqual([false, false, false]);
    const bucket = createMemoryBucket();
    const { ctx, requests } = await context(bucket);
    for (const stateTarget of STATE_REPORTS) {
      const check = await checkReport(ctx, stateTarget, build(), null, FILES);
      expect(check.sourceCheck).toBe('not_supported');
    }
    expect(requests()).toEqual([]);
  });

  it('a finance_link override on a state link resolves repository through a links.yaml no_link entry of its scope and state filer', () => {
    const stateOverride = RecordOverrideExportRowSchema.parse({
      ...override(102),
      target_key: `${ZZ_PERSON}|ZZ:ZZ-F-100|2026`,
    });
    const entry = {
      person: ZZ_PERSON,
      scope: 'ZZ',
      decision: 'no_link' as const,
      cycle: 2026,
      fec_candidate_id: null,
      fec_committee_id: null,
      state_filer_id: 'ZZ-F-100',
      link_kind: 'campaign' as const,
      decided_on: '2026-12-02',
    };
    expect(overrideResolution(stateOverride, fundingFiles({ links: [entry] })).source).toBe(
      'repository',
    );
    expect(
      overrideResolution(stateOverride, fundingFiles({ links: [{ ...entry, scope: 'LA' }] }))
        .source,
    ).toBe('bucket');
    expect(
      overrideResolution(
        stateOverride,
        fundingFiles({ links: [{ ...entry, state_filer_id: 'ZZ-F-200' }] }),
      ).source,
    ).toBe('bucket');
  });
});
