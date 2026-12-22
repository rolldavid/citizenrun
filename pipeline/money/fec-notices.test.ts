import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { bucketKeys } from '../lib/bucket.ts';
import { readStageMeta, readStageRows, runStage } from '../lib/runner.ts';
import type { RunContext, StageModule } from '../lib/runner.ts';
import { parseFilingsFeed, RSS_ALL_URL } from '../sources/fec/rss.ts';
import type { FeedFiling } from '../sources/fec/rss.ts';
import { fecLine, filingBytes, hdrLine } from '../sources/fec-raw/__fixtures__/zz-build-filing.ts';
import { writeStageOutput } from '../testing/filings.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import type { MemoryBucket } from '../testing/memory-bucket.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import {
  ContributionNoticeRowSchema,
  EMPTY_NOTICES,
  NOTICES_SCOPE,
  NOTICES_STAGE,
  NOTICE_FILES,
  carryNoticeFiles,
  countedContributionNotices,
  countedIeNotices,
  isPeriodicForm,
  latestNotices,
  mergeIeNotices,
  noticeFilingsOf,
  noticeFormOf,
  parseNoticeFiling,
  periodicCutoffs,
  readDailyNotices,
  readPreviousNotices,
  reconcileContributionNotices,
  reconcileIeWithBulk,
  runDailyNotices,
  runNoticesRaw,
} from './fec-notices.ts';
import type { ContributionNoticeRow, NoticeOutput } from './fec-notices.ts';
import { MAPPING, rawContext } from './raw-testing.ts';
import { IeNoticeRowSchema } from './types.ts';
import type { FilingLogEntry, IeNoticeRow } from './types.ts';

// Every committee and candidate id below is a fixture id that no filer holds, every name starts
// with "Fixture" and every address state is ZZ.
const SPENDER = 'C99999911';
const CAMPAIGN = 'C99999912';
const GIVING_PAC = 'C99999913';
const OTHER = 'C99999914';
const CANDIDATE = 'H6ZZ00001';
const RIVAL = 'H6ZZ00002';

type SeRow = {
  tx: string;
  amount: string;
  dissemination?: string;
  disbursement?: string;
  side?: string;
  candidate?: string;
  memo?: boolean;
  election?: string;
};

function f24(opts: {
  filer?: string;
  form?: 'F24N' | 'F24A';
  reportType?: string;
  amends?: number;
  version?: string;
  rows: readonly SeRow[];
}): Uint8Array {
  const filer = opts.filer ?? SPENDER;
  const version = opts.version ?? '8.5';
  return filingBytes([
    hdrLine(version, opts.amends === undefined ? '' : `FEC-${String(opts.amends)}`),
    fecLine(
      MAPPING,
      opts.form ?? 'F24N',
      {
        filer_committee_id_number: filer,
        report_type: opts.reportType ?? '24',
        committee_name: 'Fixture Action Fund',
        street_1: '1 Fixture Way',
        city: 'Fixtureville',
        state: 'ZZ',
        zip_code: '00000',
        treasurer_last_name: 'Fixture',
        treasurer_first_name: 'Treasurer',
        date_signed: '20261020',
      },
      version,
    ),
    ...opts.rows.map((row) =>
      fecLine(
        MAPPING,
        'SE',
        {
          filer_committee_id_number: filer,
          transaction_id_number: row.tx,
          entity_type: 'ORG',
          payee_organization_name: 'Fixture Media Buyer',
          payee_street_1: '2 Fixture Road',
          payee_city: 'Fixtureville',
          payee_state: 'ZZ',
          payee_zip_code: '00000',
          election_code: row.election ?? 'G2026',
          dissemination_date: row.dissemination ?? '20261021',
          expenditure_amount: row.amount,
          disbursement_date: row.disbursement ?? '20261020',
          expenditure_purpose_descrip: 'Fixture television advertising',
          support_oppose_code: row.side ?? 'O',
          candidate_id_number: row.candidate ?? CANDIDATE,
          candidate_last_name: 'Fixture',
          candidate_first_name: 'Candidate',
          memo_code: row.memo === true ? 'X' : '',
          memo_text_description: row.memo === true ? 'Fixture memo' : '',
        },
        version,
      ),
    ),
    ['TEXT', filer, 'FIXTURE-T1', '', '', 'Fixture text record'].join('\u001c'),
  ]);
}

type F65Row = {
  tx: string;
  amount: string;
  date?: string;
  entity?: string;
  givingCommittee?: string;
};

