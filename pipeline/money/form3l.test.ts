import { BMoneyReceiptSchema } from '@citizenrun/shared/kinds';
import { describe, expect, it } from 'vitest';
import { FIELD_SEPARATOR } from '../sources/fec-raw/lines.ts';
import { buildForm3lRows, selectForm3lFilings } from './form3l.ts';
import type { Form3lFiling, Form3lStepInput } from './form3l.ts';
import {
  LEADERSHIP_PAC,
  PERSON,
  RAW_FIXTURES,
  RECIPIENT,
  filingOf,
  fixtureBytes,
  fixtureEarmarked,
  fixtureLinks,
  made,
} from './form3l-testing.ts';
import type { Line23Status } from './status.ts';

const NOW = '2026-12-04T12:00:00.000Z';

function input(
  overrides: Partial<Omit<Form3lStepInput, 'log' | 'lobbyistBundle'>> = {},
): Omit<Form3lStepInput, 'log' | 'lobbyistBundle'> {
  return {
    cycles: [2026],
    links: fixtureLinks(),
    earmarked: fixtureEarmarked(),
    thresholds: [
      { year: 2025, threshold_cents: 2_330_000 },
      { year: 2026, threshold_cents: 2_400_000 },
    ],
    lineStatus: () => 'reconciled',
    now: NOW,
    ...overrides,
  };
}

/** Select, then build, as the step does. */
function build(filings: Form3lFiling[], overrides: Parameters<typeof input>[0] = {}) {
  return buildForm3lRows(selectForm3lFilings(filings).kept, input(overrides));
}

