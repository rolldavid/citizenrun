import { join } from 'node:path';
import { spendingAgreement } from '@citizenrun/shared/funding';
import type { SpendingPurpose } from '@citizenrun/shared/funding';
import { BMoneySpendingLineSchema, BMoneySpendingPayeeSchema } from '@citizenrun/shared/kinds';
import type { BMoneySpendingLine } from '@citizenrun/shared/kinds';
import { describe, expect, it } from 'vitest';
import { normalisePurposeText } from '../lib/data-files-spending.ts';
import type { SpendingPurposeMap } from '../lib/data-files-spending.ts';
import {
  OPPEXP_FIELDS,
  oppexpCents,
  parseOppexp,
  parseOppexpFilings,
} from '../sources/fec/oppexp.ts';
import type { OppexpFilingRow, OppexpRow } from '../sources/fec/oppexp.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import { collect, linesOf } from './bulk-test-support.ts';
import { emptyMoneyRows } from './bundle-rows.ts';
import { gate18 } from './bundle-spending.ts';
import {
  buildOwnSpendingCycle,
  campaignCommittees,
  filerSecondSource,
  ownLinesOf,
  rawFilingsInUse,
  spendingQueue,
  supersededFileNumbers,
} from './own-spending.ts';
import type { CycleBuild, CycleInput } from './own-spending.ts';
import { payeeOf } from './payees.ts';
import type { OwnSpendingRawFiling } from './raw-own-spending.ts';
import type { BFinanceFilerLink } from './types.ts';

const FILE = join(
  import.meta.dirname,
  '..',
  'sources',
  'fec',
  '__fixtures__',
  'oppexp',
  'oppexp26.excerpt.txt',
);
const CHECKED_AT = '2026-12-20T12:00:00.000Z';
const A = 'C99000001';
const B = 'C99000002';
const BOTH = new Set([A, B]);

type ExcerptLine = {
  committeeId: string;
  fileNumber: number;
  memo: boolean;
  category: string;
  purpose: string;
  cents: number;
};

async function excerptText(): Promise<string> {
  return Buffer.from((await readSavedSample(FILE)).bytes).toString('utf8');
}

/** The excerpt's lines by the field positions of the source entry, for the expected sums. */
function excerptLines(text: string): ExcerptLine[] {
  return text
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => {
      const v = line.split('|');
      return {
        committeeId: v[0] ?? '',
        fileNumber: Number(v[22]),
        memo: v[18] === 'X',
        category: v[16] ?? '',
        purpose: v[15] ?? '',
        cents: oppexpCents(v[13] ?? ''),
      };
    });
}

async function fromExcerpt(
  overrides: Partial<Omit<CycleInput, 'rows' | 'filings'>> & { map?: SpendingPurposeMap } = {},
): Promise<{ build: CycleBuild; filings: OppexpFilingRow[]; text: string }> {
  const text = await excerptText();
  const committees = overrides.committees ?? BOTH;
  const filings = await collect(parseOppexpFilings(linesOf(text), 2026, OPPEXP_FIELDS));
  const build = await buildOwnSpendingCycle({
    cycle: 2026,
    committees,
    filings,
    rows: parseOppexp(linesOf(text), 2026, OPPEXP_FIELDS, {
      map: overrides.map ?? new Map(),
      committees,
    }),
    raw: overrides.raw ?? [],
    secondSource: overrides.secondSource ?? new Map(),
    coverage: overrides.coverage ?? (() => null),
    checkedAt: CHECKED_AT,
  });
  return { build, filings, text };
}

function lineOf(
  lines: readonly BMoneySpendingLine[],
  committeeId: string,
  purpose: SpendingPurpose,
): BMoneySpendingLine | undefined {
  return lines.find((line) => line.fec_committee_id === committeeId && line.purpose === purpose);
}

