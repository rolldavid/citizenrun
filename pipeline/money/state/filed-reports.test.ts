import { looksPersonal } from '@citizenrun/shared';
import { BMoneyPersonCycleSchema } from '@citizenrun/shared/kinds';
import { describe, expect, it } from 'vitest';
import { balanceFacts, checkFinanceBalanceFourFigures } from '../../sources/finance.ts';
import type { FinanceBalance, OfficeholderRef } from '../../sources/finance.ts';
import {
  CA_SUMMARY_COLUMNS,
  caFiledReportsOf,
  parseCaCashLine,
} from '../../sources/states/ca-calaccess.ts';
import type { CaFiling } from '../../sources/states/ca-calaccess.ts';
import { parseCoTracerRacePage } from '../../sources/states/co-tracer.ts';
import { parseFlDosWaiverMarks } from '../../sources/states/fl-dos-cf.ts';
import {
  KY_EXEMPTION_THRESHOLD_CENTS,
  parseKyKrefExemptionMarks,
} from '../../sources/states/ky-kref.ts';
import {
  MA_REPORT_COLUMNS,
  columnsOf as maColumnsOf,
  maFiledReportsOf,
  parseMaReport,
} from '../../sources/states/ma-ocpf.ts';
import type { MaReport } from '../../sources/states/ma-ocpf.ts';
import { parseMtCoppThresholdMarks } from '../../sources/states/mt-copp.ts';
import {
  NC_THRESHOLD_CERT_CENTS,
  parseNcDocList,
  parseNcReportSummary,
  parseNcThresholdCertificates,
  readNcFiledReports,
} from '../../sources/states/nc-sbe-cf.ts';
import { parseTxCoverFiledReport } from '../../sources/states/tx-tec.ts';
import {
  WA_MINI_REPORTING_THRESHOLD_CENTS,
  parseWaC4FiledReports,
  parseWaC4Metadata,
  parseWaMiniReportingMarks,
} from '../../sources/states/wa-pdc.ts';
import { Readable } from 'node:stream';
import type { PipelineEnv } from '../../env.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { createRunContext } from '../../lib/runner.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import {
  aggregateCycleFiledReports,
  checkFiledReportBalance,
  dedupeAmendedFiledReports,
  personSpentFromExpenditureTotals,
  validateFiledReports,
} from './filed-reports.ts';
import type { StatePerson } from './inputs.ts';
import type { UsedLink } from './join.ts';
import type { PersonTotals } from './rows.ts';
import {
  NC_DEFAULT_REPORT_KINDS,
  readRegisteredFiledReports,
  readRegisteredNoReportMarks,
} from './run.ts';
import { buildStatePersonCycles, resolvePersonNoReport, validateNoReportMark } from './scope.ts';
import type { StateFiledReport, StateWindow } from './types.ts';

const NOW = '2026-12-30T12:00:00.000Z';

function makeWindow(filerIds: string[], extra: Partial<StateWindow> = {}): StateWindow {
  return {
    rule: 'two_year_dated',
    cycle: 2026,
    from: '2025-01-01',
    to: '2026-12-31',
    chamber: null,
    filerIds,
    ...extra,
  };
}

function makePerson(personKey: string, extra: Partial<StatePerson> = {}): StatePerson {
  return {
    personKey,
    role: 'candidate',
    name: 'Alex Synthetic',
    firstName: 'Alex',
    lastName: 'Synthetic',
    officeKey: 'ma-house-district-1',
    chamber: 'house',
    district: 1,
    raceKey: 'ma-house-district-1|2026-11-03|general',
    electionKey: 'ma-house-district-1|2026-11-03|general|',
    electionYear: 2026,
    ...extra,
  };
}

function makeLink(personKey: string, filerId: string, cycle = 2026): UsedLink {
  return {
    personKey,
    filerId,
    cycle,
    method: 'state_rule',
    reviewedOn: '2026-10-01',
    committeeName: 'Committee to Elect Alex Synthetic',
  };
}

const EMPTY_TOTALS: PersonTotals = {
  totalCents: null,
  organisationCents: null,
  partyCaucusCents: null,
  individualCents: null,
  unclassifiedCents: null,
  firstDate: null,
  lastDate: null,
  rows: 0,
};

const MOCK_ENV: PipelineEnv = Object.freeze({
  DATA_BUCKET: 'fixture',
  DATA_ENDPOINT: 'http://localhost:8333',
  DATA_REGION: 'us-east-1',
  DATA_ACCESS_KEY_ID: 'fixture',
  DATA_SECRET_ACCESS_KEY: 'fixture',
  S3_FORCE_PATH_STYLE: true,
  LOG_LEVEL: 'error',
  PIPELINE_RUN_ID: 'fixture-filed-reports',
  FEC_API_KEY: null,
  PIPELINE_SCRATCH_URL: null,
  ANTHROPIC_API_KEY: null,
  AI_BUDGET_USD: null,
  AI_LABELS_BUDGET_USD: null,
  isCi: false,
});