function f6(opts: {
  filer?: string;
  form?: 'F6N' | 'F6A';
  amends?: number;
  candidate?: string;
  rows: readonly F65Row[];
}): Uint8Array {
  const filer = opts.filer ?? CAMPAIGN;
  return filingBytes([
    hdrLine('8.5', opts.amends === undefined ? '' : `FEC-${String(opts.amends)}`),
    fecLine(MAPPING, opts.form ?? 'F6N', {
      filer_committee_id_number: filer,
      committee_name: 'Fixture for Congress',
      street_1: '3 Fixture Lane',
      city: 'Fixtureville',
      state: 'ZZ',
      zip_code: '00000',
      candidate_id_number: opts.candidate ?? CANDIDATE,
      candidate_last_name: 'Fixture',
      candidate_first_name: 'Candidate',
      candidate_office: 'H',
      candidate_state: 'ZZ',
      candidate_district: '01',
      signer_last_name: 'Fixture',
      signer_first_name: 'Signer',
      date_signed: '20261025',
    }),
    ...opts.rows.map((row) =>
      fecLine(MAPPING, 'F65', {
        filer_committee_id_number: filer,
        transaction_id: row.tx,
        entity_type: row.entity ?? 'IND',
        contributor_organization_name: row.entity === 'PAC' ? 'Fixture Giving PAC' : '',
        contributor_last_name: row.entity === 'PAC' ? '' : 'Fixturedonor',
        contributor_first_name: row.entity === 'PAC' ? '' : 'Pat',
        contributor_street_1: '4 Fixture Court',
        contributor_city: 'Fixtureville',
        contributor_state: 'ZZ',
        contributor_zip_code: '00000',
        contributor_fec_id: row.givingCommittee ?? '',
        contribution_date: row.date ?? '20261024',
        contribution_amount: row.amount,
        contributor_employer: 'Fixture Employer Inc',
        contributor_occupation: 'Fixture Occupation',
      }),
    ),
  ]);
}

function ieRow(partial: Partial<IeNoticeRow> & Pick<IeNoticeRow, 'transactionId'>): IeNoticeRow {
  return IeNoticeRowSchema.parse({
    cycle: 2026,
    candidateId: CANDIDATE,
    spenderId: SPENDER,
    position: 'oppose',
    amountCents: 100_000,
    expenditureDate: '2026-10-20',
    disseminationDate: '2026-10-21',
    fileNumber: 2_000_001,
    amendment: 'N',
    previousFileNumber: null,
    electionCode: 'G2026',
    ...partial,
  });
}

function f6Row(
  partial: Partial<ContributionNoticeRow> & Pick<ContributionNoticeRow, 'transactionId'>,
): ContributionNoticeRow {
  return ContributionNoticeRowSchema.parse({
    cycle: 2026,
    committeeId: CAMPAIGN,
    candidateId: CANDIDATE,
    entityType: 'IND',
    contributorCommitteeId: null,
    amountCents: 200_000,
    date: '2026-10-24',
    fileNumber: 2_000_101,
    amendment: 'N',
    previousFileNumber: null,
    ...partial,
  });
}

function logEntry(
  partial: Partial<FilingLogEntry> & Pick<FilingLogEntry, 'committeeId' | 'form'>,
): FilingLogEntry {
  return {
    fileNumber: 1_990_000,
    reportType: 'Q3',
    coverageFrom: '2026-07-01',
    coverageThrough: '2026-09-30',
    filedOn: '2026-10-15',
    seenAt: '2026-10-15T12:00:00.000Z',
    ...partial,
  };
}

const SECRETS = [
  'Fixturedonor',
  'Pat',
  'Fixtureville',
  'Fixture Court',
  'Fixture Employer',
  'Fixture Occupation',
  'Fixture Media',
  'Fixture Road',
  'Fixture memo',
  'television',
];

function holdsNoText(value: unknown): void {
  const text = JSON.stringify(value);
  for (const secret of SECRETS) {
    expect(text).not.toContain(secret);
  }
}