let sub = 0;
function row(
  p: Partial<OppexpRow> & { committeeId: string; fileNumber: number; amountCents: number },
): OppexpRow {
  sub += 1;
  return {
    cycle: 2026,
    reportYear: 2026,
    reportType: 'Q1',
    amendment: 'N',
    date: '2026-03-01',
    category: '004',
    purpose: 'advertising',
    basis: 'filed_code',
    payee: payeeOf('ORG', `Fixture Vendor ${String(sub % 3)}`, null),
    ...p,
  };
}

function filingsOf(rows: readonly OppexpRow[]): OppexpFilingRow[] {
  const out = new Map<number, OppexpFilingRow>();
  for (const r of rows) {
    out.set(r.fileNumber, {
      cycle: 2026,
      committeeId: r.committeeId,
      fileNumber: r.fileNumber,
      reportYear: r.reportYear,
      reportType: r.reportType,
      amendment: r.amendment,
      form: 'F3',
      firstDate: r.date,
      lastDate: r.date,
      rows: 1,
      memoRows: 0,
    });
  }
  return [...out.values()];
}

function synthetic(rows: OppexpRow[], extra: Partial<CycleInput> = {}): Promise<CycleBuild> {
  return buildOwnSpendingCycle({
    cycle: 2026,
    committees: new Set(rows.map((r) => r.committeeId)),
    filings: filingsOf(rows),
    rows,
    raw: [],
    secondSource: new Map(),
    coverage: () => null,
    checkedAt: CHECKED_AT,
    ...extra,
  });
}

function rawFiling(
  p: Partial<OwnSpendingRawFiling> & { fileNumber: number },
): OwnSpendingRawFiling {
  return {
    committeeId: A,
    cycle: 2026,
    form: 'F3N',
    amends: null,
    coverageFrom: '2026-10-01',
    coverageThrough: '2026-10-14',
    readAt: CHECKED_AT,
    selfTest: { summaryCents: 50_000, rowsCents: 50_000, differenceCents: 0 },
    groups: [
      {
        purpose: 'advertising',
        basis: 'filed_code',
        amountCents: 50_000,
        count: 2,
        through: '2026-10-12',
        organisations: [
          {
            name: 'Fixture Vendor 9',
            entity: 'ORG',
            amountCents: 50_000,
            count: 2,
            latestDate: '2026-10-12',
          },
        ],
        individualCents: 0,
        individualRows: 0,
        individualsSeen: 0,
      },
    ],
    ...p,
  };
}