function mockCtx(pages: Readonly<Record<string, string>>, today = '2026-12-30') {
  const fetcher: Fetcher = {
    fetch() {
      return Promise.reject(new Error('fetch unused'));
    },
    download() {
      return Promise.reject(new Error('download unused'));
    },
    async stream(req, consume) {
      const body = pages[req.url];
      if (body === undefined) {
        return { kind: 'error', status: 404, reason: 'http_status' };
      }
      const bytes = Buffer.byteLength(body);
      const stream = Readable.from([Buffer.from(body, 'utf8')]);
      const outcome = await consume(stream, {
        status: 200,
        contentType: 'text/html',
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: bytes,
      });
      return {
        kind: 'streamed',
        status: 200,
        finalUrl: req.url,
        bytes,
        aborted: outcome === 'abort',
      };
    },
  };
  return createRunContext({
    env: MOCK_ENV,
    bucket: createMemoryBucket(),
    fetcher,
    log: captureLogger().log,
    now: new Date(`${today}T12:00:00.000Z`),
  });
}

// =============================================================================================
// DN-230: Four-figure balance checks, amendment dedup, quarter summing (never sum cash), MA/CA/TX/WA
// =============================================================================================

describe('DN-230: filed reports four-figure balance, amendments, and cycle aggregation', () => {
  it('accepts balanced reports and holds any report whose four figures do not balance', () => {
    const balanced: StateFiledReport = {
      filerId: 'F-100',
      reportId: 'R-1',
      periodFrom: '2026-01-01',
      periodTo: '2026-03-31',
      reportDate: '2026-04-15',
      openingCashCents: 100_000,
      raisedCents: 250_000,
      spentCents: 120_000,
      closingCashCents: 230_000,
      loansIncludedInRaised: true,
      carryForwardIncludedInRaised: false,
    };
    expect(checkFiledReportBalance(balanced)).toEqual({ ok: true, balanced: true });

    const imbalanced: StateFiledReport = {
      ...balanced,
      reportId: 'R-BAD',
      closingCashCents: 230_001,
    };
    const verdict = checkFiledReportBalance(imbalanced);
    expect(verdict.ok).toBe(false);
    if (!verdict.ok) {
      expect(verdict.held.reason).toBe('imbalanced_four_figures');
      expect(verdict.held.expectedClosingCents).toBe(230_000);
      expect(verdict.held.actualClosingCents).toBe(230_001);
      expect(verdict.held.diffCents).toBe(1);
    }
  });

  it('supersedes original reports replaced by amendments and sums raised/spent across quarters without summing cash', () => {
    const reports: StateFiledReport[] = [
      // Q1 original (superseded by Q1-A)
      {
        filerId: 'MA-101',
        reportId: 'R-Q1-ORIG',
        periodFrom: '2026-01-01',
        periodTo: '2026-03-31',
        reportDate: '2026-04-10',
        openingCashCents: 50_000,
        raisedCents: 100_000,
        spentCents: 40_000,
        closingCashCents: 110_000,
        loansIncludedInRaised: true,
        carryForwardIncludedInRaised: false,
      },
      // Q1 amended
      {
        filerId: 'MA-101',
        reportId: 'R-Q1-AMEND',
        amendsReportId: 'R-Q1-ORIG',
        isAmendment: true,
        periodFrom: '2026-01-01',
        periodTo: '2026-03-31',
        reportDate: '2026-04-20',
        openingCashCents: 50_000,
        raisedCents: 120_000,
        spentCents: 40_000,
        closingCashCents: 130_000,
        loansIncludedInRaised: true,
        carryForwardIncludedInRaised: false,
      },
      // Q2
      {
        filerId: 'MA-101',
        reportId: 'R-Q2',
        periodFrom: '2026-04-01',
        periodTo: '2026-06-30',
        reportDate: '2026-07-15',
        openingCashCents: 130_000,
        raisedCents: 200_000,
        spentCents: 150_000,
        closingCashCents: 180_000,
        loansIncludedInRaised: true,
        carryForwardIncludedInRaised: false,
      },
    ];

    const deduped = dedupeAmendedFiledReports(reports);
    expect(deduped.superseded).toBe(1);
    expect(deduped.kept.map((r) => r.reportId)).toEqual(['R-Q1-AMEND', 'R-Q2']);

    const agg = aggregateCycleFiledReports(['MA-101'], makeWindow(['MA-101']), reports);
    expect(agg.held).toEqual([]);
    expect(agg.superseded).toBe(1);
    expect(agg.figures).toEqual({
      // Opening cash = Q1 opening (NOT 50_000 + 130_000!)
      openingCashCents: 50_000,
      // Raised = Q1 amended + Q2 = 120_000 + 200_000
      raisedCents: 320_000,
      // Spent = Q1 amended + Q2 = 40_000 + 150_000
      spentCents: 190_000,
      // Closing cash = Q2 closing (NOT 130_000 + 180_000!)
      closingCashCents: 180_000,
      debtsCents: null,
      coveredFrom: '2026-01-01',
      periodTo: '2026-06-30',
      reportDate: '2026-07-15',
      loansIncludedInRaised: true,
      carryForwardIncludedInRaised: false,
      reportIds: ['R-Q1-AMEND', 'R-Q2'],
      heldCount: 0,
    });
    // Cycle identity holds: opening (50_000) + raised (320_000) - spent (190_000) === closing (180_000)!
    expect(
      (agg.figures?.openingCashCents ?? 0) +
        (agg.figures?.raisedCents ?? 0) -
        (agg.figures?.spentCents ?? 0),
    ).toBe(agg.figures?.closingCashCents);
  });

  it('Massachusetts candidate emits balanced opening, raised, spent (total_spent_cents), and closing into money_person_cycles; unbalanced report is held', () => {
    const header = [...MA_REPORT_COLUMNS, 'Start_Balance', 'End_Balance'];
    const cols = maColumnsOf(header, MA_REPORT_COLUMNS);
    const makeRow = (fields: Record<string, string>) => header.map((col) => fields[col] ?? '');

    const r1 = parseMaReport(
      makeRow({
        Report_ID: '9001',
        CPF_ID: '18001',
        Report_Type_ID: '20',
        Amendment_To_Report_ID: '0',
        Filing_Date: '07/20/2026',
        Start_Date: '01/01/2026',
        End_Date: '06/30/2026',
        Receipts_Total: '4500.00',
        Expenditures_Total: '1800.00',
        Start_Balance: '1000.00',
        End_Balance: '3700.00',
        OCPF_Candidate_First_Name: 'Alex',
        OCPF_Candidate_Last_Name: 'Synthetic',
        OCPF_Office: 'House',
        OCPF_District: '8th Suffolk',
      }),
      cols,
    );
    const rBad = parseMaReport(
      makeRow({
        Report_ID: '9002',
        CPF_ID: '18002',
        Report_Type_ID: '20',
        Amendment_To_Report_ID: '0',
        Filing_Date: '07/20/2026',
        Start_Date: '01/01/2026',
        End_Date: '06/30/2026',
        Receipts_Total: '4500.00',
        Expenditures_Total: '1800.00',
        Start_Balance: '1000.00',
        End_Balance: '9999.00', // Does not balance!
        OCPF_Candidate_First_Name: 'Morgan',
        OCPF_Candidate_Last_Name: 'Unbalanced',
        OCPF_Office: 'House',
        OCPF_District: '9th Suffolk',
      }),
      cols,
    );
    expect(r1.kind).toBe('report');
    expect(rBad.kind).toBe('report');
    if (r1.kind !== 'report' || rBad.kind !== 'report') return;

    const map = new Map<string, MaReport>([
      [r1.report.reportId, r1.report],
      [rBad.report.reportId, rBad.report],
    ]);
    const window = makeWindow(['18001', '18002']);
    const maFiled = maFiledReportsOf(map, window);
    expect(maFiled.reports).toHaveLength(1);
    expect(maFiled.held).toHaveLength(1);
    expect(maFiled.held[0]?.reason).toBe('imbalanced_four_figures');

    const personOk = makePerson('openstates:ocd-person/ma-ok');
    const personBad = makePerson('openstates:ocd-person/ma-bad', {
      name: 'Morgan Unbalanced',
      firstName: 'Morgan',
      lastName: 'Unbalanced',
      officeKey: 'ma-house-district-2',
      raceKey: 'ma-house-district-2|2026-11-03|general',
      electionKey: 'ma-house-district-2|2026-11-03|general|',
    });
    const { personCycles } = buildStatePersonCycles({
      state: 'MA',
      rule: 'two_year_dated',
      persons: [personOk, personBad],
      links: [makeLink(personOk.personKey, '18001'), makeLink(personBad.personKey, '18002')],
      termYears: null,
      totalsOf: () => EMPTY_TOTALS,
      partyClassFiled: false,
      cycleFiguresOf: (personKey) => {
        const fid = personKey === personOk.personKey ? '18001' : '18002';
        return aggregateCycleFiledReports([fid], window, maFiled.raw).figures;
      },
      now: NOW,
    });

    const okRow = BMoneyPersonCycleSchema.parse(
      personCycles.find((r) => r.person_key === personOk.personKey),
    );
    expect(okRow.total_receipts_cents).toBe(450_000);
    expect(okRow.total_spent_cents).toBe(180_000);
    expect(okRow.cash_on_hand_cents).toBe(370_000);
    expect(okRow.balances_as_of).toBe('2026-06-30');
    expect(okRow.covered_from).toBe('2026-01-01');
    expect(okRow.through).toBe('2026-06-30');
    expect(okRow.campaign_report_filed).toBe(true);

    // Unbalanced candidate is held -> no broken spent/cash written!
    const badRow = BMoneyPersonCycleSchema.parse(
      personCycles.find((r) => r.person_key === personBad.personKey),
    );
    expect(badRow.total_spent_cents).toBeNull();
    expect(badRow.cash_on_hand_cents).toBeNull();
    expect(badRow.balances_as_of).toBeNull();
  });

  it('California Form 460 cash summary lines (12..16) emit balanced figures and hold imbalanced filings', () => {
    const filings = new Map<string, CaFiling>([
      [
        '200001',
        {
          amend: 1,
          filerId: 'CA-1',
          from: '2026-01-01',
          thru: '2026-06-30',
        },
      ],
      [
        '200002',
        {
          amend: 0,
          filerId: 'CA-2',
          from: '2026-01-01',
          thru: '2026-06-30',
        },
      ],
    ]);
    const cols = {
      at: (name: string) => (CA_SUMMARY_COLUMNS as readonly string[]).indexOf(name),
      missing: null,
    };
    const mk = (filingId: string, amend: string, line: string, amount: string) => [
      filingId,
      amend,
      line,
      'F460',
      amount,
    ];
    const cashLines = [
      // Superseded amend 0 (ignored)
      parseCaCashLine(mk('200001', '0', '12', '100.00'), cols, filings),
      // Latest amend 1 (balanced: 1000 + 2500 + 50 - 1200 = 2350)
      parseCaCashLine(mk('200001', '1', '12', '1000.00'), cols, filings),
      parseCaCashLine(mk('200001', '1', '13', '2500.00'), cols, filings),
      parseCaCashLine(mk('200001', '1', '14', '50.00'), cols, filings),
      parseCaCashLine(mk('200001', '1', '15', '1200.00'), cols, filings),
      parseCaCashLine(mk('200001', '1', '16', '2350.00'), cols, filings),
      // Imbalanced filing (1000 + 500 - 200 != 9999)
      parseCaCashLine(mk('200002', '0', '12', '1000.00'), cols, filings),
      parseCaCashLine(mk('200002', '0', '13', '500.00'), cols, filings),
      parseCaCashLine(mk('200002', '0', '15', '200.00'), cols, filings),
      parseCaCashLine(mk('200002', '0', '16', '9999.00'), cols, filings),
    ].filter((x): x is NonNullable<typeof x> => x !== null);

    const res = caFiledReportsOf(
      cashLines,
      filings,
      makeWindow(['CA-1', 'CA-2']),
      (id) => filings.get(id)?.amend ?? -1,
    );
    expect(res.reports).toHaveLength(1);
    expect(res.reports[0]).toMatchObject({
      filerId: 'CA-1',
      openingCashCents: 100_000,
      raisedCents: 255_000,
      spentCents: 120_000,
      closingCashCents: 235_000,
      loansIncludedInRaised: true,
      carryForwardIncludedInRaised: false,
    });
    expect(res.held).toHaveLength(1);
    expect(res.held[0]?.report.filerId).toBe('CA-2');
    expect(res.held[0]?.reason).toBe('imbalanced_four_figures');
  });

  it('Texas cover.csv parses raised, spent, closing cash, and debts while skipping infoOnlyFlag=Y', () => {
    const window = makeWindow(['00012345']);
    const wanted = new Set(['00012345']);
    const superseded = parseTxCoverFiledReport(
      {
        filerIdent: '00012345',
        reportInfoIdent: '100001',
        receivedDt: '20260710',
        filedDt: '20260710',
        infoOnlyFlag: 'Y',
        periodStartDt: '20260101',
        periodEndDt: '20260630',
        totalContribAmount: '1000.00',
        totalExpendAmount: '500.00',
        contribsMaintainedAmount: '500.00',
      },
      window,
      wanted,
      '2026-12-30',
    );
    expect(superseded).toBeNull();

    const active = parseTxCoverFiledReport(
      {
        filerIdent: '00012345',
        reportInfoIdent: '100002',
        receivedDt: '20260715',
        filedDt: '20260715',
        infoOnlyFlag: 'N',
        periodStartDt: '20260101',
        periodEndDt: '20260630',
        totalContribAmount: '12500.50',
        totalExpendAmount: '4300.25',
        contribsMaintainedAmount: '8200.25',
        loanBalanceAmount: '1500.00',
      },
      window,
      wanted,
      '2026-12-30',
    );
    expect(active).toMatchObject({
      filerId: '00012345',
      reportId: '100002',
      periodFrom: '2026-01-01',
      periodTo: '2026-06-30',
      reportDate: '2026-07-15',
      openingCashCents: null,
      raisedCents: 1_250_050,
      spentCents: 430_025,
      closingCashCents: 820_025,
      debtsCents: 150_000,
      loansIncludedInRaised: false,
      carryForwardIncludedInRaised: false,
    });
  });

  it('finance.ts holds FinanceBalance entries whose four figures do not balance', () => {
    const holder: OfficeholderRef = {
      sourceKey: 'zz-holder-1',
      officeSlug: 'zz-house-1',
      firstName: 'Alex',
      lastName: 'Synthetic',
      current: true,
    };
    const balanced: FinanceBalance = {
      filerName: 'Synthetic, Alex',
      officeText: 'H|1',
      openingBalanceCents: 100_000,
      raisedCents: 200_000,
      spentCents: 50_000,
      endingBalanceCents: 250_000,
      reportDate: '2026-10-15',
      sourceUrl: 'https://example.test/r1',
    };
    const imbalanced: FinanceBalance = { ...balanced, endingBalanceCents: 999_999 };
    expect(checkFinanceBalanceFourFigures(balanced)).toEqual({ ok: true, checked: true });
    expect(checkFinanceBalanceFourFigures(imbalanced).ok).toBe(false);

    const res = balanceFacts({
      balances: [imbalanced],
      officeholders: [holder],
      resolveOffice: () => 'zz-house-1',
      checkedAt: NOW,
    });
    expect(res.matched).toBe(0);
    expect(res.heldImbalanced).toBe(1);
    expect(res.facts).toEqual([]);
  });

  it('personSpentFromExpenditureTotals sums deduplicated report expenditure totals as fallback', () => {
    const window = makeWindow(['F-1']);
    expect(
      personSpentFromExpenditureTotals(['F-1'], window, [
        { filerId: 'F-1', reportId: 'R1', periodTo: '2026-03-31', totalCents: 100_000 },
        { filerId: 'F-1', reportId: 'R1', periodTo: '2026-03-31', totalCents: 120_000 },
        { filerId: 'F-1', reportId: 'R2', periodTo: '2026-06-30', totalCents: 80_000 },
      ]),
    ).toBe(200_000);
  });
});