describe('buildForm3lRows', () => {
  it('a PAC bundler with an earmarked row for the same person gives no bundled_3l row', () => {
    // C99999901 bundled for the campaign C99999101 and forwarded earmarks to the same person's
    // leadership PAC C99999102 in 2026.
    const result = build([made('zz-three-lobbyists-q1.fec')]);
    expect(result.ok).toBe(true);
    expect(result.rows.map((row) => row.committee_id)).not.toContain('C99999901');
    expect(result.report.suppressed).toBe(1);
    // Without the earmarked row the same bundler has its row.
    const open = build([made('zz-three-lobbyists-q1.fec')], { earmarked: [] });
    expect(open.rows.map((row) => row.committee_id)).toContain('C99999901');
    expect(open.report.suppressed).toBe(0);
  });

  it('a bundler with no earmarked row gives one row per recipient and period, summed over the kept filings, with the highest file number link and the latest through date', () => {
    const result = build([made('zz-three-lobbyists-q1.fec'), made('zz-three-lobbyists-q2.fec')]);
    const rows = result.rows.filter((row) => row.committee_id === 'C99999902');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      source_key: 'fec:2026:C99999101:C99999902:bundled_3l',
      recipient_committee_id: RECIPIENT,
      gross_cents: 5_100_000,
      amount_net_cents: 5_100_000,
      through: '2026-06-30',
      source_files: [1_000_003, 1_000_004],
      source_url: 'https://docquery.fec.gov/cgi-bin/forms/C99999101/1000004/',
      checked_at: NOW,
    });
    // C99999903 is in the second report only.
    expect(result.rows.find((row) => row.committee_id === 'C99999903')).toMatchObject({
      gross_cents: 5_000_000,
      source_files: [1_000_004],
      through: '2026-06-30',
    });
    expect(result.citedFileNumbers).toEqual([1_000_003, 1_000_004]);
  });

  it('four individual lobbyist entries in one report store no count and no amount; five in one report store count 5 and the sum; no output holds a name', () => {
    const four = build([made('zz-four-lobbyists.fec')]);
    expect(four.lobbyistTotals).toEqual([
      { personKey: PERSON, cycle: 2026, count: null, cents: null },
    ]);
    expect(four.report.lobbyistTotalsUnderFive).toBe(1);
    expect(four.report.lobbyistTotalsStored).toBe(0);
    expect(four.rows).toEqual([]);
    expect(four.citedFileNumbers).toEqual([]);

    const five = build([made('zz-five-lobbyists.fec')]);
    expect(five.lobbyistTotals).toEqual([
      { personKey: PERSON, cycle: 2026, count: 5, cents: 15_000_000 },
    ]);
    expect(five.report.lobbyistTotalsStored).toBe(1);
    expect(five.rows).toEqual([]);
    expect(five.citedFileNumbers).toEqual([1_000_002]);

    for (const result of [four, five]) {
      expect(JSON.stringify(result)).not.toMatch(/Fixture|Lobbyist|Testville/);
    }
    // The cache line itself holds counts only.
    expect(JSON.stringify(made('zz-five-lobbyists.fec'))).not.toMatch(/Fixture|Lobbyist/);
  });

  it('three entries in each of two reports store no count and no amount; five in one report and three in another store count 5 and the sum of both reports', () => {
    // Summed across reports the entries would be 6; the largest one report holds 3.
    const threes = build([made('zz-three-lobbyists-q1.fec'), made('zz-three-lobbyists-q2.fec')]);
    expect(threes.lobbyistTotals).toEqual([
      { personKey: PERSON, cycle: 2026, count: null, cents: null },
    ]);
    const mixed = build([made('zz-five-lobbyists.fec'), made('zz-three-lobbyists-q2.fec')]);
    // 5 x $30,000 + 3 x $26,000: the eight rows' sum.
    expect(mixed.lobbyistTotals).toEqual([
      { personKey: PERSON, cycle: 2026, count: 5, cents: 22_800_000 },
    ]);
    expect(mixed.citedFileNumbers).toEqual([1_000_002, 1_000_004]);
  });

  it('every row parses with BMoneyReceiptSchema with recipient_kind campaign, built_from raw_form3l, earmark_text false, voids and refunds 0, count_kind none', () => {
    const result = build([made('zz-three-lobbyists-q1.fec'), made('zz-three-lobbyists-q2.fec')], {
      earmarked: [],
    });
    expect(result.rows.length).toBe(3);
    for (const row of result.rows) {
      expect(BMoneyReceiptSchema.parse(row)).toEqual(row);
      expect(row).toMatchObject({
        scope: 'federal',
        channel: 'bundled_3l',
        recipient_kind: 'campaign',
        built_from: 'raw_form3l',
        earmark_text: false,
        voids_cents: 0,
        refunds_cents: 0,
        refund_source: null,
        count: null,
        count_kind: 'none',
        small_group: false,
        matched_by_name: false,
        entity_key: `fec:${row.committee_id ?? ''}`,
      });
    }
    expect(result.rows.map((row) => row.source_key)).toEqual(
      [...result.rows.map((row) => row.source_key)].sort(),
    );
  });

  it('a kept filing in a year with no threshold fails the step with that year and returns no rows', () => {
    const result = build([made('zz-three-lobbyists-q1.fec'), made('zz-five-lobbyists.fec')], {
      thresholds: [{ year: 2025, threshold_cents: 2_330_000 }],
    });
    expect(result.ok).toBe(false);
    expect(result.report.thresholdsMissing).toEqual([2026]);
    expect(result.rows).toEqual([]);
    expect(result.lobbyistTotals).toEqual([]);
    expect(result.citedFileNumbers).toEqual([]);
  });

  it('a non-individual bundler row with no FEC id is dropped and counted', () => {
    const filing = made('zz-three-lobbyists-q1.fec');
    // The "C123" row is a committee row with no valid id.
    expect(filing.no_id_bundlers).toBe(1);
    expect(filing.bundlers.map((bundler) => bundler.committee_id)).toEqual([
      'C99999901',
      'C99999902',
    ]);
    const result = build([filing], { earmarked: [] });
    expect(result.report.noIdBundlers).toBe(1);
    expect(result.rows.map((row) => row.committee_id)).toEqual(['C99999901', 'C99999902']);
  });

  it('a recipient with only a leadership PAC link gives no row and is counted recipientNotCampaign', () => {
    const result = build([made('zz-leadership-pac.fec', LEADERSHIP_PAC)]);
    expect(result.rows).toEqual([]);
    expect(result.lobbyistTotals).toEqual([]);
    expect(result.report.recipientNotCampaign).toBe(1);
  });

  it('an unreconciled bundler gives no row; a lagging bundler row carries filer_status lagging', () => {
    const statuses: Readonly<Record<string, Line23Status>> = {
      C99999902: 'lagging',
      C99999903: 'unreconciled',
    };
    const result = build([made('zz-three-lobbyists-q1.fec'), made('zz-three-lobbyists-q2.fec')], {
      lineStatus: (committeeId) => statuses[committeeId] ?? null,
    });
    expect(result.rows.map((row) => [row.committee_id, row.filer_status])).toEqual([
      ['C99999902', 'lagging'],
    ]);
    expect(result.report.bundlerUnreconciled).toBe(1);
    // C99999901 is suppressed by its earmark before its status is asked.
    expect(result.report.bundlerNoStatus).toBe(0);
    expect(result.report.suppressed).toBe(1);
    const noStatus = build([made('zz-three-lobbyists-q2.fec')], { lineStatus: () => null });
    expect(noStatus.rows).toEqual([]);
    expect(noStatus.report.bundlerNoStatus).toBe(2);
  });

  it('AIPAC PAC under two spellings in two filings is one bundler, by FEC id', () => {
    const names = ['form3l-2038671.fec', 'form3l-2056721.fec'];
    const spellings = names.map((name) => {
      const text = new TextDecoder().decode(fixtureBytes(name, RAW_FIXTURES));
      const fields = text.split(FIELD_SEPARATOR);
      return fields[fields.indexOf('C00797670') + 1];
    });
    // The filings spell the bundler's name differently.
    expect(spellings[0]).toBeDefined();
    expect(spellings[1]).toBeDefined();
    expect(spellings[0]).not.toBe(spellings[1]);
    const a = filingOf('form3l-2038671.fec', 2_038_671, {
      recipient: 'C00410761',
      dir: RAW_FIXTURES,
    });
    const b = filingOf('form3l-2056721.fec', 2_056_721, {
      recipient: 'C00581074',
      dir: RAW_FIXTURES,
    });
    expect(a.bundlers).toEqual([{ committee_id: 'C00797670', cents: 3_382_472 }]);
    expect(b.bundlers).toEqual([{ committee_id: 'C00797670', cents: 4_357_383 }]);
    // The two campaigns, linked here to the fixture person.
    const [base] = fixtureLinks();
    if (base === undefined) throw new Error('no fixture link');
    const links = [
      { ...base, source_key: `${PERSON}|C00410761|2026`, fec_committee_id: 'C00410761' },
      {
        ...base,
        source_key: `${PERSON}|C00581074|2026`,
        fec_committee_id: 'C00581074',
        fec_designation: 'A' as const,
      },
    ];
    const result = build([a, b], { earmarked: [], links });
    expect(result.rows.map((row) => [row.recipient_committee_id, row.entity_key])).toEqual([
      ['C00410761', 'fec:C00797670'],
      ['C00581074', 'fec:C00797670'],
    ]);
    expect(result.rows.map((row) => row.gross_cents)).toEqual([3_382_472, 4_357_383]);
    // No output keeps either spelling.
    for (const spelling of spellings) {
      expect(JSON.stringify(result)).not.toContain(spelling ?? 'unset');
    }
  });

  it('C99999901 as Fixture PAC and FIXTURE P.A.C. in two filings is one bundler, by FEC id', () => {
    const result = build(
      [made('zz-form3l-two-spellings.fec'), made('zz-form3l-two-spellings-q2.fec')],
      { earmarked: [] },
    );
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({
      entity_key: 'fec:C99999901',
      gross_cents: 6_500_000,
      source_files: [1_000_011, 1_000_012],
    });
  });
});

