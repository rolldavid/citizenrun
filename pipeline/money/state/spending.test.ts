import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BMoneySpendingLineSchema, BMoneySpendingPayeeSchema } from '@citizenrun/shared/kinds';
import { describe, expect, it } from 'vitest';
import { normalisePurposeText, spendingPurposeMap } from '../../lib/data-files-spending.ts';
import { maOcpfProfile } from '../../sources/states/ma-ocpf.ts';
import { mnCfbProfile } from '../../sources/states/mn-cfb.ts';
import { nyBoeProfile } from '../../sources/states/ny-boe.ts';
import { paDosProfile } from '../../sources/states/pa-dos.ts';
import { utLtgovProfile } from '../../sources/states/ut-ltgov.ts';
import { fakeAdapterData, fakeProfile } from './__fixtures__/fake/zz-fake-adapter.ts';
import {
  NO_PURPOSE_MAP,
  StateSpendingAgreementQueueSchema,
  StateSpendingReportSchema,
  buildStateSpendingLines,
  loadStatePurposeMap,
  normaliseSpendingText,
  purposeMapLookup,
  statePayeeOf,
  statePurposeOf,
} from './spending.ts';
import type { PurposeMapLookup, StateSpendingInput, WindowExpenditures } from './spending.ts';
import type { StateExpenditureRow, StateWindow } from './types.ts';

const NOW = '2026-06-01T12:00:00.000Z';

function window(
  cycle: number,
  filerIds: string[],
  rule: StateWindow['rule'] = 'latest_campaign',
): StateWindow {
  return {
    rule,
    cycle,
    from: `${String(cycle - 1)}-01-01`,
    to: `${String(cycle)}-12-31`,
    chamber: null,
    filerIds,
  };
}

const ZZ = fakeAdapterData('ZZ');
const ZX = fakeAdapterData('ZX');

/** ZZ's two windows, each read with every fixture row and total (the run re-checks the filers). */
function zzReads(): WindowExpenditures[] {
  return [window(2024, ['ZZ-F-200']), window(2026, ['ZZ-F-100', 'ZZ-F-400'])].map((w) => ({
    window: w,
    rows: ZZ.expenditures ?? [],
    totals: ZZ.expenditureTotals ?? [],
  }));
}

function input(
  reads: WindowExpenditures[] | null,
  overrides: Partial<StateSpendingInput> = {},
): StateSpendingInput {
  return {
    scope: 'ZZ',
    profile: fakeProfile('ZZ'),
    stateSiteUrl: 'https://fixture.example/search',
    reads,
    purposeMap: NO_PURPOSE_MAP,
    now: NOW,
    ...overrides,
  };
}

function row(overrides: Partial<StateExpenditureRow>): StateExpenditureRow {
  return {
    filerId: 'ZZ-F-100',
    reportId: 'R-1',
    date: '2026-01-10',
    amountCents: 1_000,
    purposeCode: null,
    purposeText: null,
    payeeName: null,
    payeeEntityCode: null,
    payeeZip: null,
    ...overrides,
  };
}