// =============================================================================================
// DN-231: Five state registers' per-person no-report marks & KY > $5,000 trap
// =============================================================================================

describe('DN-231: five state registers per-person no-report marks and precedence', () => {
  it('Kentucky KREF: accepts exempt <= $5,000 and HOLDS exempt > $5,000', () => {
    const parsed = parseKyKrefExemptionMarks(
      [
        {
          'Candidate First Name': 'Alex',
          'Candidate Last Name': 'Underlimit',
          'Office Sought': 'STATE REPRESENTATIVE',
          Location: '12th District',
          'Election Date': '11/03/2026',
          'Exemption Status': 'Exempt',
          'Total Receipts': '4500.00',
          'Total Expenditures': '2000.00',
        },
        {
          'Candidate First Name': 'Taylor',
          'Candidate Last Name': 'Exactfivek',
          'Office Sought': 'STATE REPRESENTATIVE',
          Location: '13th District',
          'Election Date': '11/03/2026',
          'Exemption Status': 'Exempt',
          'Total Receipts': '5000.00',
          'Total Expenditures': '5000.00',
        },
        {
          'Candidate First Name': 'Morgan',
          'Candidate Last Name': 'Overlimit',
          'Office Sought': 'STATE SENATOR',
          Location: '7th District',
          'Election Date': '11/03/2026',
          'Exemption Status': 'Exempt',
          'Total Receipts': '5000.01',
          'Total Expenditures': '1200.00',
        },
        {
          'Candidate First Name': 'Casey',
          'Candidate Last Name': 'Notexempt',
          'Office Sought': 'GOVERNOR',
          'Election Date': '11/03/2026',
          'Exemption Status': 'Not Exempt',
          'Total Receipts': '250000.00',
        },
      ],
      { asOfDate: '2026-12-30' },
    );

    expect(parsed.marks).toHaveLength(2);
    expect(parsed.marks[0]).toMatchObject({
      state: 'KY',
      kind: 'ky_kref_exemption',
      candidateName: 'Alex Underlimit',
      cycle: 2026,
      reason: 'declared_under',
      thresholdCents: KY_EXEMPTION_THRESHOLD_CENTS,
      markDate: '2026-12-30',
      precedence: 'person_register',
    });
    expect(parsed.held).toHaveLength(1);
    expect(parsed.held[0]?.reason).toBe('ky_exempt_over_threshold');
    expect(parsed.held[0]?.mark.candidateName).toBe('Morgan Overlimit');
    expect(parsed.notExempt).toBe(1);
  });

  it('parses all five state registers (KY, MT, WA, NC, FL) and gives person marks precedence over statutory law', () => {
    const ky = parseKyKrefExemptionMarks(
      [
        {
          'Candidate Name': 'Sam Synthetic',
          'Election Date': '11/03/2026',
          'Exemption Status': 'Exempt',
          'Total Receipts': '1200.00',
        },
      ],
      { asOfDate: '2026-11-15' },
    ).marks[0];
    if (ky === undefined) throw new Error('expected ky mark');

    const mt = parseMtCoppThresholdMarks(
      [
        {
          'Candidate Name': 'Riley Synthetic',
          'Election Year': '2026',
          'Reporting Status': 'Will spend less than $500',
          'Filed Date': '03/12/2026',
        },
      ],
      { asOfDate: '2026-12-30' },
    ).marks[0];
    if (mt === undefined) throw new Error('expected mt mark');

    const wa = parseWaMiniReportingMarks(
      [
        {
          committee_id: '77101',
          filer_name: 'Jordan Synthetic',
          filer_type: 'CA',
          office: 'COUNTY COUNCIL',
          election_year: '2026',
          reporting_option: 'Mini Reporting',
          updated_at: '2026-08-01T00:00:00.000',
        },
      ],
      { asOfDate: '2026-12-30' },
    ).marks[0];
    if (wa === undefined) throw new Error('expected wa mark');
    expect(wa.thresholdCents).toBe(WA_MINI_REPORTING_THRESHOLD_CENTS);

    const nc = parseNcThresholdCertificates(
      [
        {
          'SBoE ID': 'STA-ZZ999-C-001',
          'Committee Name': 'Committee for Avery Synthetic',
          'Report Year': '2026',
          'Report Type': 'Certificate of Threshold',
          'Date Received': '04/05/2026',
          'Document ID': 'DOC-5501',
        },
      ],
      { asOfDate: '2026-12-30' },
    ).marks[0];
    if (nc === undefined) throw new Error('expected nc mark');
    expect(nc.thresholdCents).toBe(NC_THRESHOLD_CERT_CENTS);

    const fl = parseFlDosWaiverMarks(
      [
        {
          Account: '88201',
          Candidate: 'Quinn Synthetic',
          Office: 'State Representative',
          'Election Year': '2026',
          'Report Status': 'W',
          'Filed Date': '10/10/2026',
        },
      ],
      { asOfDate: '2026-12-30' },
    ).marks[0];
    if (fl === undefined) throw new Error('expected fl mark');

    const statutoryFallback = {
      reason: 'none_on_file' as const,
      thresholdCents: 100_000,
      url: 'https://example.test/generic-statute',
      precedence: 'statutory_law' as const,
    };

    for (const mark of [ky, mt, wa, nc, fl]) {
      expect(validateNoReportMark(mark).ok).toBe(true);
      const resolved = resolvePersonNoReport({ registerMark: mark, statutoryFallback });
      expect(resolved.held).toBeNull();
      expect(resolved.noReport).not.toBeNull();
      expect(resolved.noReport?.precedence).toBe('person_register');
      expect(resolved.noReport?.url).toBe(mark.sourceUrl);
      expect(resolved.noReport?.asOfDate).toBe(mark.markDate);

      // Verify schema compliance on money_person_cycles
      const person = makePerson(`filing:${mark.state.toLowerCase()}:p1`, {
        name: mark.candidateName,
      });
      const built = buildStatePersonCycles({
        state: mark.state,
        rule: 'two_year_dated',
        persons: [person],
        links: [],
        termYears: null,
        totalsOf: () => EMPTY_TOTALS,
        partyClassFiled: false,
        noReportOf: () => resolved.noReport,
        now: NOW,
      });
      const row = BMoneyPersonCycleSchema.parse(built.personCycles[0]);
      expect(row.coverage).toBe('no_report');
      expect(row.no_report_url).toBe(mark.sourceUrl);
      expect(row.through).toBe(mark.markDate);
    }

    // Held KY mark (> $5,000) MUST NOT fall back to generic statutory exemption!
    const heldKy = resolvePersonNoReport({
      registerMark: { ...ky, reportedAmountCents: 600_000 },
      statutoryFallback,
    });
    expect(heldKy.noReport).toBeNull();
    expect(heldKy.held?.reason).toBe('ky_exempt_over_threshold');
  });
});