describe('selectForm3lFilings', () => {
  it('the latest amendment of a covered period is kept and the original is superseded', () => {
    const selected = selectForm3lFilings([
      made('zz-amendment-original.fec'),
      made('zz-amendment-amended.fec'),
    ]);
    expect(selected.kept.map((filing) => filing.file_number)).toEqual([1_000_010]);
    expect(selected.superseded).toBe(1);
    expect(selected.kept[0]).toMatchObject({ form: 'F3LA', amends: 1_000_009 });
    const result = buildForm3lRows(selected.kept, input());
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({ gross_cents: 2_100_000, source_files: [1_000_010] });
  });

  it('a quarterly report inside a semi-annual report is dropped as contained; two reports that overlap without containment are both dropped and reported', () => {
    const contained = selectForm3lFilings([
      made('zz-semiannual-and-quarterly-semiannual.fec'),
      made('zz-semiannual-and-quarterly-quarterly.fec'),
    ]);
    expect(contained.kept.map((filing) => filing.file_number)).toEqual([1_000_005]);
    expect(contained.contained).toBe(1);
    expect(contained.overlaps).toEqual([]);
    const result = buildForm3lRows(contained.kept, input());
    expect(result.rows[0]).toMatchObject({ gross_cents: 6_000_000, source_files: [1_000_005] });

    const overlapping = selectForm3lFilings([
      made('zz-semiannual-and-quarterly-overlap-a.fec'),
      made('zz-semiannual-and-quarterly-overlap-b.fec'),
      made('zz-amendment-original.fec'),
    ]);
    expect(overlapping.kept.map((filing) => filing.file_number)).toEqual([1_000_009]);
    expect(overlapping.overlaps).toEqual([{ recipient: RECIPIENT, cycle: 2026 }]);
    expect(overlapping.contained).toBe(0);
  });
});