describe('the state spending lines', () => {
  it('a filed state code maps by purposeClasses only', () => {
    const classes = fakeProfile('ZZ').purposeClasses;
    expect(
      statePurposeOf({ purposeCode: 'ADV', purposeText: null }, classes, NO_PURPOSE_MAP),
    ).toEqual({ purpose: 'advertising', basis: 'filed_code', unknownCode: false });
    // The code decides, whatever the text says.
    expect(
      statePurposeOf({ purposeCode: 'TRV', purposeText: 'ADVERTISING' }, classes, NO_PURPOSE_MAP),
    ).toEqual({ purpose: 'travel', basis: 'filed_code', unknownCode: false });
    // Text alone, with no reviewed map entry, places nothing.
    expect(
      statePurposeOf({ purposeCode: null, purposeText: 'ADVERTISING' }, classes, NO_PURPOSE_MAP),
    ).toEqual({ purpose: 'not_categorised', basis: 'none', unknownCode: false });
    // A code is matched as filed, never by a case-folded or partial guess.
    expect(
      statePurposeOf({ purposeCode: 'adv', purposeText: null }, classes, NO_PURPOSE_MAP).purpose,
    ).toBe('not_categorised');
    // A state with no purposeClasses maps no code.
    expect(
      statePurposeOf({ purposeCode: 'ADV', purposeText: null }, undefined, NO_PURPOSE_MAP),
    ).toEqual({ purpose: 'not_categorised', basis: 'none', unknownCode: true });
    // A code the profile maps to not_categorised falls to the reviewed map, as an uncoded row.
    const map: PurposeMapLookup = (text) => (text === 'FIXTURE PHONE BANK' ? 'fundraising' : null);
    expect(
      statePurposeOf({ purposeCode: 'OTH', purposeText: 'FIXTURE PHONE BANK' }, classes, map),
    ).toEqual({ purpose: 'fundraising', basis: 'purpose_map', unknownCode: false });

    const out = buildStateSpendingLines(input(zzReads()));
    const andrew = out.lines.filter((l) => l.state_filer_id === 'ZZ-F-100');
    expect(andrew.map((l) => [l.purpose, l.basis, l.amount_cents, l.count, l.through])).toEqual([
      ['advertising', 'filed_code', 200_000, 2, '2025-09-10'],
      ['materials', 'filed_code', 0, 2, '2025-10-07'],
      ['not_categorised', 'none', 34_000, 2, '2025-10-06'],
      ['travel', 'filed_code', 15_000, 1, '2025-09-11'],
    ]);
    for (const line of out.lines) expect(BMoneySpendingLineSchema.parse(line)).toEqual(line);
    for (const payee of out.payees) expect(BMoneySpendingPayeeSchema.parse(payee)).toEqual(payee);
  });

  it('an unknown state code is not_categorised and counted', () => {
    const out = buildStateSpendingLines(input(zzReads()));
    const line = out.lines.find((l) => l.source_key === 'ZZ:2026:ZZ-F-100:spend:not_categorised');
    // The uncoded row and the row filed under ZZQ, which the profile does not list.
    expect(line).toMatchObject({ basis: 'none', amount_cents: 34_000, count: 2 });
    expect(out.report.rows.unknown_code).toBe(1);
    expect(StateSpendingReportSchema.parse(out.report)).toEqual(out.report);
    expect(out.report).toEqual({
      read: true,
      // Both windows read all ten fixture rows; each window keeps its own filers' rows.
      rows: {
        read: 20,
        kept: 9,
        outside_window: 11,
        unreadable: 0,
        unknown_code: 1,
        repeated_window: 0,
      },
      lines_by_basis: { filed_code: 5, purpose_map: 0, none: 1 },
      filers_by_agreement: { agrees: 2, conflict: 0, no_second_source: 1 },
      filers_withheld: { negative_group: 0 },
      payees: {
        organisation_rows: 6,
        individual_rows: 3,
        written: 4,
        negative: 0,
        withheld_lines: 0,
      },
      totals_rows: { read: 10, kept: 4 },
    });
    // With a reviewed map entry for the uncoded row's text, that row takes the map's purpose.
    const map: PurposeMapLookup = (text) =>
      text === 'FIXTURE STAFF WAGES' ? 'administrative' : null;
    const mapped = buildStateSpendingLines(input(zzReads(), { purposeMap: map }));
    expect(
      mapped.lines
        .filter((l) => l.state_filer_id === 'ZZ-F-100' && l.basis !== 'filed_code')
        .map((l) => [l.purpose, l.basis, l.amount_cents]),
    ).toEqual([
      ['administrative', 'purpose_map', 25_000],
      ['not_categorised', 'none', 9_000],
    ]);
  });

  it('the filer total, the second source and the agreement are stored on every line', () => {
    const out = buildStateSpendingLines(input(zzReads()));
    const byFiler = (id: string) => out.lines.filter((l) => l.state_filer_id === id);
    for (const line of byFiler('ZZ-F-100')) {
      expect(line).toMatchObject({
        cycle: 2026,
        filer_itemised_cents: 249_000,
        // R100-2's earlier total gives way to its last; the latest report links the figure.
        second_source_cents: 254_000,
        second_source_url: 'https://fixture.example/report/R100-3',
        totals_agreement: 'agrees',
        built_from: 'state_file',
        source_files: null,
      });
    }
    expect(byFiler('ZZ-F-200')).toEqual([
      expect.objectContaining({
        cycle: 2024,
        purpose: 'advertising',
        filer_itemised_cents: 50_000,
        second_source_cents: 50_000,
        totals_agreement: 'agrees',
      }),
    ]);
    expect(byFiler('ZZ-F-400')).toEqual([
      expect.objectContaining({
        purpose: 'travel',
        amount_cents: 3_000,
        second_source_cents: null,
        second_source_url: null,
        totals_agreement: 'no_second_source',
        source_url: 'https://fixture.example/report/R400-1',
        individual_payees_cents: null,
        individual_payees_few: true,
      }),
    ]);
    // No line for the filer no window holds.
    expect(out.lines.some((l) => l.state_filer_id === 'ZZ-F-300')).toBe(false);
    expect(out.queue).toEqual([]);
  });

  it('a correction that brings a purpose group to zero is written as filed', () => {
    const out = buildStateSpendingLines(input(zzReads()));
    expect(out.lines.find((l) => l.purpose === 'materials')).toMatchObject({
      amount_cents: 0,
      count: 2,
    });
    expect(out.report.filers_withheld.negative_group).toBe(0);
    expect(out.payees.find((p) => p.purpose === 'materials')).toMatchObject({
      payee_name: 'Fixture Print Shop',
      amount_cents: 0,
      count: 2,
    });
  });

  it('a negative uncoded correction withholds its filer period and is counted (D-1060 item 1)', () => {
    const rows = [
      row({ reportId: 'R-1', amountCents: 10_000, purposeCode: 'ADV' }),
      row({ reportId: 'R-1', amountCents: 2_000, purposeText: 'FIXTURE CARDS' }),
      // The uncoded correction takes the not_categorised group below zero.
      row({ reportId: 'R-2', amountCents: -5_000, purposeText: 'FIXTURE CORRECTION' }),
      row({ filerId: 'ZZ-F-400', reportId: 'R-3', amountCents: 3_000, purposeCode: 'TRV' }),
    ];
    const totals = [
      { filerId: 'ZZ-F-100', reportId: 'R-2', periodTo: '2026-03-31', totalCents: 7_000 },
    ];
    const out = buildStateSpendingLines(
      input([{ window: window(2026, ['ZZ-F-100', 'ZZ-F-400']), rows, totals }]),
    );
    // No line of the filer: neither a clamped not_categorised line nor its advertising line,
    // whose total would otherwise be overstated against its reports' figure.
    expect(out.lines.map((l) => [l.source_key, l.amount_cents, l.filer_itemised_cents])).toEqual([
      ['ZZ:2026:ZZ-F-400:spend:travel', 3_000, 3_000],
    ]);
    expect(out.payees).toEqual([]);
    expect(out.queue).toEqual([]);
    expect(out.report.filers_withheld).toEqual({ negative_group: 1 });
    expect(out.report.filers_by_agreement).toEqual({ agrees: 0, conflict: 0, no_second_source: 1 });
    expect(out.report.lines_by_basis).toEqual({ filed_code: 1, purpose_map: 0, none: 0 });
  });

  it('no payee or description is in any output', () => {
    const extra: StateExpenditureRow[] = [
      // An organisation-typed name that holds an address is an individual.
      row({
        reportId: 'R100-3',
        date: '2025-11-01',
        amountCents: 2_000,
        purposeCode: 'ADV',
        purposeText: 'FIXTURE SECRET MEMO',
        payeeName: 'Fixture Org 123 Fixture St',
        payeeEntityCode: 'BUS',
        payeeZip: '00000',
      }),
    ];
    const reads = zzReads().map((r) => ({ ...r, rows: [...r.rows, ...extra] }));
    const out = buildStateSpendingLines(input(reads));
    const lineText = JSON.stringify([out.lines, out.queue, out.report]);
    const payeeText = JSON.stringify(out.payees);
    for (const expenditure of [...(ZZ.expenditures ?? []), ...extra]) {
      if (expenditure.purposeText !== null) {
        expect(lineText).not.toContain(expenditure.purposeText);
        expect(payeeText).not.toContain(expenditure.purposeText);
      }
      if (expenditure.payeeName !== null) expect(lineText).not.toContain(expenditure.payeeName);
    }
    // Only organisations are named, by the latest spelling filed.
    expect(
      out.payees.map((p) => [p.source_key.split(':payee:')[0], p.payee_name, p.payee_entity]),
    ).toEqual([
      ['ZZ:2024:ZZ-F-200:spend:advertising', 'Fixture Signs Committee', 'CMT'],
      ['ZZ:2026:ZZ-F-100:spend:advertising', 'FIXTURE MEDIA GROUP, LLC', 'BUS'],
      ['ZZ:2026:ZZ-F-100:spend:materials', 'Fixture Print Shop', 'BUS'],
      ['ZZ:2026:ZZ-F-100:spend:not_categorised', 'Fixture Print Shop', 'BUS'],
    ]);
    for (const name of ['Fixture Person', 'Fixture Staffer', 'Fixture Org', 'Fixture Unlinked']) {
      expect(payeeText).not.toContain(name);
    }
    expect(out.payees.find((p) => p.purpose === 'advertising' && p.cycle === 2026)).toMatchObject({
      amount_cents: 200_000,
      count: 2,
      latest_date: '2025-09-10',
      source_url: 'https://fixture.example/report/R100-2',
    });
    // Each line's payee rows name a line of the output.
    const keys = new Set(out.lines.map((l) => l.source_key));
    for (const payee of out.payees) expect(keys.has(payee.line_source_key)).toBe(true);
  });

  it("an organisation-coded name with a person's LAST, FIRST shape is an individual (D-1060 item 2)", () => {
    const classes = fakeProfile('ZZ').payeeEntityClasses;
    expect(
      statePayeeOf({ payeeName: 'SMITH, JOHN', payeeEntityCode: 'BUS', payeeZip: '00000' }, classes)
        .kind,
    ).toBe('individual');
    expect(
      statePayeeOf(
        { payeeName: 'SMITH CONSULTING, LLC', payeeEntityCode: 'BUS', payeeZip: '00000' },
        classes,
      ),
    ).toMatchObject({ kind: 'organisation', name: 'SMITH CONSULTING, LLC' });
    const rows = [
      row({
        amountCents: 5_000,
        purposeCode: 'ADV',
        payeeName: 'SMITH, JOHN',
        payeeEntityCode: 'BUS',
      }),
    ];
    const out = buildStateSpendingLines(
      input([{ window: window(2026, ['ZZ-F-100']), rows, totals: [] }]),
    );
    expect(out.payees).toEqual([]);
    expect(JSON.stringify(out)).not.toContain('SMITH');
    expect(out.lines[0]).toMatchObject({
      individual_payees_cents: null,
      individual_payees_few: true,
    });
  });

  it('a state with no payee entity codes leaves payees unclassified and stores null individual totals', () => {
    const full = fakeProfile('ZZ');
    const profile = {
      purposeClasses: full.purposeClasses ?? {},
      reportUrl: (reportId: string, filerId: string) => full.reportUrl(reportId, filerId),
    };
    const out = buildStateSpendingLines(input(zzReads(), { profile }));
    expect(out.payees).toEqual([]);
    expect(out.report.payees.organisation_rows).toBe(0);
    expect(out.report.payees.individual_rows).toBe(0);
    for (const line of out.lines) {
      expect(line.individual_payees_cents).toBeNull();
      expect(line.individual_payees_few).toBe(false);
    }
    expect(
      statePayeeOf(
        { payeeName: 'Fixture Media Group LLC', payeeEntityCode: 'BUS', payeeZip: null },
        undefined,
      ).kind,
    ).toBe('unclassified');
    // Even with five or more distinct payees, a scope without a payee entity field stores null individual totals.
    const fivePayees = Array.from({ length: 6 }, (_, i) =>
      row({
        reportId: `R-${String(i)}`,
        amountCents: 1_500,
        purposeCode: 'ADV',
        payeeName: `Fixture Vendor ${String(i)}`,
        payeeEntityCode: null,
        payeeZip: '00000',
      }),
    );
    const fiveOut = buildStateSpendingLines(
      input([{ window: window(2026, ['ZZ-F-100']), rows: fivePayees, totals: [] }], { profile }),
    );
    expect(fiveOut.payees).toEqual([]);
    expect(fiveOut.report.payees.individual_rows).toBe(0);
    expect(fiveOut.lines[0]).toMatchObject({
      amount_cents: 9_000,
      individual_payees_cents: null,
      individual_payees_few: false,
    });
  });

  it('the reviewed purpose map normalises purpose texts with the shared normaliser and loads from disk', () => {
    expect(normaliseSpendingText('  Café / yard-signs—(2026)  ')).toBe(
      normalisePurposeText('  Café / yard-signs—(2026)  '),
    );
    const map = spendingPurposeMap([
      { text: 'CAFE CATERING FEES', purpose: 'events', decided_on: '2026-12-21' },
    ]);
    const lookup = purposeMapLookup(map);
    expect(lookup('  Café / catering—fees ')).toBe('events');
    expect(lookup(null)).toBeNull();
    expect(lookup('UNLISTED TEXT')).toBeNull();

    const dir = mkdtempSync(join(tmpdir(), 'state-spending-purposes-'));
    try {
      mkdirSync(join(dir, 'data', 'funding'), { recursive: true });
      writeFileSync(
        join(dir, 'data', 'funding', 'spending-purposes.yaml'),
        '- text: FIXTURE STAFF WAGES\n  purpose: administrative\n  decided_on: 2026-12-21\n',
        'utf8',
      );
      const loaded = loadStatePurposeMap(dir);
      const out = buildStateSpendingLines(input(zzReads(), { purposeMap: loaded }));
      const mapped = out.lines.find(
        (l) => l.state_filer_id === 'ZZ-F-100' && l.purpose === 'administrative',
      );
      expect(mapped).toMatchObject({ basis: 'purpose_map', amount_cents: 25_000 });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('five distinct individuals give their total and four withhold it', () => {
    const people = (n: number) =>
      Array.from({ length: n }, (_, i) =>
        row({
          reportId: `R-${String(i)}`,
          amountCents: 1_000,
          purposeCode: 'TRV',
          payeeName: `Fixture Person ${String(i)}`,
          payeeEntityCode: 'IND',
          payeeZip: '00000',
        }),
      );
    const read = (rows: StateExpenditureRow[]) =>
      buildStateSpendingLines(input([{ window: window(2026, ['ZZ-F-100']), rows, totals: [] }]))
        .lines[0];
    expect(read(people(5))).toMatchObject({
      individual_payees_cents: 5_000,
      individual_payees_few: false,
    });
    expect(read(people(4))).toMatchObject({
      individual_payees_cents: null,
      individual_payees_few: true,
    });
    // One person paid five times is one distinct individual.
    const same = people(5).map((r) => ({ ...r, payeeName: 'Fixture Person' }));
    expect(read(same)).toMatchObject({
      individual_payees_cents: null,
      individual_payees_few: true,
    });
  });

  it('a conflict is stored and queued', () => {
    const zxWindow = window(2026, ['ZX-F-1'], 'two_year_dated');
    const out = buildStateSpendingLines(
      input(
        [{ window: zxWindow, rows: ZX.expenditures ?? [], totals: ZX.expenditureTotals ?? [] }],
        {
          scope: 'ZX',
          profile: fakeProfile('ZX'),
          stateSiteUrl: 'https://fixture.example/zx-search',
        },
      ),
    );
    expect(out.lines.map((l) => [l.source_key, l.amount_cents, l.totals_agreement])).toEqual([
      ['ZX:2026:ZX-F-1:spend:advertising', 60_000, 'conflict'],
      ['ZX:2026:ZX-F-1:spend:not_categorised', 40_000, 'conflict'],
    ]);
    for (const line of out.lines) {
      // Both figures as filed; neither is adjusted.
      expect(line).toMatchObject({
        filer_itemised_cents: 100_000,
        second_source_cents: 90_000,
        second_source_url: 'https://fixture.example/report/ZX-R-1',
      });
      expect(BMoneySpendingLineSchema.safeParse(line).success).toBe(true);
    }
    expect(out.queue).toEqual([
      {
        filerId: 'ZX-F-1',
        cycle: 2026,
        itemisedCents: 100_000,
        secondSourceCents: 90_000,
        reportIds: ['ZX-R-1'],
      },
    ]);
    expect(StateSpendingAgreementQueueSchema.parse(out.queue)).toEqual(out.queue);
    expect(out.report.filers_by_agreement).toEqual({ agrees: 0, conflict: 1, no_second_source: 0 });
    // Itemised below the summary is the part not itemised, never a conflict.
    const below = buildStateSpendingLines(
      input(
        [
          {
            window: zxWindow,
            rows: ZX.expenditures ?? [],
            totals: [
              {
                filerId: 'ZX-F-1',
                reportId: 'ZX-R-1',
                periodTo: '2026-03-31',
                totalCents: 150_000,
              },
            ],
          },
        ],
        { scope: 'ZX', profile: fakeProfile('ZX') },
      ),
    );
    expect(below.lines.every((l) => l.totals_agreement === 'agrees')).toBe(true);
    expect(below.queue).toEqual([]);
  });

  it('an unreadable row withholds the filer’s second source', () => {
    const rows = [
      ...(ZX.expenditures ?? []),
      row({ filerId: 'ZX-F-1', reportId: 'ZX-R-1', date: '2026-13', amountCents: 5_000 }),
    ];
    const out = buildStateSpendingLines(
      input(
        [
          {
            window: window(2026, ['ZX-F-1'], 'two_year_dated'),
            rows,
            totals: ZX.expenditureTotals ?? [],
          },
        ],
        { scope: 'ZX', profile: fakeProfile('ZX') },
      ),
    );
    expect(out.report.rows.unreadable).toBe(1);
    const badTotal = buildStateSpendingLines(
      input(
        [
          {
            window: window(2026, ['ZX-F-1'], 'two_year_dated'),
            rows: ZX.expenditures ?? [],
            totals: [
              ...(ZX.expenditureTotals ?? []),
              { filerId: 'ZX-F-1', reportId: 'ZX-R-2', periodTo: '', totalCents: 1_000 },
            ],
          },
        ],
        { scope: 'ZX', profile: fakeProfile('ZX') },
      ),
    );
    expect(badTotal.lines.every((l) => l.totals_agreement === 'no_second_source')).toBe(true);
    for (const line of out.lines) {
      expect(line).toMatchObject({
        totals_agreement: 'no_second_source',
        second_source_cents: null,
        filer_itemised_cents: 100_000,
      });
    }
    expect(out.queue).toEqual([]);
  });

  it('an adapter without expenditures writes no line', () => {
    const out = buildStateSpendingLines(input(null));
    expect(out.lines).toEqual([]);
    expect(out.payees).toEqual([]);
    expect(out.report.read).toBe(false);
  });

  it('a filer in two windows of one cycle is built once', () => {
    const rows = ZX.expenditures ?? [];
    const out = buildStateSpendingLines(
      input(
        [
          { window: window(2026, ['ZX-F-1'], 'two_year_dated'), rows, totals: [] },
          {
            window: { ...window(2026, ['ZX-F-1'], 'two_year_dated'), chamber: 'senate' },
            rows,
            totals: [],
          },
        ],
        { scope: 'ZX', profile: fakeProfile('ZX') },
      ),
    );
    expect(out.lines.map((l) => l.source_key)).toEqual([
      'ZX:2026:ZX-F-1:spend:advertising',
      'ZX:2026:ZX-F-1:spend:not_categorised',
    ]);
    expect(out.report.rows.repeated_window).toBe(2);
  });

  it('states whose expenditure filings carry no payee entity code leave vendors unclassified instead of individual', () => {
    const vendorRow = {
      payeeName: 'Acme Media LLC',
      payeeEntityCode: null,
      payeeZip: '02108',
    };
    for (const profile of [
      maOcpfProfile,
      mnCfbProfile,
      nyBoeProfile,
      paDosProfile,
      utLtgovProfile,
    ]) {
      expect(profile.payeeEntityClasses).toBeUndefined();
      expect(statePayeeOf(vendorRow, profile.payeeEntityClasses)).toEqual({
        kind: 'unclassified',
      });
    }
  });
});