describe('the Form 24 reader', () => {
  it('reads each SE line as a notice row with its amount to the cent and skips memo lines', () => {
    const read = parseNoticeFiling(
      f24({
        rows: [
          { tx: 'FIXTURE-E1', amount: '1234.56' },
          { tx: 'FIXTURE-E2', amount: '250000', side: 'S', candidate: RIVAL, dissemination: '' },
          { tx: 'FIXTURE-E3', amount: '0.07', memo: true },
          { tx: 'FIXTURE-E4', amount: '99.9', dissemination: '20261022' },
        ],
      }),
      MAPPING,
      { fileNumber: 2_000_001, filedOn: '2026-10-22' },
    );
    if (read.kind !== 'ok') throw new Error(read.reason);
    expect(read.form).toBe('F24');
    expect(read.reportType).toBe('24');
    expect(read.filerCommitteeId).toBe(SPENDER);
    expect(read.contributions).toEqual([]);
    expect(read.skipped.memo).toBe(1);
    expect(read.expenditures.map((row) => [row.transactionId, row.amountCents])).toEqual([
      ['FIXTURE-E1', 123_456],
      ['FIXTURE-E2', 25_000_000],
      ['FIXTURE-E4', 9_990],
    ]);
    expect(read.expenditures[0]).toEqual({
      cycle: 2026,
      candidateId: CANDIDATE,
      spenderId: SPENDER,
      position: 'oppose',
      amountCents: 123_456,
      expenditureDate: '2026-10-20',
      disseminationDate: '2026-10-21',
      fileNumber: 2_000_001,
      amendment: 'N',
      transactionId: 'FIXTURE-E1',
      previousFileNumber: null,
      electionCode: 'G2026',
    });
    // No dissemination date: the expenditure date dates the row.
    expect(read.expenditures[1]).toMatchObject({
      position: 'support',
      candidateId: RIVAL,
      disseminationDate: null,
    });
    for (const row of read.expenditures) {
      expect(IeNoticeRowSchema.safeParse(row).success).toBe(true);
    }
    holdsNoText(read);
  });

  it('reads the 48-hour report type and names the filing an amendment replaces', () => {
    const read = parseNoticeFiling(
      f24({
        form: 'F24A',
        reportType: '48',
        amends: 2_000_001,
        rows: [{ tx: 'FIXTURE-E1', amount: '10' }],
      }),
      MAPPING,
      { fileNumber: 2_000_009 },
    );
    if (read.kind !== 'ok') throw new Error(read.reason);
    expect(read.reportType).toBe('48');
    expect(read.amendment).toBe('A');
    expect(read.amendsFileNumber).toBe(2_000_001);
    expect(read.expenditures[0]).toMatchObject({ amendment: 'A', previousFileNumber: 2_000_001 });
  });

  it('counts a line without a candidate, a side or a transaction id instead of guessing one', () => {
    const read = parseNoticeFiling(
      f24({
        rows: [
          { tx: 'FIXTURE-E1', amount: '10', candidate: '' },
          { tx: 'FIXTURE-E2', amount: '10', side: '' },
          { tx: '', amount: '10' },
          { tx: 'FIXTURE-E4', amount: '10', dissemination: '', disbursement: '' },
        ],
      }),
      MAPPING,
      { fileNumber: 2_000_001, filedOn: null },
    );
    if (read.kind !== 'ok') throw new Error(read.reason);
    expect(read.expenditures).toEqual([]);
    expect(read.skipped).toEqual({
      memo: 0,
      undated: 1,
      noCandidate: 1,
      badPosition: 1,
      noTransactionId: 1,
    });
  });

  it('fails the filing on an amount that is not dollars and cents, never rounding it', () => {
    for (const amount of ['12.345', '1,000.00', '1e3', '$5', 'abc']) {
      const read = parseNoticeFiling(f24({ rows: [{ tx: 'FIXTURE-E1', amount }] }), MAPPING, {
        fileNumber: 2_000_001,
      });
      expect(read).toEqual({ kind: 'error', reason: 'amount_format', line: 3 });
    }
  });

  it('refuses a filing that is not a notice and a format version it does not map', () => {
    const f3x = filingBytes([
      hdrLine(),
      fecLine(MAPPING, 'F3XN', { filer_committee_id_number: SPENDER, report_code: 'Q3' }),
    ]);
    expect(parseNoticeFiling(f3x, MAPPING, { fileNumber: 1 })).toEqual({
      kind: 'error',
      reason: 'not_a_notice',
      line: 2,
    });
    const old = filingBytes(['HDR\u001cFEC\u001c7.0\u001cFixture\u001c1.0', 'F24N\u001cC99999911']);
    expect(parseNoticeFiling(old, MAPPING, { fileNumber: 1 })).toMatchObject({
      kind: 'error',
      reason: 'version_unsupported',
    });
    expect(parseNoticeFiling(new Uint8Array(), MAPPING, { fileNumber: 1 })).toMatchObject({
      kind: 'error',
      reason: 'malformed_line',
    });
  });
});

describe('the Form 6 reader', () => {
  it('keeps ids, dates and cents of each contribution and drops every name, address and job', () => {
    const read = parseNoticeFiling(
      f6({
        rows: [
          { tx: 'FIXTURE-C1', amount: '3300' },
          { tx: 'FIXTURE-C2', amount: '5000.00', entity: 'PAC', givingCommittee: GIVING_PAC },
          // A person's FEC id is never kept, whatever the line holds.
          { tx: 'FIXTURE-C3', amount: '1000.01', entity: 'CAN', givingCommittee: 'H6ZZ00003' },
          { tx: 'FIXTURE-C4', amount: '1500', entity: 'XYZ' },
        ],
      }),
      MAPPING,
      { fileNumber: 2_000_101 },
    );
    if (read.kind !== 'ok') throw new Error(read.reason);
    expect(read.form).toBe('F6');
    expect(read.reportType).toBe('48');
    expect(read.candidateId).toBe(CANDIDATE);
    expect(read.expenditures).toEqual([]);
    expect(read.contributions).toEqual([
      f6Row({ transactionId: 'FIXTURE-C1', amountCents: 330_000 }),
      f6Row({
        transactionId: 'FIXTURE-C2',
        amountCents: 500_000,
        entityType: 'PAC',
        contributorCommitteeId: GIVING_PAC,
      }),
      f6Row({ transactionId: 'FIXTURE-C3', amountCents: 100_001, entityType: 'CAN' }),
      f6Row({ transactionId: 'FIXTURE-C4', amountCents: 150_000, entityType: null }),
    ]);
    holdsNoText(read);
  });

  it('counts an undated contribution and fails the filing on a bad date', () => {
    const undated = parseNoticeFiling(
      f6({ rows: [{ tx: 'FIXTURE-C1', amount: '1000', date: '' }] }),
      MAPPING,
      { fileNumber: 2_000_101 },
    );
    if (undated.kind !== 'ok') throw new Error(undated.reason);
    expect(undated.contributions).toEqual([]);
    expect(undated.skipped.undated).toBe(1);
    expect(
      parseNoticeFiling(
        f6({ rows: [{ tx: 'FIXTURE-C1', amount: '1000', date: '20261340' }] }),
        MAPPING,
        {
          fileNumber: 2_000_101,
        },
      ),
    ).toEqual({ kind: 'error', reason: 'malformed_line', line: 3 });
  });

  it('reads an amendment as replacing the filing its report id names', () => {
    const read = parseNoticeFiling(
      f6({ form: 'F6A', amends: 2_000_101, rows: [{ tx: 'FIXTURE-C1', amount: '1000' }] }),
      MAPPING,
      { fileNumber: 2_000_150 },
    );
    if (read.kind !== 'ok') throw new Error(read.reason);
    expect(read.contributions[0]).toMatchObject({ amendment: 'A', previousFileNumber: 2_000_101 });
  });
});

