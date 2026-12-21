import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BMoneyReceiptSchema } from '@citizenrun/shared/kinds';
import { parse } from 'csv-parse/sync';
import { describe, expect, it } from 'vitest';
import { parseCents } from './amounts.ts';
import { parseFecDate } from './period.ts';
import { buildSpendingRows, electionOf } from './spending.ts';
import type { EcInputRow, SpenderFacts, SpendingInputs, SpendStatus } from './spending.ts';
import {
  CmRowSchema,
  CommCostRowSchema,
  CommitteeTxnRowSchema,
  FilingLogEntrySchema,
  IeNoticeRowSchema,
} from './types.ts';
import type { CmRow, CommCostRow, CommitteeTxnRow, IeNoticeRow } from './types.ts';

// Saved FEC excerpts under __fixtures__/spending (each with its sidecar), the hand-made coverage
// map and filings log (zz-), and hand-made rows of fixture committees (ids C990000nn).

const FIXTURES = join(import.meta.dirname, '__fixtures__', 'spending');
const NOW = '2026-12-04T12:00:00.000Z';
const DMFI = 'C00710848';
const UDP = 'C00799031';
const KIGGANS = 'H2VA02064';
const STEVENS = 'S6MI00426';
const MASSIE = 'H2KY04121';

const PAS2 = [
  'CMTE_ID',
  'AMNDT_IND',
  'RPT_TP',
  'TRANSACTION_PGI',
  'IMAGE_NUM',
  'TRANSACTION_TP',
  'ENTITY_TP',
  'NAME',
  'CITY',
  'STATE',
  'ZIP_CODE',
  'EMPLOYER',
  'OCCUPATION',
  'TRANSACTION_DT',
  'TRANSACTION_AMT',
  'OTHER_ID',
  'CAND_ID',
  'TRAN_ID',
  'FILE_NUM',
  'MEMO_CD',
  'MEMO_TEXT',
  'SUB_ID',
];
const CM = [
  'CMTE_ID',
  'CMTE_NM',
  'TRES_NM',
  'CMTE_ST1',
  'CMTE_ST2',
  'CMTE_CITY',
  'CMTE_ST',
  'CMTE_ZIP',
  'CMTE_DSGN',
  'CMTE_TP',
  'CMTE_PTY_AFFILIATION',
  'CMTE_FILING_FREQ',
  'ORG_TP',
  'CONNECTED_ORG_NM',
  'CAND_ID',
];

function read(name: string): string {
  return readFileSync(join(FIXTURES, name), 'utf8');
}

function pas2(name: string, cycle: number): CommitteeTxnRow[] {
  return read(name)
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => {
      const values = line.split('|');
      const f = (field: string) => values[PAS2.indexOf(field)] ?? '';
      const type = f('TRANSACTION_TP');
      return CommitteeTxnRowSchema.parse({
        source: 'pas2',
        cycle,
        committeeId: f('CMTE_ID'),
        reportType: f('RPT_TP') === '' ? null : f('RPT_TP'),
        amendment: f('AMNDT_IND') === '' ? null : f('AMNDT_IND'),
        electionCode: f('TRANSACTION_PGI') === '' ? null : f('TRANSACTION_PGI'),
        transactionType: type,
        entityType: f('ENTITY_TP') === '' ? null : f('ENTITY_TP'),
        date: parseFecDate(f('TRANSACTION_DT'), 'MMDDYYYY'),
        amountCents: parseCents(f('TRANSACTION_AMT')),
        otherId: /^[A-Z0-9]{9}$/.test(f('OTHER_ID')) ? f('OTHER_ID') : null,
        candidateId: f('CAND_ID') === '' ? null : f('CAND_ID'),
        fileNumber: Number(f('FILE_NUM')),
        memo: f('MEMO_CD') === 'X',
        earmark: false,
        transactionId: ['24E', '24A', '24F', '24N'].includes(type) ? f('TRAN_ID') : null,
      });
    });
}