describe('own spending by purpose (PIPE-money-own-spending)', () => {
  it('a coded row takes its filed purpose', async () => {
    const { build, text } = await fromExcerpt();
    const coded = excerptLines(text).filter(
      (line) => line.committeeId === A && !line.memo && line.category === '004',
    );
    expect(coded.length).toBeGreaterThan(0);
    const line = lineOf(build.lines, A, 'advertising');
    expect(line).toMatchObject({ basis: 'filed_code', count: coded.length });
    expect(line?.amount_cents).toBe(coded.reduce((sum, each) => sum + each.cents, 0));
    for (const each of build.lines) {
      expect(BMoneySpendingLineSchema.safeParse(each).success).toBe(true);
    }
  });

  it("an uncoded row with a reviewed text takes the map's purpose and basis purpose_map", async () => {
    const text = await excerptText();
    const uncoded = excerptLines(text).filter(
      (line) => line.committeeId === A && !line.memo && line.category === '',
    );
    const reviewed = uncoded[0]?.purpose ?? '';
    expect(reviewed).toMatch(/^FIXTURE PURPOSE \d+$/);
    const map: SpendingPurposeMap = new Map([[normalisePurposeText(reviewed), 'events']]);
    const { build } = await fromExcerpt({ map });
    const mapped = uncoded.filter((line) => line.purpose === reviewed);
    const coded = excerptLines(text).filter(
      (line) => line.committeeId === A && !line.memo && line.category === '007',
    );
    const line = lineOf(build.lines, A, 'events');
    expect(line).toMatchObject({ basis: 'purpose_map', count: mapped.length + coded.length });
    expect(line?.amount_cents).toBe(
      [...mapped, ...coded].reduce((sum, each) => sum + each.cents, 0),
    );
    expect(build.counts.basisCents.purpose_map).toBe(
      mapped.reduce((sum, each) => sum + each.cents, 0),
    );
  });

  it('an uncoded row with no entry is not_categorised', async () => {
    const { build, text } = await fromExcerpt();
    const uncoded = excerptLines(text).filter(
      (line) =>
        line.committeeId === A &&
        !line.memo &&
        ![
          '001',
          '002',
          '003',
          '004',
          '005',
          '006',
          '007',
          '008',
          '009',
          '010',
          '011',
          '012',
        ].includes(line.category),
    );
    const line = lineOf(build.lines, A, 'not_categorised');
    expect(line).toMatchObject({ basis: 'none', count: uncoded.length });
    expect(build.counts.basisCents.purpose_map).toBe(0);
  });

  it("a superseded amendment's rows are not counted", async () => {
    const { build, filings, text } = await fromExcerpt();
    expect(
      [
        ...supersededFileNumbers(
          filings.filter((f) => BOTH.has(f.committeeId)),
          () => null,
        ),
      ].sort(),
    ).toEqual([1_960_453, 1_993_038]);
    const kept = excerptLines(text).filter(
      (line) =>
        line.committeeId === B &&
        !line.memo &&
        line.fileNumber !== 1_960_453 &&
        line.fileNumber !== 1_993_038,
    );
    const lines = build.lines.filter((line) => line.fec_committee_id === B);
    expect(lines.reduce((sum, line) => sum + line.count, 0)).toBe(kept.length);
    expect(lines.every((line) => !line.source_files?.includes(1_960_453))).toBe(true);
    expect(lines[0]?.filer_itemised_cents).toBe(
      lines.reduce((sum, line) => sum + line.amount_cents, 0),
    );
    // Two pre-election reports of one code for two elections are both kept.
    const twoReports = filingsOf([
      row({
        committeeId: A,
        fileNumber: 10,
        amountCents: 1,
        reportType: '12P',
        date: '2026-04-01',
      }),
      row({
        committeeId: A,
        fileNumber: 11,
        amountCents: 1,
        reportType: '12P',
        amendment: 'A',
        date: '2026-07-01',
      }),
    ]);
    expect(supersededFileNumbers(twoReports, () => null).size).toBe(0);
    // Known coverage decides: the same period supersedes, another does not.
    const same = () => ({ from: '2026-01-01', through: '2026-03-31' });
    expect([...supersededFileNumbers(twoReports, same)]).toEqual([10]);
  });

  it('itemised above the summary by more than 0.1% is a conflict and below it agrees', async () => {
    const rows = [
      row({ committeeId: A, fileNumber: 1, amountCents: 60_000 }),
      row({
        committeeId: A,
        fileNumber: 1,
        amountCents: 40_000,
        category: '001',
        purpose: 'administrative',
      }),
    ];
    const at = async (second: number | null) =>
      (await synthetic(rows, { secondSource: new Map([[A, second]]) })).lines;
    expect((await at(99_900))[0]).toMatchObject({
      filer_itemised_cents: 100_000,
      second_source_cents: 99_900,
      totals_agreement: 'conflict',
      second_source_url: `https://www.fec.gov/data/committee/${A}/?cycle=2026`,
    });
    expect((await at(99_901))[0]?.totals_agreement).toBe('agrees');
    expect((await at(250_000))[0]?.totals_agreement).toBe('agrees');
    expect((await at(null))[0]).toMatchObject({
      totals_agreement: 'no_second_source',
      second_source_cents: null,
      second_source_url: null,
    });
    const conflict = await at(99_900);
    expect(
      conflict.every((line) => line.totals_agreement === spendingAgreement(100_000, 99_900)),
    ).toBe(true);
    expect(spendingQueue(conflict)).toEqual({
      version: 1,
      items: [
        {
          filer_key: `fec:2026:${A}`,
          committee_id: A,
          cycle: 2026,
          itemised_cents: 100_000,
          second_source_cents: 99_900,
        },
      ],
    });
  });

  it('a raw report is replaced by the bulk file once its file number is there', async () => {
    const bulk = [row({ committeeId: A, fileNumber: 100, amountCents: 10_000 })];
    const raw = rawFiling({ fileNumber: 200 });
    const before = await synthetic(bulk, { raw: [raw] });
    const line = lineOf(before.lines, A, 'advertising');
    expect(line).toMatchObject({ amount_cents: 60_000, count: 3, built_from: 'raw_filing' });
    expect(line?.source_files).toEqual([100, 200]);
    expect(line?.through).toBe('2026-10-12');
    const inBulk = [...bulk, row({ committeeId: A, fileNumber: 200, amountCents: 50_000 })];
    const after = await synthetic(inBulk, { raw: [raw] });
    expect(lineOf(after.lines, A, 'advertising')).toMatchObject({
      amount_cents: 60_000,
      count: 2,
      built_from: 'bulk_oppexp',
    });
    expect(after.counts.rawReplaced).toBe(1);
    expect(
      rawFilingsInUse(
        [raw],
        new Set([A]),
        filingsOf([row({ committeeId: A, fileNumber: 200, amountCents: 1 })]),
        () => null,
      ).used,
    ).toEqual([]);
    // A raw amendment replaces the bulk report it names; of two raw filings of one period, the later.
    const amends = rawFiling({ fileNumber: 300, amends: 100 });
    const amended = await synthetic(bulk, { raw: [raw, amends, rawFiling({ fileNumber: 250 })] });
    expect(lineOf(amended.lines, A, 'advertising')).toMatchObject({
      amount_cents: 50_000,
      count: 2,
    });
    expect(amended.counts.rawUsed).toBe(1);
  });

  it('only P and A links count', () => {
    const base: BFinanceFilerLink = {
      source_key: 'p:1|C99000001|2026',
      person_key: 'p:1',
      scope: 'federal',
      cycle: 2026,
      filer_kind: 'fec_committee',
      fec_candidate_id: 'H6ZZ99901',
      fec_committee_id: A,
      state_filer_id: null,
      committee_name: 'Fixture for Congress',
      fec_committee_type: 'H',
      fec_designation: 'P',
      link_kind: 'campaign',
      campaign_group: 'house',
      method: 'admin',
      reviewed_on: '2026-12-01',
      checked_at: CHECKED_AT,
    };
    const links: BFinanceFilerLink[] = [
      base,
      { ...base, fec_committee_id: B, fec_designation: 'A' },
      { ...base, fec_committee_id: 'C99000003', fec_designation: 'D', link_kind: 'leadership_pac' },
      { ...base, fec_committee_id: 'C99000004', fec_designation: 'J', link_kind: 'jfc' },
      { ...base, fec_committee_id: 'C99000005', cycle: 2024 },
    ];
    const committees = campaignCommittees(links);
    expect([...(committees.get(2026) ?? [])].sort()).toEqual([A, B]);
    expect([...(committees.get(2024) ?? [])]).toEqual(['C99000005']);
  });

  it('a negative uncoded correction withholds its committee and is counted, never clamped (D-1060 item 1)', async () => {
    const uncoded = { category: null, purpose: 'not_categorised', basis: 'none' } as const;
    const rows = [
      row({ committeeId: A, fileNumber: 1, amountCents: 10_000 }),
      row({ committeeId: A, fileNumber: 1, amountCents: 2_000, ...uncoded }),
      // The correction takes A's not_categorised group to -3,000.
      row({ committeeId: A, fileNumber: 2, amountCents: -5_000, ...uncoded }),
      row({
        committeeId: B,
        fileNumber: 3,
        amountCents: 5_000,
        category: '002',
        purpose: 'travel',
      }),
    ];
    const built = await synthetic(rows, {
      secondSource: new Map([
        [A, 7_000],
        [B, 5_000],
      ]),
    });
    // No line of A: a clamped group would state A's itemised total as 10,000 against its 7,000.
    expect(built.lines.map((line) => [line.source_key, line.amount_cents])).toEqual([
      [`fec:2026:${B}:spend:travel`, 5_000],
    ]);
    expect(built.payees.every((payee) => payee.line_source_key.includes(B))).toBe(true);
    expect(built.counts.negativeGroup).toBe(1);
    expect(built.counts.basisCents).toEqual({ filed_code: 5_000, purpose_map: 0, none: 0 });
    expect(spendingQueue(built.lines).items).toEqual([]);
    // A group netting to exactly zero is written as filed.
    const zero = await synthetic([
      row({ committeeId: A, fileNumber: 1, amountCents: 5_000, ...uncoded }),
      row({ committeeId: A, fileNumber: 2, amountCents: -5_000, ...uncoded }),
    ]);
    expect(zero.lines).toEqual([
      expect.objectContaining({ purpose: 'not_categorised', amount_cents: 0, count: 2 }),
    ]);
    expect(zero.counts.negativeGroup).toBe(0);
  });

  it('payees never sum above their line', async () => {
    const rows = [
      row({
        committeeId: A,
        fileNumber: 1,
        amountCents: 10_000,
        payee: payeeOf('ORG', 'Fixture Vendor 1', null),
      }),
      row({
        committeeId: A,
        fileNumber: 1,
        amountCents: -4_000,
        payee: payeeOf('ORG', 'Fixture Vendor 2', null),
      }),
      row({
        committeeId: A,
        fileNumber: 1,
        amountCents: 5_000,
        category: '002',
        purpose: 'travel',
      }),
    ];
    const built = await synthetic(rows);
    expect(lineOf(built.lines, A, 'advertising')).toMatchObject({ amount_cents: 6_000, count: 2 });
    expect(built.counts.negativeGroup).toBe(0);
    expect(built.lines.every((line) => line.filer_itemised_cents === 11_000)).toBe(true);
    // Vendor 1's 10,000 would exceed the line's 6,000: no payee of it is named.
    expect(built.payees.filter((payee) => payee.purpose === 'advertising')).toEqual([]);
    expect(built.counts.payeesNegative).toBe(1);
    expect(built.counts.payeesWithheld).toBe(2);
    expect(built.payees.filter((payee) => payee.purpose === 'travel')).toHaveLength(1);
  });

  it('an amended report the bulk file holds replaces its logged original (D-1060 item 3)', async () => {
    // #1000 (F3N, Q3) was read from its posted file; the bulk file now holds only its amendment
    // #1100 (F3A, the same coverage) and has dropped #1000.
    const q3 = { from: '2026-07-01', through: '2026-09-30' };
    const bulk = [
      row({ committeeId: A, fileNumber: 1_100, amountCents: 60_000, amendment: 'A' }),
      row({ committeeId: A, fileNumber: 1_100, amountCents: 40_000, amendment: 'A' }),
    ];
    const original = rawFiling({
      fileNumber: 1_000,
      coverageFrom: q3.from,
      coverageThrough: q3.through,
      groups: [
        {
          purpose: 'advertising',
          basis: 'filed_code',
          amountCents: 100_000,
          count: 2,
          through: '2026-09-15',
          organisations: [],
          individualCents: 0,
          individualRows: 0,
          individualsSeen: 0,
        },
      ],
    });
    const byCoverage = await synthetic(bulk, {
      raw: [original],
      coverage: (n) => (n === 1_000 || n === 1_100 ? q3 : null),
    });
    expect(lineOf(byCoverage.lines, A, 'advertising')).toMatchObject({
      amount_cents: 100_000,
      count: 2,
      built_from: 'bulk_oppexp',
      source_files: [1_100],
    });
    expect(byCoverage.counts).toMatchObject({ rawUsed: 0, rawReplaced: 1 });
    // The header cache naming #1000 as amended decides it too, with no coverage known.
    const byHeader = await synthetic(bulk, {
      raw: [original],
      coverage: (n) => (n === 1_100 ? { from: null, through: null, amends: 1_000 } : null),
    });
    expect(lineOf(byHeader.lines, A, 'advertising')?.amount_cents).toBe(100_000);
    // A later bulk report of another period replaces nothing.
    const other = await synthetic(bulk, {
      raw: [original],
      coverage: (n) =>
        n === 1_100 ? { from: '2026-04-01', through: '2026-06-30' } : n === 1_000 ? q3 : null,
    });
    expect(lineOf(other.lines, A, 'advertising')?.amount_cents).toBe(200_000);
  });

  it("a raw filing's own line 17 joins the second source, or withholds it (D-1060 item 3)", async () => {
    const bulk = [row({ committeeId: A, fileNumber: 100, amountCents: 100_000 })];
    const summary = new Map([[A, 100_000]]);
    // The weekly summary counts only #100; the daily raw #200 adds its own 50,000 of line 17.
    const added = await synthetic(bulk, {
      raw: [rawFiling({ fileNumber: 200 })],
      secondSource: summary,
    });
    expect(lineOf(added.lines, A, 'advertising')).toMatchObject({
      filer_itemised_cents: 150_000,
      second_source_cents: 150_000,
      totals_agreement: 'agrees',
    });
    // A raw filing with no line 17 stored: the filer reads no_second_source until the bulk file
    // holds the report.
    const blank = rawFiling({
      fileNumber: 200,
      selfTest: { summaryCents: null, rowsCents: 50_000, differenceCents: null },
    });
    const withheld = await synthetic(bulk, { raw: [blank], secondSource: summary });
    expect(lineOf(withheld.lines, A, 'advertising')).toMatchObject({
      filer_itemised_cents: 150_000,
      second_source_cents: null,
      second_source_url: null,
      totals_agreement: 'no_second_source',
    });
    // A raw amendment of a report the summary already counts would count its figure twice.
    const amends = await synthetic(bulk, {
      raw: [rawFiling({ fileNumber: 300, amends: 100 })],
      secondSource: summary,
    });
    expect(lineOf(amends.lines, A, 'advertising')).toMatchObject({
      totals_agreement: 'no_second_source',
    });
    // A filer with no raw filing keeps the summary's figure as it is.
    const bulkOnly = await synthetic(bulk, { secondSource: summary });
    expect(lineOf(bulkOnly.lines, A, 'advertising')?.second_source_cents).toBe(100_000);
    expect(filerSecondSource(null, [rawFiling({ fileNumber: 200 })], false)).toBeNull();
    expect(filerSecondSource(100_000, [], true)).toBe(100_000);
  });

  it("carried lines keep only the cycle's current P and A committees", () => {
    const line = (committeeId: string, cycle = 2026): BMoneySpendingLine =>
      BMoneySpendingLineSchema.parse({
        source_key: `fec:${String(cycle)}:${committeeId}:spend:advertising`,
        scope: 'federal',
        cycle,
        filer_kind: 'fec_committee',
        fec_committee_id: committeeId,
        state_filer_id: null,
        purpose: 'advertising',
        basis: 'filed_code',
        amount_cents: 1_000,
        count: 1,
        filer_itemised_cents: 1_000,
        second_source_cents: null,
        second_source_url: null,
        totals_agreement: 'no_second_source',
        built_from: 'bulk_oppexp',
        through: '2026-03-01',
        source_url: `https://www.fec.gov/data/disbursements/?committee_id=${committeeId}&two_year_transaction_period=${String(cycle)}`,
        source_files: [1],
        checked_at: CHECKED_AT,
        individual_payees_cents: null,
        individual_payees_few: false,
      });
    const payee = (committeeId: string) =>
      BMoneySpendingPayeeSchema.parse({
        source_key: `fec:2026:${committeeId}:spend:advertising:payee:0123456789abcdef`,
        line_source_key: `fec:2026:${committeeId}:spend:advertising`,
        scope: 'federal',
        cycle: 2026,
        purpose: 'advertising',
        payee_name: 'Fixture Media LLC',
        payee_entity: 'ORG',
        amount_cents: 1_000,
        count: 1,
        latest_date: '2026-03-01',
        source_url: `https://docquery.fec.gov/cgi-bin/forms/${committeeId}/1/`,
        checked_at: CHECKED_AT,
      });
    const kept = ownLinesOf(
      { lines: [line(A), line(B), line(A, 2024)], payees: [payee(A), payee(B)] },
      new Map([[2026, new Set([A])]]),
    );
    expect(kept.lines.map((each) => each.source_key)).toEqual([`fec:2026:${A}:spend:advertising`]);
    expect(kept.payees.map((each) => each.line_source_key)).toEqual([
      `fec:2026:${A}:spend:advertising`,
    ]);
  });

  it('names organisation payees only, and an individual total from five distinct individuals', async () => {
    const { build } = await fromExcerpt();
    for (const payee of build.payees) {
      expect(BMoneySpendingPayeeSchema.safeParse(payee).success).toBe(true);
      expect(payee.payee_name).toMatch(/^FIXTURE ORGANISATION \d+$/);
      expect(payee.source_url).toMatch(
        /^https:\/\/docquery\.fec\.gov\/cgi-bin\/forms\/C9900000[12]\/\d+\/$/,
      );
    }
    const text = JSON.stringify(build);
    for (const marker of ['PERSON', 'FIXTURE PURPOSE', 'FIXTURE MEMO', 'TESTVILLE']) {
      expect(text).not.toContain(marker);
    }
    for (const line of build.lines) {
      expect(line.individual_payees_cents === null || !line.individual_payees_few).toBe(true);
      const own = build.payees.filter((payee) => payee.line_source_key === line.source_key);
      expect(own.reduce((sum, payee) => sum + payee.amount_cents, 0)).toBeLessThanOrEqual(
        line.amount_cents,
      );
    }
    const five = await synthetic(
      [1, 2, 3, 4, 5].map((n) =>
        row({
          committeeId: A,
          fileNumber: 1,
          amountCents: 1_000,
          category: '001',
          purpose: 'administrative',
          payee: payeeOf('IND', `FIXTURE, PERSON ${String(n)}`, `0000${String(n)}`),
        }),
      ),
    );
    expect(five.lines[0]).toMatchObject({
      individual_payees_cents: 5_000,
      individual_payees_few: false,
    });
    const four = await synthetic(
      [1, 2, 3, 4, 4].map((n) =>
        row({
          committeeId: A,
          fileNumber: 1,
          amountCents: 1_000,
          category: '001',
          purpose: 'administrative',
          payee: payeeOf('IND', `FIXTURE, PERSON ${String(n)}`, `0000${String(n)}`),
        }),
      ),
    );
    expect(four.lines[0]).toMatchObject({
      individual_payees_cents: null,
      individual_payees_few: true,
    });
  });

  it('the lines and payees pass money_gate_18 through their P and A links, and fail it without one', async () => {
    const { build } = await fromExcerpt({ secondSource: new Map([[A, 1]]) });
    const rows = emptyMoneyRows();
    const link = (committee: string): BFinanceFilerLink => ({
      source_key: `p:1|${committee}|2026`,
      person_key: 'p:1',
      scope: 'federal',
      cycle: 2026,
      filer_kind: 'fec_committee',
      fec_candidate_id: 'H6ZZ99901',
      fec_committee_id: committee,
      state_filer_id: null,
      committee_name: 'Fixture for Congress',
      fec_committee_type: 'H',
      fec_designation: 'P',
      link_kind: 'campaign',
      campaign_group: 'house',
      method: 'admin',
      reviewed_on: '2026-12-01',
      checked_at: CHECKED_AT,
    });
    rows.finance_filer_links = [link(A), link(B)];
    const files = { lines: [...build.lines], payees: [...build.payees] };
    expect(gate18(files, rows)).toMatchObject({ name: 'money_gate_18', passed: true });
    rows.finance_filer_links = [
      link(A),
      { ...link(B), fec_designation: 'D', link_kind: 'leadership_pac' },
    ];
    const failed = gate18(files, rows);
    expect(failed.passed).toBe(false);
    // Each failure names the line's source key and its clause, never an amount.
    expect(failed.detail).toMatch(
      /^\d+ failing of \d+: (fec:2026:C99000002:spend:[a-z_]+ \(no own campaign link of its filer and cycle\)(, )?)+$/,
    );
  });
});