// =============================================================================================
// DN-232: Filed reports for NC, CO, and WA (TN tested in tn-tncamp.test.ts)
// =============================================================================================

describe('DN-232: filed reports for NC, CO, and WA', () => {
  it('NC CFDocLkup reads Q3 report list + summary pages without a donor table, handles amendments and holds imbalances', async () => {
    const listHtml = `
      <table>
        <tr><th>SBoE ID</th><th>Committee Name</th><th>Report Year</th><th>Report Type</th><th>Amended</th><th>Date Received</th><th>Document ID</th></tr>
        <tr><td>STA-1001-C-001</td><td>Synthetic for Senate</td><td>2026</td><td>Third Quarter</td><td>N</td><td>10/20/2026</td><td><a href="/CFDocLkup/DocumentResult/?DID=100">100</a></td></tr>
        <tr><td>STA-1001-C-001</td><td>Synthetic for Senate</td><td>2026</td><td>Third Quarter</td><td>Y</td><td>10/25/2026</td><td><a href="/CFDocLkup/DocumentResult/?DID=101">101</a></td></tr>
        <tr><td>STA-1002-C-001</td><td>Bad Balance Committee</td><td>2026</td><td>Third Quarter</td><td>N</td><td>10/22/2026</td><td><a href="/CFDocLkup/DocumentResult/?DID=102">102</a></td></tr>
        <tr><td>STA-1003-C-001</td><td>Under Limit Committee</td><td>2026</td><td>Certificate of Threshold</td><td>N</td><td>03/01/2026</td><td><a href="/CFDocLkup/DocumentResult/?DID=103">103</a></td></tr>
      </table>
    `;
    const summary101 = `
      <div>
        <p>Period Covered: 07/01/2026 to 09/30/2026</p>
        <p>Cash on Hand at Start of Period: $12,000.00</p>
        <p>Total Receipts for Period: $8,500.50</p>
        <p>Total Expenditures for Period: $5,200.25</p>
        <p>Cash on Hand at End of Period: $15,300.25</p>
      </div>
    `;
    const summary102 = `
      <div>
        <p>Period Covered: 07/01/2026 to 09/30/2026</p>
        <p>Cash on Hand at Start of Period: $1,000.00</p>
        <p>Total Receipts for Period: $500.00</p>
        <p>Total Expenditures for Period: $200.00</p>
        <p>Cash on Hand at End of Period: $4,000.00</p>
      </div>
    `;
    const parsedList = parseNcDocList(listHtml);
    expect(parsedList.superseded).toBe(1);
    expect(parsedList.entries.map((e) => e.documentId)).toEqual(['101', '102', '103']);

    const entry101 = parsedList.entries.find((e) => e.documentId === '101');
    if (entry101 === undefined) throw new Error('expected entry 101');
    expect(parseNcReportSummary(summary101, entry101)).toMatchObject({
      filerId: 'STA-1001-C-001',
      reportId: '101',
      isAmendment: true,
      openingCashCents: 1_200_000,
      raisedCents: 850_050,
      spentCents: 520_025,
      closingCashCents: 1_530_025,
    });

    const listUrl = 'https://cf.ncsbe.gov/CFDocLkup/ReportList?year=2026&reportType=QTR3';
    const ctx = mockCtx({
      [listUrl]: listHtml,
      'https://cf.ncsbe.gov/CFDocLkup/DocumentResult/?DID=101': summary101,
      'https://cf.ncsbe.gov/CFDocLkup/DocumentResult/?DID=102': summary102,
    });
    const out = await readNcFiledReports(ctx, { reportYear: 2026, reportKinds: ['QTR3'] });
    expect(out.reports).toHaveLength(1);
    expect(out.reports[0]?.reportId).toBe('101');
    expect(out.held).toHaveLength(1);
    expect(out.held[0]?.report.reportId).toBe('102');
    expect(out.superseded).toBe(1);
    expect(out.thresholdMarks).toHaveLength(1);
    expect(out.thresholdMarks[0]?.kind).toBe('nc_sbe_threshold_cert');
  });

  it('CO TRACER reads race page summary by county & office (state + local), never sums yearly files, and holds rows that do not close', () => {
    const raceHtml = `
      <table>
        <tr><th>CO_ID</th><th>Candidate</th><th>Committee</th><th>Office</th><th>County</th><th>Total Raised</th><th>Total Spent</th><th>Cash on Hand</th></tr>
        <tr><td>20265000101</td><td>Alex Synthetic</td><td>Alex for Commissioner</td><td>County Commissioner</td><td>Fixture</td><td>$24,500.00</td><td>$14,200.00</td><td>$10,300.00</td></tr>
        <tr><td>20265000102</td><td>Morgan Sample</td><td>Morgan for School Board</td><td>School District Director</td><td>Fixture</td><td>$5,000.00</td><td>$3,100.00</td><td>$1,900.00</td></tr>
        <tr><td>20265000103</td><td>Jordan Mismatch</td><td>Jordan for Sheriff</td><td>County Sheriff</td><td>Fixture</td><td>$10,000.00</td><td>$4,000.00</td><td>$9,500.00</td></tr>
      </table>
    `;
    const parsed = parseCoTracerRacePage(raceHtml, {
      electionYear: 2026,
      asOfDate: '2026-10-31',
      county: 'Fixture',
    });
    expect(parsed.rows).toHaveLength(3);
    expect(parsed.localCount).toBe(3);
    expect(parsed.reports).toHaveLength(2);
    expect(parsed.reports[0]).toMatchObject({
      filerId: '20265000101',
      openingCashCents: 0,
      raisedCents: 2_450_000,
      spentCents: 1_420_000,
      closingCashCents: 1_030_000,
      loansIncludedInRaised: true,
      carryForwardIncludedInRaised: true,
    });
    expect(parsed.held).toHaveLength(1);
    expect(parsed.held[0]?.report.filerId).toBe('20265000103');
    expect(parsed.held[0]?.reason).toBe('imbalanced_four_figures');
  });

  it('WA PDC parses filed C4 reports from 7qr9-q2c9 (preferred over 3h9x-7bvm), handles amendments and holds imbalanced C4 reports', () => {
    const mkMeta = (opts: {
      prevR: number;
      perR: number;
      campR: number;
      prevE: number;
      perE: number;
      campE: number;
      coh: number;
      liab?: number;
    }) =>
      JSON.stringify({
        sums: {
          receipts: {
            previous_receipts: { line_item: 1, amount: opts.prevR },
            total_receipts: { line_item: 4, amount: opts.perR },
            receipt_adjustments: { line_item: 7, amount: 0 },
            campaign_receipts: { line_item: 8, amount: opts.campR },
          },
          expenditures: {
            previous_expenditures: { line_item: 10, amount: opts.prevE },
            total_expenditures: { line_item: 13, amount: opts.perE },
            expense_adjustments: { line_item: 16, amount: 0 },
            campaign_expenses: { line_item: 17, amount: opts.campE },
          },
          cash_summary: {
            cash_on_hand: { line_item: 18, amount: opts.coh },
            liabilities: { line_item: 19, amount: opts.liab ?? 0 },
          },
        },
      });

    const sums = parseWaC4Metadata(
      mkMeta({
        prevR: 1000,
        perR: 500.25,
        campR: 1500.25,
        prevE: 200,
        perE: 300.1,
        campE: 500.1,
        coh: 1000.15,
      }),
    );
    expect(sums).toMatchObject({
      campaignReceiptsCents: 150_025,
      campaignExpensesCents: 50_010,
      cashOnHandCents: 100_015,
    });

    const rows = [
      // Superseded original C4 for committee 5001
      {
        report_number: '1100001',
        amended_by_report: '1100002',
        origin: 'C4',
        type: 'Candidate',
        committee_id: '5001',
        election_year: '2026',
        report_from: '2026-01-01T00:00:00.000',
        report_through: '2026-09-30T00:00:00.000',
        receipt_date: '2026-10-05T00:00:00.000',
        metadata: mkMeta({
          prevR: 1000,
          perR: 100,
          campR: 1100,
          prevE: 200,
          perE: 100,
          campE: 300,
          coh: 800,
        }),
      },
      // Amended C4 for committee 5001 (balanced: includes carry-forward + loans in campaign_receipts)
      {
        report_number: '1100002',
        amends_report: '1100001',
        amended_by_report: null,
        origin: 'C4',
        type: 'Candidate',
        committee_id: '5001',
        election_year: '2026',
        report_from: '2026-01-01T00:00:00.000',
        report_through: '2026-09-30T00:00:00.000',
        receipt_date: '2026-10-12T00:00:00.000',
        metadata: mkMeta({
          prevR: 1000,
          perR: 500.25,
          campR: 1500.25,
          prevE: 200,
          perE: 300.1,
          campE: 500.1,
          coh: 1000.15,
          liab: 250,
        }),
      },
      // Imbalanced C4 for committee 5002 (1500 - 500 != 9999)
      {
        report_number: '1100003',
        amended_by_report: null,
        origin: 'C4',
        type: 'Candidate',
        committee_id: '5002',
        election_year: '2026',
        report_from: '2026-01-01T00:00:00.000',
        report_through: '2026-09-30T00:00:00.000',
        receipt_date: '2026-10-10T00:00:00.000',
        metadata: mkMeta({
          prevR: 1000,
          perR: 500,
          campR: 1500,
          prevE: 200,
          perE: 300,
          campE: 500,
          coh: 9999,
        }),
      },
    ];

    const res = parseWaC4FiledReports(rows, { today: '2026-12-30' });
    expect(res.superseded).toBe(1);
    expect(res.reports).toHaveLength(1);
    expect(res.reports[0]).toMatchObject({
      filerId: '5001',
      reportId: '1100002',
      openingCashCents: 0,
      raisedCents: 150_025,
      spentCents: 50_010,
      closingCashCents: 100_015,
      debtsCents: 25_000,
      loansIncludedInRaised: true,
      carryForwardIncludedInRaised: true,
    });
    expect(res.held).toHaveLength(1);
    expect(res.held[0]?.report.filerId).toBe('5002');
    expect(res.held[0]?.reason).toBe('imbalanced_four_figures');

    // Sanity check: zero PII in serialized outputs
    expect(looksPersonal(JSON.stringify(res.reports))).toBe(false);
    expect(validateFiledReports(res.reports).valid).toHaveLength(1);
  });

  it('wires registered standalone filed-report and no-report mark readers into money-state runner helpers', async () => {
    const flUrl = 'https://dos.elections.myflorida.com/cgi-bin/TreSel.exe';
    const mtUrl = 'https://cers-ext.mt.gov/CampaignTracker/public/search?electionYear=2026';
    const kyUrl = 'https://secure.kentucky.gov/kref/publicsearch/ExportSearch?ElectionYear=2026';
    const tnListUrl = 'https://apps.tn.gov/tncamp/public/cpsearch.htm';
    const tnReportUrl = 'https://apps.tn.gov/tncamp/public/viewreport.htm?reportId=TN-7001';
    const coUrl =
      'https://tracer.sos.colorado.gov/PublicSite/SearchPages/PoliticalRaceSearch.aspx?ElectionYear=2026';

    const ctx = mockCtx({
      [flUrl]: `<table>
        <tr><th>Candidate</th><th>Account</th><th>Office</th><th>Report Status</th><th>Election Year</th><th>Filed Date</th></tr>
        <tr><td>Synthetic, Pat</td><td>80011</td><td>State Senator</td><td>W</td><td>2026</td><td>10/15/2026</td></tr>
      </table>`,
      [mtUrl]: JSON.stringify({
        candidates: [
          {
            candidateId: '9001',
            candidateName: 'Synthetic, Casey',
            officeTitle: 'State Representative',
            electionYear: '2026',
            reportingStatus: 'Will spend less than $500',
            filedDate: '2026-09-01',
          },
        ],
      }),
      [kyUrl]:
        'Candidate Name,Office Sought,Election Year,Exemption Status,Total Receipts,Total Expenditures,Filed Date\n' +
        '"Synthetic, Morgan",State Representative,2026,Exempt,$1200.00,$400.00,2026-08-15\n' +
        '"OverLimit, Jordan",State Representative,2026,Exempt,$8500.00,$1000.00,2026-08-15\n',
      [tnListUrl]: `<table>
        <tr><th>Candidate</th><th>Office</th><th>District</th><th>Election Year</th><th>Reports</th></tr>
        <tr><td>Synthetic, Taylor</td><td>State Representative</td><td>14</td><td>2026</td><td><a href="/tncamp/public/viewreport.htm?reportId=TN-7001">Q3 2026 10/10/2026</a></td></tr>
      </table>`,
      [tnReportUrl]: `<div>
        <p>Reporting Period: 07/01/2026 to 09/30/2026</p>
        <p>Date Filed: 10/10/2026</p>
        <p>Beginning Balance: $1,000.00</p>
        <p>Total Receipts: $4,000.00</p>
        <p>Total Disbursements: $1,500.00</p>
        <p>Ending Balance: $3,500.00</p>
      </div>`,
      [coUrl]: `<table>
        <tr><th>CO_ID</th><th>Candidate</th><th>Committee</th><th>Office</th><th>County</th><th>Total Raised</th><th>Total Spent</th><th>Cash on Hand</th></tr>
        <tr><td>20265001</td><td>Riley Synthetic</td><td>Riley for Senate</td><td>State Senator</td><td>Statewide</td><td>$2,500.00</td><td>$1,000.00</td><td>$1,500.00</td></tr>
      </table>`,
    });

    const flMarks = await readRegisteredNoReportMarks(ctx, 'FL', [2026]);
    expect(flMarks).toHaveLength(1);
    expect(flMarks[0]).toMatchObject({ state: 'FL', kind: 'fl_dos_waiver', printedMark: 'W' });

    const mtMarks = await readRegisteredNoReportMarks(ctx, 'MT', [2026]);
    expect(mtMarks).toHaveLength(1);
    expect(mtMarks[0]).toMatchObject({
      state: 'MT',
      kind: 'mt_copp_under_500',
      thresholdCents: 50_000,
    });

    // KY exempt > $5,000 is held; valid exempt <= $5,000 is returned.
    const kyMarks = await readRegisteredNoReportMarks(ctx, 'KY', [2026]);
    expect(kyMarks).toHaveLength(1);
    expect(kyMarks[0]).toMatchObject({
      state: 'KY',
      kind: 'ky_kref_exemption',
      candidateName: 'Synthetic, Morgan',
    });

    const tnRead = await readRegisteredFiledReports(ctx, 'TN', [2026]);
    expect(tnRead.reports).toHaveLength(1);
    expect(tnRead.reports[0]).toMatchObject({
      reportId: 'TN-7001',
      openingCashCents: 100_000,
      raisedCents: 400_000,
      spentCents: 150_000,
      closingCashCents: 350_000,
    });

    const coRead = await readRegisteredFiledReports(ctx, 'CO', [2026]);
    expect(coRead.reports).toHaveLength(1);
    expect(coRead.reports[0]).toMatchObject({
      filerId: '20265001',
      openingCashCents: 0,
      raisedCents: 250_000,
      spentCents: 100_000,
      closingCashCents: 150_000,
    });

    expect(NC_DEFAULT_REPORT_KINDS).toContain('Certificate of Threshold');
  });
});