/** The IE file's rows that name a candidate; the election code is `ele_type` and `fec_election_yr`. */
function ie(name: string, cycle: number): IeNoticeRow[] {
  const records = parse<Record<string, string>>(read(name), { columns: true });
  return records
    .filter((r) => (r.cand_id ?? '') !== '')
    .map((r) => {
      const get = (key: string) => r[key] ?? '';
      return IeNoticeRowSchema.parse({
        cycle,
        candidateId: get('cand_id'),
        spenderId: get('spe_id'),
        position: get('sup_opp') === 'S' ? 'support' : 'oppose',
        amountCents: parseCents(get('exp_amo')),
        expenditureDate: parseFecDate(get('exp_date'), 'DD-MON-YY'),
        disseminationDate: parseFecDate(get('dissem_dt'), 'DD-MON-YY'),
        fileNumber: Number(get('file_num')),
        amendment: get('amndt_ind') === '' ? null : get('amndt_ind'),
        transactionId: get('tran_id'),
        previousFileNumber: get('prev_file_num') === '' ? null : Number(get('prev_file_num')),
        electionCode: get('ele_type') === '' ? null : `${get('ele_type')}${get('fec_election_yr')}`,
      });
    });
}

function cm(name: string, cycle: number): CmRow[] {
  return read(name)
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => {
      const values = line.split('|');
      const f = (field: string) => values[CM.indexOf(field)] ?? '';
      const text = (value: string) => (value === '' ? null : value);
      return CmRowSchema.parse({
        cycle,
        committeeId: f('CMTE_ID'),
        name: f('CMTE_NM'),
        designation: text(f('CMTE_DSGN')),
        type: text(f('CMTE_TP')),
        filingFrequency: text(f('CMTE_FILING_FREQ')),
        orgType: text(f('ORG_TP')),
        connectedOrgName: text(f('CONNECTED_ORG_NM')),
        candidateId: text(f('CAND_ID')),
      });
    });
}

const coverageMap = JSON.parse(read('zz-coverage.json')) as Record<string, string>;
const filingsLog = (JSON.parse(read('zz-filings-log.json')) as unknown[]).map((entry) =>
  FilingLogEntrySchema.parse(entry),
);

/** The coverage end as WP3's makeCoverageEnd orders it: the headers map, then the filings log. */
function coverageEnd(fileNumber: number): string | null {
  return (
    coverageMap[String(fileNumber)] ??
    filingsLog.find((entry) => entry.fileNumber === fileNumber)?.coverageThrough ??
    null
  );
}

/** PIPE-money-status's spending rules, in WP3's order, without the due-date states. */
function statusFor(f: SpenderFacts): SpendStatus {
  if (f.held) {
    return 'held';
  }
  const reported = f.reportedCents;
  if ((reported === null || reported === 0) && f.periodicCents !== 0) {
    return 'over_itemised';
  }
  if (reported === null) {
    return 'partial';
  }
  const holdsEvery =
    f.periodicThrough !== null &&
    f.reportedThrough !== null &&
    f.periodicThrough >= f.reportedThrough;
  if (Math.abs(f.periodicCents - reported) * 1000 <= reported && holdsEvery) {
    return 'complete';
  }
  if ((f.periodicCents - reported) * 1000 > reported) {
    return 'over_itemised';
  }
  return 'partial';
}

// Hand-made committees and a fixture candidate.
const SPENDER = 'C99000011';
const SECOND = 'C99000012';
const PERSONLIKE = 'C99000013';
const UNION = 'C99000014';
const FIXTURE_CANDIDATE = 'H6ZZ00001';
const OFFICE = 'zz-house-01';

const fixtureCm: CmRow[] = [
  { committeeId: SPENDER, name: 'FIXTURE ACTION FUND', type: 'O' },
  { committeeId: SECOND, name: 'FIXTURE VOTERS PAC', type: 'O' },
  { committeeId: PERSONLIKE, name: 'FIXTURE PERSON', type: 'I' },
  { committeeId: UNION, name: 'FIXTURE WORKERS UNION', type: null },
].map((c) =>
  CmRowSchema.parse({
    cycle: 2026,
    committeeId: c.committeeId,
    name: c.name,
    designation: 'U',
    type: c.type,
    filingFrequency: 'Q',
    orgType: null,
    connectedOrgName: null,
    candidateId: null,
  }),
);