describe('the feed', () => {
  it('knows the notice forms and no other', () => {
    expect(['F6', 'F6N', 'F6A', 'f6n'].map(noticeFormOf)).toEqual(['F6', 'F6', 'F6', 'F6']);
    expect(['F24', 'F24N', 'F24A'].map(noticeFormOf)).toEqual(['F24', 'F24', 'F24']);
    expect(['F65', 'F3XN', 'F5N', 'F2N', 'F6X', 'F241'].map(noticeFormOf)).toEqual([
      null,
      null,
      null,
      null,
      null,
      null,
    ]);
  });

  it('selects the Form 6 and Form 24 filings of a saved feed, oldest first, each once', async () => {
    const xml = Buffer.from(
      (
        await readSavedSample(
          join(import.meta.dirname, '..', 'sources', 'fec', '__fixtures__', 'rss-all.xml'),
        )
      ).bytes,
    ).toString('utf8');
    const { filings } = parseFilingsFeed(xml);
    const notices = noticeFilingsOf([...filings, ...filings]);
    expect(notices).toHaveLength(32);
    expect(new Set(notices.map((filing) => filing.formType))).toEqual(
      new Set(['F6N', 'F6A', 'F24N', 'F24A']),
    );
    const numbers = notices.map((filing) => filing.fileNumber);
    expect(numbers).toEqual([...new Set(numbers)].sort((a, b) => a - b));
    expect(notices.find((filing) => filing.fileNumber === 2_050_687)).toMatchObject({
      committeeId: 'C00944389',
      formType: 'F24A',
    });
  });
});

