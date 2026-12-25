import { Readable } from 'node:stream';
import { BMoneyReceiptSchema } from '@citizenrun/shared/kinds';
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { NO_FETCHER, createRunContext, readStageRows } from '../../lib/runner.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import type { MemoryBucket } from '../../testing/memory-bucket.ts';
import { BUILD_ENV } from '../build-testing.ts';
import {
  fakeAdapterData,
  fakeEntries,
  fakeRepo,
  makeFakeEntry,
} from './__fixtures__/fake/zz-fake-adapter.ts';
import { writeFakeNicknames, writeFakeStageInputs } from './__fixtures__/fake/zz-fake-stage.ts';
import {
  STATE_IE_READER_META,
  STATE_IE_SCOPES,
  StateIeRowSchema,
  createIeStreamStats,
  createStateIeSpendingHook,
  parseStateIeRow,
  streamStateIeCsv,
  streamStateIeRecords,
  toStateSpendingRow,
} from './ie-readers.ts';
import type { StateIeRow, StateIeScope } from './ie-readers.ts';
import { runMoneyState } from './run.ts';
import type { StateAdapterEntry, StateWindow } from './types.ts';

async function collectAsync<T>(iterable: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of iterable) {
    out.push(item);
  }
  return out;
}

describe('state independent expenditure readers', () => {
  it('documents official open-data metadata for all nine top reviewed state scopes', () => {
    expect(STATE_IE_SCOPES).toEqual(['WA', 'CA', 'TX', 'VA', 'NC', 'NY', 'MN', 'PA', 'MA']);
    for (const scope of STATE_IE_SCOPES) {
      const meta = STATE_IE_READER_META[scope];
      expect(meta.scope).toBe(scope);
      expect(meta.defaultSourceUrl).toMatch(/^https:\/\//u);
    }
  });

  const sampleCases: readonly {
    readonly scope: StateIeScope;
    readonly raw: Readonly<Record<string, unknown>>;
    readonly expected: Partial<StateIeRow>;
  }[] = [
    {
      scope: 'WA',
      raw: {
        report_number: '110234567',
        report_type: 'Independent Expenditure',
        election_year: '2026',
        sponsor_name: 'EVERGREEN ACTION PAC',
        sponsor_id: 'SP-4410',
        candidate_committee_id: '22884',
        candidate_name: 'JORDAN RIVERA',
        for_or_against: 'For',
        portion_of_amount: '45250.50',
        report_date: '2026-10-12T00:00:00.000',
      },
      expected: {
        scope: 'WA',
        position: 'support',
        election_year: 2026,
        spender_name: 'EVERGREEN ACTION PAC',
        spender_id: 'SP-4410',
        candidate_name: 'JORDAN RIVERA',
        candidate_id: '22884',
        amount_cents: 4_525_050,
        date: '2026-10-12',
        report_id: 'C6-110234567',
        source_url:
          'https://apollo.pdc.wa.gov/public/registrations/campaign-finance-report/110234567',
      },
    },
    {
      scope: 'CA',
      raw: {
        FILING_ID: '2891004',
        AMEND_ID: '1',
        FORM_TYPE: 'F496',
        SUP_OPP_CD: 'O',
        FILER_ID: '1429901',
        FILER_NAML: 'GOLDEN STATE VOTERS IEC',
        CAND_NAMF: 'ELENA',
        CAND_NAML: 'CHEN',
        CAND_ID: '1450011',
        AMOUNT: '125000.00',
        EXP_DATE: '10/18/2026',
        ELECT_DATE: '11/03/2026',
        MEMO_CODE: '',
      },
      expected: {
        scope: 'CA',
        position: 'oppose',
        election_year: 2026,
        spender_name: 'GOLDEN STATE VOTERS IEC',
        spender_id: '1429901',
        candidate_name: 'ELENA CHEN',
        candidate_id: '1450011',
        amount_cents: 12_500_000,
        date: '2026-10-18',
        report_id: '2891004-1',
        source_url: 'https://powersearch.sos.ca.gov/',
      },
    },
    {
      scope: 'NY',
      raw: {
        filing_sched_abbrev: 'F',
        r_amend: 'N',
        e_year: '2026',
        filer_id: '90881',
        filer_name: 'EMPIRE FUTURE IE COMMITTEE',
        cand_name: 'MARCUS PATEL',
        cand_id: '41022',
        support_oppose: 'SUPPORT',
        org_amt: '32500.00',
        sched_date: '2026-10-05',
        trans_number: 'TX-99104',
      },
      expected: {
        scope: 'NY',
        position: 'support',
        election_year: 2026,
        spender_name: 'EMPIRE FUTURE IE COMMITTEE',
        spender_id: '90881',
        candidate_name: 'MARCUS PATEL',
        candidate_id: '41022',
        amount_cents: 3_250_000,
        date: '2026-10-05',
        report_id: 'TX-99104',
      },
    },
    {
      scope: 'VA',
      raw: {
        ReportId: '309412',
        CommitteeCode: 'PAC-22-00108',
        CommitteeName: 'COMMONWEALTH VICTORY FUND',
        CandidateName: 'HANNAH BROOKS',
        CandidateCommitteeCode: 'CC-25-00412',
        SupportOrOppose: 'Oppose',
        Amount: '18400.25',
        ExpenditureDate: '10/20/2025',
        ElectionYear: '2025',
      },
      expected: {
        scope: 'VA',
        position: 'oppose',
        election_year: 2025,
        spender_name: 'COMMONWEALTH VICTORY FUND',
        spender_id: 'PAC-22-00108',
        candidate_name: 'HANNAH BROOKS',
        candidate_id: 'CC-25-00412',
        amount_cents: 1_840_025,
        date: '2025-10-20',
        report_id: '309412',
        source_url: 'https://cfreports.elections.virginia.gov/Report/Index/309412',
      },
    },
    {
      scope: 'NC',
      raw: {
        'Transction Type': 'Independent Expenditure',
        'Spender SBoE ID': 'STA-8821A-C-001',
        'Spender Name': 'PIEDMONT INDEPENDENT ACTION',
        'Candidate Name': 'DAVID KIM',
        'Candidate SBoE ID': 'STA-4410B-C-001',
        'Support or Oppose': 'Support',
        Amount: '$9,750.00',
        'Date Occured': '10/14/2026',
        'Report Name': '2026 Third Quarter IE',
      },
      expected: {
        scope: 'NC',
        position: 'support',
        election_year: 2026,
        spender_name: 'PIEDMONT INDEPENDENT ACTION',
        spender_id: 'STA-8821A-C-001',
        candidate_name: 'DAVID KIM',
        candidate_id: 'STA-4410B-C-001',
        amount_cents: 975_000,
        date: '2026-10-14',
        report_id: '2026 Third Quarter IE',
      },
    },
    {
      scope: 'MN',
      raw: {
        'Spender reg num': '41205',
        Spender: 'NORTH STAR IE FUND',
        'Affected committee reg num': '18922',
        'Affected committee': 'TAYLOR NGUYEN House Committee',
        'For or against': 'Against',
        Amount: '14200.00',
        Date: '2026-10-08',
        Year: '2026',
        Type: 'Independent Expenditure',
      },
      expected: {
        scope: 'MN',
        position: 'oppose',
        election_year: 2026,
        spender_name: 'NORTH STAR IE FUND',
        spender_id: '41205',
        candidate_name: 'TAYLOR NGUYEN House Committee',
        candidate_id: '18922',
        amount_cents: 1_420_000,
        date: '2026-10-08',
        report_id: 'MN-IE-41205-2026',
      },
    },
    {
      scope: 'TX',
      raw: {
        filerIdent: '00084122',
        filerName: 'LONE STAR DIRECT ACTION PAC',
        reportInfoIdent: '100942881',
        infoOnlyFlag: 'N',
        schedFormTypeCd: 'DCE',
        expendDt: '20261015',
        expendAmount: '64000.00',
        supportOpposeCd: 'S',
        candNameFirst: 'CARLOS',
        candNameLast: 'MENDEZ',
        candFilerIdent: '00067119',
        electionDt: '20261103',
      },
      expected: {
        scope: 'TX',
        position: 'support',
        election_year: 2026,
        spender_name: 'LONE STAR DIRECT ACTION PAC',
        spender_id: '00084122',
        candidate_name: 'CARLOS MENDEZ',
        candidate_id: '00067119',
        amount_cents: 6_400_000,
        date: '2026-10-15',
        report_id: '100942881',
      },
    },
    {
      scope: 'PA',
      raw: {
        CampaignFinanceID: '774210',
        FilerID: '20201188',
        FilerName: 'KEYSTONE VOTER ALLIANCE',
        CandidateName: 'RACHEL FOSTER',
        CandidateFilerID: '20240551',
        Position: 'OPPOSE',
        EXPAMT: '22100.00',
        EXPDATE: '2026-10-19',
        EYEAR: '2026',
      },
      expected: {
        scope: 'PA',
        position: 'oppose',
        election_year: 2026,
        spender_name: 'KEYSTONE VOTER ALLIANCE',
        spender_id: '20201188',
        candidate_name: 'RACHEL FOSTER',
        candidate_id: '20240551',
        amount_cents: 2_210_000,
        date: '2026-10-19',
        report_id: '774210',
      },
    },
    {
      scope: 'MA',
      raw: {
        Report_ID: '991240',
        Spender_CPF_ID: '80912',
        Spender_Name: 'BAY STATE INDEPENDENT PAC',
        Candidate_Name: 'SAMUEL ORTIZ',
        Candidate_CPF_ID: '17544',
        Support_Oppose: 'Support',
        Amount: '11500.00',
        Date: '2026-10-21',
        Election_Year: '2026',
      },
      expected: {
        scope: 'MA',
        position: 'support',
        election_year: 2026,
        spender_name: 'BAY STATE INDEPENDENT PAC',
        spender_id: '80912',
        candidate_name: 'SAMUEL ORTIZ',
        candidate_id: '17544',
        amount_cents: 1_150_000,
        date: '2026-10-21',
        report_id: '991240',
      },
    },
  ];

  it.each(sampleCases)(
    'parses $scope independent expenditure rows cleanly',
    ({ scope, raw, expected }) => {
      const outcome = parseStateIeRow(scope, raw);
      expect(outcome.kind).toBe('row');
      if (outcome.kind !== 'row') return;
      expect(outcome.row).toMatchObject(expected);
      expect(StateIeRowSchema.safeParse(outcome.row).success).toBe(true);
    },
  );

  it('drops memo entries, info-only rows, non-IE types, bad positions, and personal contact strings', () => {
    expect(
      parseStateIeRow('CA', {
        FILING_ID: '1',
        FORM_TYPE: 'F496',
        SUP_OPP_CD: 'S',
        FILER_NAML: 'PAC',
        CAND_NAML: 'DOE',
        AMOUNT: '100',
        EXP_DATE: '2026-10-01',
        MEMO_CODE: 'X',
      }),
    ).toEqual({ kind: 'drop', reason: 'memo_entry' });

    expect(
      parseStateIeRow('TX', {
        filerName: 'PAC',
        infoOnlyFlag: 'Y',
        schedFormTypeCd: 'DCE',
        supportOpposeCd: 'S',
        candNameLast: 'DOE',
        expendAmount: '100',
        expendDt: '20261001',
      }),
    ).toEqual({ kind: 'drop', reason: 'info_only' });

    expect(
      parseStateIeRow('MN', {
        Spender: 'PAC',
        'Affected committee': 'DOE House Committee',
        'For or against': 'For',
        Amount: '500',
        Date: '2026-10-01',
        Year: '2026',
        Type: 'Approved Expenditure',
      }),
    ).toEqual({ kind: 'drop', reason: 'ie_type_other' });

    expect(
      parseStateIeRow('NY', {
        filing_sched_abbrev: 'F',
        r_amend: 'S',
        e_year: '2026',
        filer_name: 'PAC',
        cand_name: 'DOE',
        support_oppose: 'S',
        org_amt: '500',
        sched_date: '2026-10-01',
      }),
    ).toEqual({ kind: 'drop', reason: 'superseded_original' });

    expect(
      parseStateIeRow('VA', {
        ReportId: '1',
        CommitteeName: 'contact@example.com',
        CandidateName: 'DOE',
        SupportOrOppose: 'Support',
        Amount: '500',
        ExpenditureDate: '2026-10-01',
        ElectionYear: '2026',
      }),
    ).toEqual({ kind: 'drop', reason: 'spender_missing_or_personal' });
  });

  it('streams CSV and TSV exports without buffering and tracks drop stats', async () => {
    const mnCsv = [
      '\uFEFFSpender reg num,Spender,Affected committee reg num,Affected committee,For or against,Amount,Date,Year,Type',
      '41001,MINNESOTA CLEAN ENERGY PAC,18001,ALEX CHEN House Committee,For,2500.00,2026-09-15,2026,Independent Expenditure',
      '41002,MINNESOTA CLEAN ENERGY PAC,18002,PAT SILVA Senate Committee,Against,0.00,2026-09-16,2026,Independent Expenditure',
      '41003,MINNESOTA CLEAN ENERGY PAC,18003,SAM JONES House Committee,For,1200.00,2026-09-17,2026,Approved Expenditure',
    ].join('\n');
    const mnStats = createIeStreamStats();
    const mnRows = await collectAsync(
      streamStateIeCsv('MN', Readable.from([mnCsv]), { stats: mnStats }),
    );
    expect(mnRows).toHaveLength(1);
    expect(mnRows[0]).toMatchObject({
      scope: 'MN',
      position: 'support',
      spender_name: 'MINNESOTA CLEAN ENERGY PAC',
      candidate_id: '18001',
      amount_cents: 250_000,
    });
    expect(mnStats).toEqual({
      read: 3,
      kept: 1,
      dropped: { amount_invalid: 1, ie_type_other: 1 },
    });

    const caTsv = [
      'FILING_ID\tAMEND_ID\tFORM_TYPE\tSUP_OPP_CD\tFILER_ID\tFILER_NAML\tCAND_NAMF\tCAND_NAML\tCAND_ID\tAMOUNT\tEXP_DATE\tELECT_DATE\tMEMO_CODE',
      '9001\t0\tF496\tS\t14001\tCALIFORNIA HOUSING PAC\tJORDAN\tLOPEZ\t14999\t8000.00\t2026-10-01\t2026-11-03\t',
      '9002\t0\tA\tS\t14001\tCALIFORNIA HOUSING PAC\tJORDAN\tLOPEZ\t14999\t8000.00\t2026-10-01\t2026-11-03\t',
    ].join('\n');
    const caRows = await collectAsync(streamStateIeCsv('CA', Readable.from([caTsv])));
    expect(caRows).toHaveLength(1);
    expect(caRows[0]?.candidate_name).toBe('JORDAN LOPEZ');
    expect(caRows[0]?.amount_cents).toBe(800_000);
  });

  it('bridges StateIeRow records into StateMoneyAdapter.spending() with window filtering', async () => {
    const records = [
      {
        report_number: '1001',
        report_type: 'Independent Expenditure',
        election_year: '2026',
        sponsor_name: 'CASCADE PAC',
        candidate_committee_id: 'FILER-A',
        candidate_name: 'ALICE',
        for_or_against: 'For',
        portion_of_amount: '5000.00',
        report_date: '2026-08-01',
      },
      {
        report_number: '1002',
        report_type: 'Independent Expenditure',
        election_year: '2024',
        sponsor_name: 'CASCADE PAC',
        candidate_committee_id: 'FILER-A',
        candidate_name: 'ALICE',
        for_or_against: 'Against',
        portion_of_amount: '9000.00',
        report_date: '2024-08-01',
      },
      {
        report_number: '1003',
        report_type: 'Independent Expenditure',
        election_year: '2026',
        sponsor_name: 'CASCADE PAC',
        candidate_committee_id: 'FILER-OTHER',
        candidate_name: 'BOB',
        for_or_against: 'For',
        portion_of_amount: '7000.00',
        report_date: '2026-08-02',
      },
    ];
    const hook = createStateIeSpendingHook(() => streamStateIeRecords('WA', records));
    const window: StateWindow = {
      rule: 'latest_campaign',
      cycle: 2026,
      from: '2025-01-01',
      to: '2026-12-31',
      chamber: null,
      filerIds: ['FILER-A'],
    };
    const rows = await collectAsync(hook(null, window));
    expect(rows).toEqual([
      {
        filerId: 'FILER-A',
        sponsor: 'CASCADE PAC',
        position: 'support',
        amountCents: 500_000,
        reportId: 'C6-1001',
        date: '2026-08-01',
      },
    ]);

    expect(
      toStateSpendingRow(
        {
          scope: 'MN',
          position: 'oppose',
          election_year: 2026,
          spender_name: 'PAC',
          spender_id: null,
          candidate_name: 'ALICE',
          candidate_id: null,
          amount_cents: 100_000,
          date: '2026-10-01',
          report_id: 'R1',
          source_url: 'https://cfb.mn.gov/',
        },
        () => null,
      ),
    ).toBeNull();
  });
});

class FixtureIeReadError extends Error {
  override readonly name = 'FixtureIeReadError';
}

async function readRows<T>(bucket: MemoryBucket, file: string, schema: z.ZodType<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const row of readStageRows(bucket, 's07-money-state', 'ZZ', file, schema)) {
    out.push(row);
  }
  return out;
}