function inputs(over: Partial<SpendingInputs>): SpendingInputs {
  const rows = [...cm('cm26.txt', 2026), ...cm('cm24.txt', 2024), ...fixtureCm];
  return {
    loadedCycles: [2024, 2026],
    pas2: [],
    ie: [],
    commCosts: [],
    ec: [],
    cm: new Map(rows.map((row) => [`${String(row.cycle)}|${row.committeeId}`, row])),
    coveredCandidateIds: new Set([KIGGANS, STEVENS, MASSIE, FIXTURE_CANDIDATE]),
    elections: [
      {
        electionKey: 'zz-house-01|2026-05-19|primary|',
        officeKey: OFFICE,
        officeType: 'us-house',
        state: 'ZZ',
        district: '01',
        date: '2026-05-19',
        kind: 'primary',
      },
      {
        electionKey: 'zz-house-01|2026-11-03|general|',
        officeKey: OFFICE,
        officeType: 'us-house',
        state: 'ZZ',
        district: '01',
        date: '2026-11-03',
        kind: 'general',
      },
    ],
    candidateOffice: (id) => (id === FIXTURE_CANDIDATE ? OFFICE : null),
    heldSpenders: [],
    totalDisbursements: () => null,
    // DMFI PAC's total through 2026-10-14 is $3,659,734; United Democracy Project's $53,603,927.
    reportedIe: (id) =>
      id === DMFI
        ? { cents: 365_973_400, through: '2026-10-14' }
        : id === UDP
          ? { cents: 5_360_392_700, through: '2026-10-14' }
          : { cents: null, through: null },
    statusFor,
    coverageEnd,
    now: NOW,
    ...over,
  };
}

let seq = 9_700_000;
function notice(over: Partial<IeNoticeRow>): IeNoticeRow {
  seq += 1;
  return IeNoticeRowSchema.parse({
    cycle: 2026,
    candidateId: FIXTURE_CANDIDATE,
    spenderId: SPENDER,
    position: 'oppose',
    amountCents: 1_000_000,
    expenditureDate: '2026-09-01',
    disseminationDate: '2026-09-02',
    fileNumber: seq,
    amendment: 'N',
    transactionId: `FIXTURE-${String(seq)}`,
    previousFileNumber: null,
    electionCode: 'G2026',
    ...over,
  });
}
function periodic(over: Partial<CommitteeTxnRow>): CommitteeTxnRow {
  seq += 1;
  return CommitteeTxnRowSchema.parse({
    source: 'pas2',
    cycle: 2026,
    committeeId: SPENDER,
    reportType: 'Q3',
    amendment: 'N',
    electionCode: 'G2026',
    transactionType: '24A',
    entityType: 'ORG',
    date: '2026-09-15',
    amountCents: 1_000_000,
    otherId: null,
    candidateId: FIXTURE_CANDIDATE,
    fileNumber: seq,
    memo: false,
    earmark: false,
    transactionId: `FIXTURE-${String(seq)}`,
    ...over,
  });
}
function commCost(over: Partial<CommCostRow>): CommCostRow {
  return CommCostRowSchema.parse({
    cycle: 2026,
    committeeId: UNION,
    candidateId: FIXTURE_CANDIDATE,
    position: 'support',
    amountCents: 100_000,
    date: '2026-09-10',
    fileNumber: 9_600_001,
    transactionId: 'FIXTURE-F7-1',
    electionCode: 'G2026',
    ...over,
  });
}
function ecRow(over: Partial<EcInputRow>): EcInputRow {
  return {
    cycle: 2026,
    committeeId: UNION,
    candidateId: FIXTURE_CANDIDATE,
    amountCents: 50_000,
    date: '2026-09-20',
    fileNumber: 9_600_002,
    electionCode: null,
    ...over,
  };
}
const coverageWith = (extra: Record<number, string>) => (fileNumber: number) =>
  extra[fileNumber] ?? coverageEnd(fileNumber);