describe('deduplication against the periodic reports', () => {
  it('replaces an amended filing whole and keeps each transaction at its highest file number', () => {
    const rows = [
      ieRow({ transactionId: 'FIXTURE-E1', fileNumber: 2_000_001 }),
      ieRow({ transactionId: 'FIXTURE-E2', fileNumber: 2_000_001 }),
      ieRow({
        transactionId: 'FIXTURE-E1',
        fileNumber: 2_000_009,
        previousFileNumber: 2_000_001,
        amountCents: 120_000,
      }),
      ieRow({ transactionId: 'FIXTURE-E3', fileNumber: 2_000_020 }),
      ieRow({ transactionId: 'FIXTURE-E3', fileNumber: 2_000_030 }),
      ieRow({ transactionId: 'FIXTURE-E3', spenderId: OTHER, fileNumber: 2_000_010 }),
    ];
    const latest = latestNotices(rows, (row) => row.spenderId);
    expect(latest.superseded).toBe(3);
    expect(latest.rows.map((row) => [row.spenderId, row.transactionId, row.fileNumber])).toEqual([
      [SPENDER, 'FIXTURE-E1', 2_000_009],
      [SPENDER, 'FIXTURE-E3', 2_000_030],
      [OTHER, 'FIXTURE-E3', 2_000_010],
    ]);
  });

  it('takes the cut-off from the periodic reports of the filings log only', () => {
    expect(
      ['F3N', 'F3A', 'F3T', 'F3', 'F3XN', 'F3XA', 'F3XT', 'F3PN', 'F3PA'].every(isPeriodicForm),
    ).toBe(true);
    expect(['F3L', 'F3LN', 'F24N', 'F6N', 'F1N', 'F99', 'F5N'].some(isPeriodicForm)).toBe(false);
    const cutoffs = periodicCutoffs([
      logEntry({ committeeId: CAMPAIGN, form: 'F3N', coverageThrough: '2026-09-30' }),
      logEntry({
        committeeId: CAMPAIGN,
        form: 'F3N',
        reportType: '12G',
        coverageThrough: '2026-10-14',
        fileNumber: 2_000_050,
      }),
      logEntry({
        committeeId: CAMPAIGN,
        form: 'F6N',
        coverageThrough: null,
        filedOn: '2026-10-30',
      }),
      logEntry({ committeeId: CAMPAIGN, form: 'F3LN', coverageThrough: '2026-12-31' }),
      // A pre-general report on file without a known coverage end, filed after the last known end.
      logEntry({ committeeId: OTHER, form: 'F3XN', coverageThrough: '2026-09-30' }),
      logEntry({ committeeId: OTHER, form: 'F3XN', coverageThrough: null, filedOn: '2026-10-22' }),
      // One filed before the last known end does not hide the cut-off.
      logEntry({ committeeId: SPENDER, form: 'F3XN', coverageThrough: '2026-10-14' }),
      logEntry({
        committeeId: SPENDER,
        form: 'F3XA',
        coverageThrough: null,
        filedOn: '2026-10-10',
      }),
    ]);
    expect(cutoffs.get(CAMPAIGN)).toEqual({ through: '2026-10-14', known: true });
    expect(cutoffs.get(OTHER)).toEqual({ through: '2026-09-30', known: false });
    expect(cutoffs.get(SPENDER)).toEqual({ through: '2026-10-14', known: true });
    expect(cutoffs.has(GIVING_PAC)).toBe(false);
  });

  it('counts a Form 6 contribution only until a periodic report holds it', () => {
    const cutoffs = periodicCutoffs([
      logEntry({
        committeeId: CAMPAIGN,
        form: 'F3N',
        reportType: '12G',
        coverageThrough: '2026-10-14',
      }),
      logEntry({ committeeId: OTHER, form: 'F3N', coverageThrough: '2026-09-30' }),
      logEntry({ committeeId: OTHER, form: 'F3N', coverageThrough: null, filedOn: '2026-10-25' }),
    ]);
    const rows = [
      f6Row({ transactionId: 'FIXTURE-C1', date: '2026-10-14' }),
      f6Row({ transactionId: 'FIXTURE-C2', date: '2026-10-15' }),
      f6Row({ transactionId: 'FIXTURE-C3', date: '2026-10-20' }),
      f6Row({ transactionId: 'FIXTURE-C4', date: '2026-10-20', committeeId: OTHER }),
      f6Row({ transactionId: 'FIXTURE-C5', date: '2026-10-20', committeeId: GIVING_PAC }),
      f6Row({ transactionId: 'FIXTURE-C2', date: '2026-10-15', fileNumber: 2_000_090 }),
    ];
    const counted = countedContributionNotices(rows, {
      cutoffs,
      periodicTransactionIds: new Map([[CAMPAIGN, new Set(['FIXTURE-C3'])]]),
    });
    expect(counted.rows.map((row) => [row.committeeId, row.transactionId])).toEqual([
      [CAMPAIGN, 'FIXTURE-C2'],
      [GIVING_PAC, 'FIXTURE-C5'],
    ]);
    expect(counted.rows[0]?.fileNumber).toBe(2_000_101);
    expect(counted.dropped).toEqual({
      superseded: 1,
      beforeCutoff: 1,
      cutoffUnknown: 1,
      inPeriodic: 1,
    });
    const total = counted.rows.reduce((sum, row) => sum + row.amountCents, 0);
    expect(total).toBe(400_000);
  });

  it('counts a Form 24 notice by its dissemination date, else its expenditure date', () => {
    const cutoffs = periodicCutoffs([
      logEntry({
        committeeId: SPENDER,
        form: 'F3XN',
        reportType: '12G',
        coverageThrough: '2026-10-14',
      }),
    ]);
    const counted = countedIeNotices(
      [
        ieRow({
          transactionId: 'FIXTURE-E1',
          expenditureDate: '2026-10-10',
          disseminationDate: '2026-10-16',
        }),
        ieRow({
          transactionId: 'FIXTURE-E2',
          expenditureDate: '2026-10-10',
          disseminationDate: null,
        }),
        ieRow({
          transactionId: 'FIXTURE-E3',
          expenditureDate: '2026-10-15',
          disseminationDate: '2026-10-14',
        }),
        ieRow({ transactionId: 'FIXTURE-E4', expenditureDate: null, disseminationDate: null }),
        ieRow({ transactionId: 'FIXTURE-E5', disseminationDate: '2026-10-30' }),
      ],
      { cutoffs, periodicTransactionIds: new Map([[SPENDER, new Set(['FIXTURE-E5'])]]) },
    );
    expect(counted.rows.map((row) => row.transactionId)).toEqual(['FIXTURE-E1']);
    expect(counted.dropped).toEqual({
      superseded: 0,
      beforeCutoff: 3,
      cutoffUnknown: 0,
      inPeriodic: 1,
    });
  });
});