describe('the state run: resilient independent expenditure reads', () => {
  it('keeps state receipts when adapter.spending throws and records a non-blocking ie_error check', async () => {
    const base = makeFakeEntry('ZZ', fakeAdapterData('ZZ'));
    const failingIeEntry: StateAdapterEntry = {
      ...base,
      create(classifier) {
        const adapter = base.create(classifier);
        adapter.spending = async function* () {
          await Promise.resolve();
          yield* [];
          throw new FixtureIeReadError('simulated IE portal outage');
        };
        return adapter;
      },
    };
    const adapters = [failingIeEntry, ...fakeEntries().filter((entry) => entry.state !== 'ZZ')];
    const bucket = createMemoryBucket();
    const { log, lines } = captureLogger();
    const ctx = createRunContext({
      env: { ...BUILD_ENV, PIPELINE_RUN_ID: 'fixture-state-ie-resilience' },
      now: new Date('2026-06-01T12:00:00.000Z'),
      bucket,
      fetcher: NO_FETCHER,
      log,
    });
    await writeFakeStageInputs(ctx, 'ZZ');
    await writeFakeNicknames(ctx);

    const outcome = await runMoneyState(ctx, 'ZZ', {
      repoRoot: fakeRepo(),
      adapters,
    });

    expect(outcome.outcome).toBe('written');
    const receipts = await readRows(bucket, 'money_receipts', BMoneyReceiptSchema);
    expect(receipts.some((row) => row.channel === 'state_direct')).toBe(true);
    expect(receipts.some((row) => row.channel === 'state_ie')).toBe(false);
    expect(outcome.result?.checks).toContainEqual({
      name: 'ie_error',
      passed: false,
      detail: 'FixtureIeReadError; no state_ie row written; datasets wa-pdc-contributions',
    });
    expect(outcome.result?.checks.find((check) => check.name === 'adapter_error')).toBeUndefined();
    expect(
      lines
        .map((line) => line.parsed)
        .filter((line) => line['event'] === 'money_state.spending_failed'),
    ).toEqual([expect.objectContaining({ state: 'ZZ', errorClass: 'FixtureIeReadError' })]);
  });
});