describe('electionOf', () => {
  it('maps the first letter and reads a four-digit year', () => {
    expect(electionOf('P2026')).toEqual({ election: 'primary', year: 2026 });
    expect(electionOf('G2024')).toEqual({ election: 'general', year: 2024 });
    expect(electionOf('R2026')).toEqual({ election: 'runoff', year: 2026 });
    expect(electionOf('S2025')).toEqual({ election: 'special', year: 2025 });
    expect(electionOf('C2026')).toEqual({ election: 'convention', year: 2026 });
    expect(electionOf('O2026')).toEqual({ election: 'other', year: 2026 });
    expect(electionOf('P')).toEqual({ election: 'primary', year: null });
    expect(electionOf(null)).toEqual({ election: 'other', year: null });
  });
});

describe('buildSpendingRows', () => {
  const dmfi = () =>
    inputs({
      pas2: pas2('pas226-dmfi-pac.txt', 2026),
      ie: ie('independent_expenditure_2026-dmfi-pac.csv', 2026),
      coveredCandidateIds: new Set([KIGGANS]),
    });

  it('the DMFI PAC case builds the row from periodic rows through the August monthly and the 2026-09-29 notice, with notice_cents 90,000,000 and spend_status partial', () => {
    const build = buildSpendingRows(dmfi());
    const facts = build.spenders.find((s) => s.committeeId === DMFI && s.cycle === 2026);
    // The August monthly (M8) ends 2026-07-31; the later M9 in the filings log holds no Schedule E row.
    expect(facts).toEqual({
      committeeId: DMFI,
      cycle: 2026,
      periodicCents: 275_971_100,
      periodicThrough: '2026-07-31',
      noticeCentsAfterCutoff: 794_854_500,
      totalCents: 275_971_100,
      candidateCount: 23,
      held: false,
      heldReason: null,
      reportedCents: 365_973_400,
      reportedThrough: '2026-10-14',
    });
    expect(build.rows).toHaveLength(1);
    expect(build.rows[0]).toMatchObject({
      source_key: `fec:2026:${KIGGANS}:${DMFI}:ie_oppose:general`,
      channel: 'ie_oppose',
      election: 'general',
      election_year: 2026,
      position: null,
      candidate_id: KIGGANS,
      committee_id: DMFI,
      gross_cents: 90_000_000,
      amount_net_cents: 90_000_000,
      notice_cents: 90_000_000,
      notices_from: '2026-09-29',
      through: '2026-09-29',
      built_from: 'ie_file',
      max_single_cents: 90_000_000,
      source_files: [2016097],
      source_url: `https://www.fec.gov/data/independent-expenditures/?committee_id=${DMFI}&candidate_id=${KIGGANS}&cycle=2026&data_type=processed&is_notice=true`,
      filer_status: 'partial',
      count: null,
      count_kind: 'none',
    });
  });

  it('a notice dated on the cut-off is not used', () => {
    const base = buildSpendingRows(dmfi());
    const onCutoff = notice({
      spenderId: DMFI,
      candidateId: KIGGANS,
      amountCents: 4_200_000,
      expenditureDate: '2026-07-30',
      disseminationDate: '2026-07-31',
    });
    const after = notice({
      spenderId: DMFI,
      candidateId: KIGGANS,
      amountCents: 1_000_000,
      expenditureDate: '2026-07-31',
      disseminationDate: '2026-08-01',
    });
    const build = buildSpendingRows({ ...dmfi(), ie: [...dmfi().ie, onCutoff, after] });
    expect(build.rows[0]?.notice_cents).toBe(91_000_000);
    expect(build.rows[0]?.notices_from).toBe('2026-08-01');
    expect(build.dropped.noticesBeforeCutoff).toBe(base.dropped.noticesBeforeCutoff + 1);
  });

  it('screens each notice against the destination election cycle before combining its parts', () => {
    const covered = notice({
      cycle: 2024,
      disseminationDate: '2024-12-31',
      expenditureDate: '2024-12-30',
    });
    const newer = notice({ disseminationDate: '2026-10-01' });
    const report = periodic({});
    const build = buildSpendingRows(
      inputs({
        coverageEnd: () => '2026-09-30',
        pas2: [report],
        ie: [covered, newer],
      }),
    );
    expect(build.dropped.noticesBeforeCutoff).toBe(1);
    expect(build.rows).toHaveLength(1);
    expect(build.rows[0]).toMatchObject({
      cycle: 2026,
      gross_cents: 2_000_000,
      notice_cents: 1_000_000,
      notices_from: '2026-10-01',
      source_files: [newer.fileNumber, report.fileNumber],
    });
  });

  it('holds a notice with an inferred election while the destination periodic end is unknown', () => {
    const report = periodic({ candidateId: 'H6ZZ00002' });
    const build = buildSpendingRows(
      inputs({
        coverageEnd: () => null,
        pas2: [report],
        ie: [
          notice({
            cycle: 2024,
            electionCode: null,
            disseminationDate: '2024-12-31',
            expenditureDate: '2024-12-30',
          }),
        ],
      }),
    );
    expect(build.dropped.noticesCutoffUnknown).toBe(1);
    expect(build.headersWanted).toContain(report.fileNumber);
    expect(build.rows).toHaveLength(0);
  });

  it('keeps a cross-cycle notice only if it clears both filing and election periods', () => {
    const report = periodic({ cycle: 2024, date: '2024-09-15', electionCode: 'G2024' });
    const current = periodic({ candidateId: 'H6ZZ00002' });
    const covered = notice({ electionCode: 'G2024', disseminationDate: '2026-09-30' });
    const later = notice({
      electionCode: 'G2024',
      disseminationDate: null,
      expenditureDate: '2026-10-01',
    });
    const build = buildSpendingRows(
      inputs({
        coverageEnd: (n) => (n === report.fileNumber ? '2024-09-30' : '2026-09-30'),
        pas2: [report, current],
        ie: [covered, later],
      }),
    );
    expect(build.dropped.noticesBeforeCutoff).toBe(1);
    expect(build.rows).toHaveLength(1);
    expect(build.rows[0]).toMatchObject({
      cycle: 2024,
      gross_cents: 2_000_000,
      notice_cents: 1_000_000,
      notices_from: '2026-10-01',
      source_files: [report.fileNumber, later.fileNumber],
    });
  });

  it('a notice of a spender whose latest periodic report has no known end is not used', () => {
    const late = periodic({
      committeeId: DMFI,
      candidateId: KIGGANS,
      reportType: '12G',
      fileNumber: 9_500_001,
      date: '2026-09-20',
    });
    const build = buildSpendingRows({ ...dmfi(), pas2: [...dmfi().pas2, late] });
    const facts = build.spenders.find((s) => s.committeeId === DMFI && s.cycle === 2026);
    expect(facts?.noticeCentsAfterCutoff).toBeNull();
    expect(facts?.periodicThrough).toBe('2026-09-20');
    expect(build.headersWanted).toContain(9_500_001);
    expect(build.rows[0]?.notice_cents).toBeNull();
    expect(build.rows[0]?.built_from).toBe('bulk_pas2');
  });

  it('a $17.7 billion row is dropped', () => {
    const build = buildSpendingRows(
      inputs({
        ie: [notice({ amountCents: 1_770_000_000_000 })],
        pas2: [
          periodic({ amountCents: 5_000_000_001 }),
          periodic({ amountCents: 5_000_000_000, candidateId: 'H6ZZ00002' }),
        ],
      }),
    );
    expect(build.dropped.overFiftyMillion).toBe(2);
    expect(build.rows).toEqual([]);
    expect(build.spenders.find((s) => s.committeeId === SPENDER)?.periodicCents).toBe(
      5_000_000_000,
    );
  });

  it('a spender with notices of $22,000,000 and $0 disbursed is held and has no rows', () => {
    const build = buildSpendingRows(
      inputs({
        ie: [notice({ amountCents: 1_200_000_000 }), notice({ amountCents: 1_000_000_000 })],
        totalDisbursements: () => 0,
      }),
    );
    expect(build.rows).toEqual([]);
    expect(build.spenders).toMatchObject([
      { committeeId: SPENDER, held: true, heldReason: 'screen' },
    ]);
    expect(build.heldQueue).toEqual([
      {
        kind: 'held_spender',
        personKey: null,
        cycle: 2026,
        candidateId: null,
        committeeId: SPENDER,
        evidence: {
          reason: 'screen',
          claimed_cents: 2_200_000_000,
          disbursed_cents: 0,
          notices: 2,
        },
      },
    ]);
  });

  it('a spender whose disbursements are not known is held by the screen', () => {
    const build = buildSpendingRows(inputs({ ie: [notice({ amountCents: 200_000_000 })] }));
    expect(build.rows).toEqual([]);
    expect(build.spenders[0]?.heldReason).toBe('screen');
  });

  it('a spender that disbursed half its claims or more, or claims $1,000,000 or less, is not held', () => {
    const half = buildSpendingRows(
      inputs({ ie: [notice({ amountCents: 200_000_000 })], totalDisbursements: () => 100_000_000 }),
    );
    expect(half.spenders[0]?.held).toBe(false);
    const small = buildSpendingRows(inputs({ ie: [notice({ amountCents: 100_000_000 })] }));
    expect(small.spenders[0]?.held).toBe(false);
    expect(small.rows).toHaveLength(1);
  });

  it('a release entry lets its rows load', () => {
    const build = buildSpendingRows(
      inputs({
        ie: [notice({ amountCents: 2_200_000_000 })],
        totalDisbursements: () => 0,
        heldSpenders: [
          { entity: `fec:${SPENDER}`, cycle: 2026, ruling: 'release', decided_on: '2026-11-30' },
        ],
      }),
    );
    expect(build.spenders[0]?.held).toBe(false);
    expect(build.heldQueue).toEqual([]);
    expect(build.rows).toHaveLength(1);
    expect(build.rows[0]).toMatchObject({ built_from: 'ie_file', gross_cents: 2_200_000_000 });
  });

  it('a hold entry holds a spender the screen passes', () => {
    const build = buildSpendingRows(
      inputs({
        pas2: [periodic({ committeeId: SECOND })],
        heldSpenders: [
          { entity: `fec:${SECOND}`, cycle: 2026, ruling: 'hold', decided_on: '2026-11-30' },
        ],
      }),
    );
    expect(build.rows).toEqual([]);
    expect(build.spenders).toMatchObject([
      { committeeId: SECOND, held: true, heldReason: 'owner_hold' },
    ]);
    expect(build.heldQueue[0]?.evidence.reason).toBe('owner_hold');
  });

  it("United Democracy Project's figures for one candidate give the periodic $10,517,811, never the sum with the notices", () => {
    const build = buildSpendingRows(
      inputs({
        pas2: pas2('pas226-united-democracy-project.txt', 2026),
        ie: ie('independent_expenditure_2026-united-democracy-project.csv', 2026),
      }),
    );
    const stevens = build.rows.filter((r) => r.candidate_id === STEVENS);
    expect(stevens).toHaveLength(1);
    expect(stevens[0]).toMatchObject({
      source_key: `fec:2026:${STEVENS}:${UDP}:ie_support:primary`,
      gross_cents: 1_051_781_100,
      amount_net_cents: 1_051_781_100,
      notice_cents: null,
      notices_from: null,
      built_from: 'bulk_pas2',
      source_files: [2000656, 2008521, 2014027],
      through: '2026-08-31',
      source_url: `https://www.fec.gov/data/independent-expenditures/?committee_id=${UDP}&candidate_id=${STEVENS}&cycle=2026&data_type=processed`,
      filer_status: 'partial',
    });
  });

  it('a 2024 primary adjustment lands in the 2023-24 row', () => {
    const build = buildSpendingRows(
      inputs({
        pas2: [
          ...pas2('pas226-united-democracy-project.txt', 2026),
          ...pas2('pas224-udp-massie.txt', 2024),
        ],
      }),
    );
    const massie = build.rows.filter((r) => r.candidate_id === MASSIE);
    expect(massie.map((r) => r.source_key)).toEqual([
      `fec:2024:${MASSIE}:${UDP}:ie_oppose:general`,
      `fec:2024:${MASSIE}:${UDP}:ie_oppose:primary`,
      `fec:2026:${MASSIE}:${UDP}:ie_oppose:primary`,
    ]);
    expect(massie[1]).toMatchObject({
      cycle: 2024,
      election_year: 2024,
      gross_cents: 15_277_300,
      voids_cents: 186_000,
      amount_net_cents: 15_091_300,
      source_files: [1791484, 1940382],
    });
    // The 2026 primary: $3,576,966, with nothing netted from 2024.
    expect(massie[2]).toMatchObject({
      gross_cents: 357_696_600,
      voids_cents: 0,
      amount_net_cents: 357_696_600,
    });
  });

  it('an adjustment for an unloaded cycle is dropped and counted', () => {
    const build = buildSpendingRows(
      inputs({ loadedCycles: [2026], pas2: pas2('pas226-united-democracy-project.txt', 2026) }),
    );
    expect(build.dropped.adjustmentsUnloaded).toBe(1);
    expect(build.rows.filter((r) => r.cycle === 2024)).toEqual([]);
    expect(build.rows.find((r) => r.candidate_id === MASSIE)?.amount_net_cents).toBe(357_696_600);
  });

  it('a notice with no election field takes the first election of the office on or after its date', () => {
    const build = buildSpendingRows(
      inputs({
        ie: [
          notice({ electionCode: null, disseminationDate: '2026-06-01' }),
          notice({ electionCode: null, disseminationDate: '2026-05-19', position: 'support' }),
          notice({
            electionCode: null,
            disseminationDate: '2026-11-04',
            candidateId: FIXTURE_CANDIDATE,
            position: 'support',
            amountCents: 7,
          }),
        ],
      }),
    );
    expect(build.rows.map((r) => [r.channel, r.election, r.election_year])).toEqual([
      ['ie_oppose', 'general', 2026],
      ['ie_support', 'primary', 2026],
    ]);
    expect(build.dropped.noElection).toBe(1);
  });

  it('a Form 7 row wins over the pas2 24F row of the same transaction', () => {
    const build = buildSpendingRows(
      inputs({
        commCosts: [commCost({})],
        pas2: [
          periodic({
            committeeId: UNION,
            transactionType: '24F',
            fileNumber: 9_600_001,
            transactionId: 'FIXTURE-F7-1',
            amountCents: 100_000,
          }),
          periodic({
            committeeId: UNION,
            transactionType: '24N',
            fileNumber: 9_600_003,
            amountCents: 30_000,
          }),
        ],
      }),
    );
    expect(build.rows.map((r) => [r.channel, r.gross_cents, r.built_from])).toEqual([
      ['comm_cost_oppose', 30_000, 'bulk_pas2'],
      ['comm_cost_support', 100_000, 'comm_cost_file'],
    ]);
    expect(build.rows[1]?.source_url).toBe(
      `https://docquery.fec.gov/cgi-bin/forms/${UNION}/9600001/`,
    );
  });

  it('an electioneering row carries CALCULATED_CANDIDATE_SHARE and no direction', () => {
    const build = buildSpendingRows(inputs({ ec: [ecRow({})] }));
    expect(build.rows).toHaveLength(1);
    expect(build.rows[0]).toMatchObject({
      source_key: `fec:2026:${FIXTURE_CANDIDATE}:${UNION}:ec:other`,
      channel: 'ec',
      position: null,
      election: 'other',
      election_year: 2026,
      gross_cents: 50_000,
      built_from: 'ec_file',
      notice_cents: null,
      source_url: `https://docquery.fec.gov/cgi-bin/forms/${UNION}/9600002/`,
    });
  });

  it('an electioneering row with no file number is dropped and counted', () => {
    const build = buildSpendingRows(
      inputs({ ec: [ecRow({ fileNumber: null, imageNumber: '202609209000000001' })] }),
    );
    expect(build.rows).toEqual([]);
    expect(build.dropped.ecNoFileNumber).toBe(1);
  });

  it('a filer with comm_cost or ec rows and no independent-expenditure facts gives those rows filer_status partial; one with facts gives them statusFor(facts)', () => {
    const without = buildSpendingRows(inputs({ commCosts: [commCost({})], ec: [ecRow({})] }));
    expect(without.rows.map((r) => r.filer_status)).toEqual(['partial', 'partial']);
    expect(without.spenders).toEqual([]);
    const withFacts = buildSpendingRows(
      inputs({
        commCosts: [commCost({})],
        ec: [ecRow({})],
        pas2: [periodic({ committeeId: UNION })],
        reportedIe: () => ({ cents: 1_000_000, through: '2026-09-30' }),
        coverageEnd: () => '2026-09-30',
      }),
    );
    expect(withFacts.rows.map((r) => [r.channel, r.filer_status])).toEqual([
      ['comm_cost_support', 'complete'],
      ['ec', 'complete'],
      ['ie_oppose', 'complete'],
    ]);
  });

  it('a type I spender and a spender absent from cm have no rows and are counted', () => {
    const build = buildSpendingRows(
      inputs({
        ie: [
          notice({ spenderId: PERSONLIKE }),
          notice({ spenderId: 'C99000099' }),
          notice({ spenderId: 'C99000099' }),
        ],
      }),
    );
    expect(build.rows).toEqual([]);
    expect(build.dropped.spenderPersonOrUnknown).toBe(3);
    expect(build.heldQueue.map((item) => [item.committeeId, item.evidence])).toEqual([
      [PERSONLIKE, { reason: 'person_or_unknown', spender_id: PERSONLIKE, rows: 1 }],
      ['C99000099', { reason: 'person_or_unknown', spender_id: 'C99000099', rows: 2 }],
    ]);
  });

  it("the spender's total and candidate count cover every candidate it named, through the cut-off", () => {
    const build = buildSpendingRows(
      inputs({
        pas2: pas2('pas226-united-democracy-project.txt', 2026),
        ie: ie('independent_expenditure_2026-united-democracy-project.csv', 2026),
      }),
    );
    const facts = build.spenders.find((s) => s.committeeId === UDP && s.cycle === 2026);
    expect(facts).toMatchObject({
      periodicCents: 5_341_464_800,
      totalCents: 5_341_464_800,
      candidateCount: 17,
      periodicThrough: '2026-08-31',
      reportedCents: 5_360_392_700,
      reportedThrough: '2026-10-14',
    });
  });

  it('no row exceeds 5,000,000,000 cents of max_single_cents; built_from is bulk_pas2 or ie_file as the row holds', () => {
    const build = buildSpendingRows(
      inputs({
        pas2: [
          ...pas2('pas226-united-democracy-project.txt', 2026),
          ...pas2('pas226-dmfi-pac.txt', 2026),
        ],
        ie: [
          ...ie('independent_expenditure_2026-united-democracy-project.csv', 2026),
          ...ie('independent_expenditure_2026-dmfi-pac.csv', 2026),
        ],
      }),
    );
    expect(build.rows.length).toBeGreaterThan(0);
    for (const r of build.rows) {
      expect(r.max_single_cents ?? 0).toBeLessThanOrEqual(5_000_000_000);
      expect(r.built_from).toBe(
        r.notice_cents === r.gross_cents && r.notice_cents !== null ? 'ie_file' : 'bulk_pas2',
      );
    }
  });

  it('every row parses with BMoneyReceiptSchema', () => {
    const build = buildSpendingRows(
      inputs({
        pas2: [
          ...pas2('pas226-united-democracy-project.txt', 2026),
          ...pas2('pas224-udp-massie.txt', 2024),
          ...pas2('pas226-dmfi-pac.txt', 2026),
        ],
        ie: [
          ...ie('independent_expenditure_2026-united-democracy-project.csv', 2026),
          ...ie('independent_expenditure_2026-dmfi-pac.csv', 2026),
        ],
        commCosts: [commCost({})],
        ec: [ecRow({})],
        coverageEnd: coverageWith({}),
      }),
    );
    for (const r of build.rows) {
      expect(BMoneyReceiptSchema.safeParse(r).success).toBe(true);
    }
    const keys = build.rows.map((r) => r.source_key);
    expect(keys).toEqual([...keys].sort());
    expect(new Set(keys).size).toBe(keys.length);
  });
});