describe('reconciliation to the cent', () => {
  it('matches posted Form 24 rows to the independent-expenditure file and reports a one-cent difference', () => {
    const efiled = [
      ieRow({ transactionId: 'FIXTURE-E1', amountCents: 123_456 }),
      ieRow({ transactionId: 'FIXTURE-E2', amountCents: 25_000_000 }),
      ieRow({ transactionId: 'FIXTURE-E3', amountCents: 9_990 }),
      ieRow({ transactionId: 'FIXTURE-E4', amountCents: 500, fileNumber: 2_000_002 }),
    ];
    const bulk = [
      ieRow({ transactionId: 'FIXTURE-E1', amountCents: 123_456 }),
      ieRow({ transactionId: 'FIXTURE-E2', amountCents: 25_000_000 }),
      ieRow({ transactionId: 'FIXTURE-E3', amountCents: 9_991 }),
      ieRow({ transactionId: 'FIXTURE-E9', amountCents: 700 }),
    ];
    const result = reconcileIeWithBulk(efiled, bulk);
    expect(result.matched).toBe(2);
    expect(result.matchedCents).toBe(25_123_456);
    expect(result.noticeCents).toBe(25_133_946);
    expect(result.mismatches).toEqual([
      {
        committeeId: SPENDER,
        fileNumber: 2_000_001,
        transactionId: 'FIXTURE-E3',
        noticeCents: 9_990,
        reportedCents: 9_991,
        differenceCents: -1,
      },
    ]);
    expect(result.noticeOnly).toBe(1);
    expect(result.reportedOnly).toBe(1);
  });

  it('matches Form 6 contributions to the periodic report rows of the same transactions', () => {
    const notices = [
      f6Row({ transactionId: 'FIXTURE-C1', amountCents: 330_000 }),
      f6Row({ transactionId: 'FIXTURE-C2', amountCents: 100_001 }),
      f6Row({ transactionId: null, amountCents: 50_000 }),
    ];
    const periodic = [
      // One contribution reported in two parts on the periodic report still matches its notice.
      { committeeId: CAMPAIGN, transactionId: 'FIXTURE-C1', amountCents: 230_000 },
      { committeeId: CAMPAIGN, transactionId: 'FIXTURE-C1', amountCents: 100_000 },
      { committeeId: CAMPAIGN, transactionId: 'FIXTURE-C2', amountCents: 100_000 },
      { committeeId: OTHER, transactionId: 'FIXTURE-C2', amountCents: 100_001 },
    ];
    const result = reconcileContributionNotices(notices, periodic);
    expect(result.matched).toBe(1);
    expect(result.mismatches).toEqual([
      expect.objectContaining({ transactionId: 'FIXTURE-C2', differenceCents: 1 }),
    ]);
    expect(result.noticeOnly).toBe(0);
    expect(result.reportedOnly).toBe(1);
  });

  it('adds a posted filing the independent-expenditure file does not hold, and never one it holds', () => {
    const bulk = [ieRow({ transactionId: 'FIXTURE-E1', fileNumber: 2_000_001 })];
    const efiled = [
      ieRow({ transactionId: 'FIXTURE-E1', fileNumber: 2_000_001 }),
      ieRow({ transactionId: 'FIXTURE-E2', fileNumber: 2_000_001 }),
      ieRow({ transactionId: 'FIXTURE-E5', fileNumber: 2_000_002, amountCents: 77 }),
    ];
    const merged = mergeIeNotices(bulk, efiled);
    expect(merged.added).toBe(1);
    expect(merged.heldByFile).toBe(2);
    expect(merged.rows.map((row) => [row.fileNumber, row.transactionId])).toEqual([
      [2_000_001, 'FIXTURE-E1'],
      [2_000_002, 'FIXTURE-E5'],
    ]);
  });
});

function feedItem(filing: { committeeId: string; fileNumber: number; formType: string }): string {
  return [
    '<item>',
    `<title>New filing</title>`,
    `<description>&lt;p&gt;Fixture&lt;/p&gt;*********CommitteeId: ${filing.committeeId} | FilingId: ${String(filing.fileNumber)} | FormType: ${filing.formType} | CoverageFrom:  | CoverageThrough:  | ReportType: *********</description>`,
    '<pubDate>Fri, 23 Oct 2026 14:00:00 GMT</pubDate>',
    '</item>',
  ].join('');
}

function feedXml(
  filings: readonly { committeeId: string; fileNumber: number; formType: string }[],
): string {
  return `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>Fixture</title>${filings.map(feedItem).join('')}</channel></rss>`;
}

function feedFiling(committeeId: string, fileNumber: number, formType: string): FeedFiling {
  return {
    committeeId,
    fileNumber,
    formType,
    coverageFrom: null,
    coverageThrough: null,
    reportType: null,
    publishedAt: null,
    filedOn: null,
  };
}

function rawKeys(bucket: MemoryBucket): string[] {
  return [...bucket.keys()].filter((key) => key.startsWith(bucketKeys.rawFecFilingsPrefix()));
}

describe('the daily read', () => {
  const posted = new Map<number, Uint8Array>([
    [
      2_000_001,
      f24({
        rows: [
          { tx: 'FIXTURE-E1', amount: '1234.56' },
          { tx: 'FIXTURE-E2', amount: '0.07' },
        ],
      }),
    ],
    [2_000_101, f6({ rows: [{ tx: 'FIXTURE-C1', amount: '3300' }] })],
    [2_000_200, f24({ filer: OTHER, rows: [{ tx: 'FIXTURE-E1', amount: '5' }] })],
    [2_000_300, f24({ filer: 'C99999915', rows: [{ tx: 'FIXTURE-E1', amount: '12.345' }] })],
  ]);

  it('reads each new notice filing once, deletes its raw file and retries one it could not fetch', async () => {
    const bucket = createMemoryBucket();
    const { ctx, requests, events } = await rawContext(bucket, posted);
    const feed = [
      feedFiling(SPENDER, 2_000_001, 'F24N'),
      feedFiling(CAMPAIGN, 2_000_101, 'F6N'),
      // The feed names another filer than the filing does.
      feedFiling(SPENDER, 2_000_200, 'F24N'),
      feedFiling('C99999915', 2_000_300, 'F24N'),
      feedFiling(GIVING_PAC, 2_000_400, 'F24N'),
      feedFiling(GIVING_PAC, 2_000_500, 'F3XN'),
    ];
    const first = await readDailyNotices(ctx, { mapping: MAPPING, feed, previous: EMPTY_NOTICES });
    expect(first.stoppedBy).toBeNull();
    expect(first.counts).toMatchObject({
      inFeed: 5,
      alreadyRead: 0,
      read: 2,
      parseErrors: 1,
      filerMismatches: 1,
      unavailable: 1,
      pending: 0,
      contributions: 1,
      expenditures: 2,
    });
    expect(
      first.output.filings.map((entry) => [entry.fileNumber, entry.form, entry.status, entry.rows]),
    ).toEqual([
      [2_000_001, 'F24', 'read', 2],
      [2_000_101, 'F6', 'read', 1],
      [2_000_200, 'F24', 'filer_mismatch', 0],
      [2_000_300, 'F24', 'parse_error', 0],
      [2_000_400, 'F24', 'unavailable', 0],
    ]);
    expect(first.output.expenditures.map((row) => row.amountCents)).toEqual([123_456, 7]);
    expect(first.output.contributions.map((row) => row.amountCents)).toEqual([330_000]);
    expect(rawKeys(bucket)).toEqual([]);
    expect(requests().filter((url) => url.includes('/dcdev/posted/'))).toHaveLength(5);
    holdsNoText(first.output);
    holdsNoText(events());

    const again = await rawContext(bucket, posted);
    const second = await readDailyNotices(again.ctx, {
      mapping: MAPPING,
      feed,
      previous: first.output,
    });
    expect(second.counts).toMatchObject({ inFeed: 5, alreadyRead: 4, unavailable: 1, read: 0 });
    expect(again.requests().filter((url) => url.includes('/dcdev/posted/'))).toEqual([
      'https://docquery.fec.gov/dcdev/posted/2000400.fec',
    ]);
    expect(second.output.expenditures).toEqual(first.output.expenditures);
    expect(second.output.contributions).toEqual(first.output.contributions);
  });

  it('stops at the run limit and at a refusal, leaving the rest for the next run', async () => {
    const feed = [feedFiling(SPENDER, 2_000_001, 'F24N'), feedFiling(CAMPAIGN, 2_000_101, 'F6N')];
    const limited = await rawContext(createMemoryBucket(), posted);
    const one = await readDailyNotices(limited.ctx, {
      mapping: MAPPING,
      feed,
      previous: EMPTY_NOTICES,
      maxFilings: 1,
    });
    expect(one.stoppedBy).toBe('limit');
    expect(one.counts.pending).toBe(1);
    expect(one.output.filings.map((entry) => entry.fileNumber)).toEqual([2_000_001]);

    const refusedBucket = createMemoryBucket();
    const refused = await rawContext(refusedBucket, posted, { refused: new Set([2_000_001]) });
    const none = await readDailyNotices(refused.ctx, {
      mapping: MAPPING,
      feed,
      previous: EMPTY_NOTICES,
    });
    expect(none.stoppedBy).toBe('refused');
    expect(none.counts.pending).toBe(2);
    expect(none.output.filings).toEqual([]);
    expect(rawKeys(refusedBucket)).toEqual([]);

    const controller = new AbortController();
    controller.abort();
    const stopped = await rawContext(createMemoryBucket(), posted);
    const halted = await readDailyNotices(stopped.ctx, {
      mapping: MAPPING,
      feed,
      previous: EMPTY_NOTICES,
      signal: controller.signal,
    });
    expect(halted.stoppedBy).toBe('signal');
    expect(stopped.requests()).toEqual([]);
  });

  it('writes the notices through the runner and carries them into the next run', async () => {
    const bucket = createMemoryBucket();
    const xml = feedXml([
      { committeeId: SPENDER, fileNumber: 2_000_001, formType: 'F24N' },
      { committeeId: CAMPAIGN, fileNumber: 2_000_101, formType: 'F6N' },
    ]);
    const other = (url: URL) =>
      url.href === RSS_ALL_URL
        ? { status: 200, headers: { 'content-type': 'application/rss+xml' }, body: xml }
        : null;
    const runOnce = async (): Promise<{ ctx: RunContext; requests: () => string[] }> => {
      const made = await rawContext(bucket, posted, { other });
      const module: StageModule = {
        id: 's07-money-raw',
        milestone: 12,
        blockingChecks: [],
        states: () => Promise.resolve(['ZZ']),
        async run(ctx, state, opts) {
          const ran = await runDailyNotices(ctx, {
            stage: 's07-money-raw',
            scope: state,
            mapping: MAPPING,
            out: opts.out,
            dryRun: opts.dryRun,
          });
          return { files: ran.files, checks: ran.checks, datasets: {} };
        },
      };
      const result = await runStage(module, made.ctx, ['ZZ'], { dryRun: false });
      expect(result.exitCode).toBe(0);
      return made;
    };
    expect(
      await readPreviousNotices((await rawContext(bucket, posted)).ctx, 's07-money-raw', 'ZZ'),
    ).toEqual(EMPTY_NOTICES);
    const first = await runOnce();
    expect(first.requests().filter((url) => url.includes('/dcdev/posted/'))).toHaveLength(2);
    const held: NoticeOutput = await readPreviousNotices(first.ctx, 's07-money-raw', 'ZZ');
    expect(held.filings.map((entry) => entry.status)).toEqual(['read', 'read']);
    expect(held.expenditures.map((row) => row.amountCents)).toEqual([123_456, 7]);
    expect(held.contributions.map((row) => row.amountCents)).toEqual([330_000]);
    const names = [...bucket.keys()].filter((key) => key.includes('/ZZ/')).join(' ');
    for (const file of Object.values(NOTICE_FILES)) {
      expect(names).toContain(file);
    }

    const second = await runOnce();
    expect(second.requests().filter((url) => url.includes('/dcdev/posted/'))).toEqual([]);
    expect(await readPreviousNotices(second.ctx, 's07-money-raw', 'ZZ')).toEqual(held);
  });
  it("money-raw --notices keeps the raw output's other files, and the weekly raw run keeps its notice files", async () => {
    const bucket = createMemoryBucket();
    const raw = { committeeId: CAMPAIGN, fileNumber: 1, cycle: 2026 };
    await writeStageOutput(bucket, NOTICES_STAGE, NOTICES_SCOPE, {
      rows_2026: [raw],
      own_spending_2026: [{ ...raw, fileNumber: 2 }],
    });
    const xml = feedXml([
      { committeeId: SPENDER, fileNumber: 2_000_001, formType: 'F24N' },
      { committeeId: CAMPAIGN, fileNumber: 2_000_101, formType: 'F6N' },
    ]);
    const other = (url: URL) =>
      url.href === RSS_ALL_URL
        ? { status: 200, headers: { 'content-type': 'application/rss+xml' }, body: xml }
        : null;
    const made = await rawContext(bucket, posted, { other });
    expect(await runNoticesRaw(made.ctx, { mapping: MAPPING })).toBe(0);
    const meta = await readStageMeta(bucket, NOTICES_STAGE, NOTICES_SCOPE);
    expect(meta?.files.map((file) => file.name).sort()).toEqual(
      ['own_spending_2026', 'rows_2026', ...Object.values(NOTICE_FILES)].sort(),
    );
    const rows = async (name: string): Promise<unknown[]> => {
      const out: unknown[] = [];
      for await (const row of readStageRows(
        bucket,
        NOTICES_STAGE,
        NOTICES_SCOPE,
        name,
        z.record(z.string(), z.unknown()),
      )) {
        out.push(row);
      }
      return out;
    };
    expect(await rows('rows_2026')).toEqual([raw]);
    expect(await rows('own_spending_2026')).toEqual([{ ...raw, fileNumber: 2 }]);
    const held = await readPreviousNotices(made.ctx, NOTICES_STAGE, NOTICES_SCOPE);
    expect(held.contributions.map((row) => row.amountCents)).toEqual([330_000]);
    expect(held.expenditures.map((row) => row.amountCents)).toEqual([123_456, 7]);

    // A run of the raw stage that rewrites its own files carries the notice files as they were.
    const weekly: StageModule = {
      id: NOTICES_STAGE,
      milestone: 14,
      blockingChecks: [],
      states: () => Promise.resolve([NOTICES_SCOPE]),
      async run(ctx, _state, opts) {
        const files = [await opts.out.writeRows('rows_2026', [{ ...raw, fileNumber: 3 }])];
        files.push(...(await carryNoticeFiles(ctx, opts.out)));
        return { files, checks: [], datasets: {} };
      },
    };
    const before = new Map(meta?.files.map((file) => [file.name, file.sha256]));
    expect((await runStage(weekly, made.ctx, [NOTICES_SCOPE], { dryRun: false })).exitCode).toBe(0);
    const after = await readStageMeta(bucket, NOTICES_STAGE, NOTICES_SCOPE);
    for (const name of Object.values(NOTICE_FILES)) {
      expect(after?.files.find((file) => file.name === name)?.sha256, name).toBe(before.get(name));
    }
    expect(await readPreviousNotices(made.ctx, NOTICES_STAGE, NOTICES_SCOPE)).toEqual(held);
    expect(await rows('rows_2026')).toEqual([{ ...raw, fileNumber: 3 }]);
  });
});
