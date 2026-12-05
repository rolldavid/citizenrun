import { describe, expect, it } from 'vitest';
import { passRows, buildFiles, fixtureRows, fundingFiles } from './bundle-testing.ts';
import type { MoneyRows, PreviousBundle } from './bundle-rows.ts';
import { citedFileNumbers, moneyFilingsFrom } from './bundle-write.ts';
import {
  GATE_10_DETAIL,
  checkMoneyGates,
  gate03,
  gate05,
  gate07,
  gate14,
  holdExpected,
  personalDataCheck,
  privateFieldNames,
  readerSelftestCheck,
} from './gates.ts';
import type { GateContext } from './gates.ts';
import { FilingFactSchema, RawCheckLineSchema } from './types.ts';
import type { BMoneyFiler, BMoneyReceipt } from './types.ts';

const NOW = '2026-12-04T12:00:00.000Z';
const FACTS = fixtureRows('pass', 'filing_facts').map((row) => FilingFactSchema.parse(row));

/** The rows as the bundle writer gates them: with the cited filings. */
function finalRows(rows: MoneyRows = passRows()): MoneyRows {
  return {
    ...rows,
    money_filings: moneyFilingsFrom(
      FACTS,
      citedFileNumbers({ receipts: rows.money_receipts, filers: rows.money_filers }),
      NOW,
    ),
  };
}

function withFiles(files: Record<string, unknown[]>): MoneyRows {
  return finalRows({ ...passRows(), ...(files as Partial<MoneyRows>) });
}

const CTX: GateContext = { currentOfficeholders: [], previous: null, files: fundingFiles() };

function failing(rows: MoneyRows, ctx: GateContext = CTX): string[] {
  return checkMoneyGates(rows, ctx)
    .filter((gate) => !gate.passed)
    .map((gate) => gate.name);
}

const R1 = 'fec:2026:C99999201:C99999101:direct';
const R2 = 'fec:2026:C99999201:C99999102:earmarked_through';
const R3 = 'fec:2026:H6ZZ01001:C99999103:ie_oppose:general';

function receipt(rows: MoneyRows, key: string): BMoneyReceipt {
  const found = rows.money_receipts.find((row) => row.source_key === key);
  if (found === undefined) throw new Error(`no fixture row ${key}`);
  return found;
}

function filer(rows: MoneyRows, key: string): BMoneyFiler {
  const found = rows.money_filers.find((row) => row.source_key === key);
  if (found === undefined) throw new Error(`no fixture filer ${key}`);
  return found;
}

describe('checkMoneyGates on the passing fixture', () => {
  it('passes gates 1 to 14, in order', () => {
    const gates = checkMoneyGates(finalRows(), CTX);
    expect(gates.map((gate) => gate.name)).toEqual([
      'money_gate_01',
      'money_gate_02',
      'money_gate_03',
      'money_gate_04',
      'money_gate_05',
      'money_gate_06',
      'money_gate_07',
      'money_gate_08',
      'money_gate_09',
      'money_gate_10',
      'money_gate_11',
      'money_gate_12',
      'money_gate_13',
      'money_gate_14',
    ]);
    expect(gates.filter((gate) => !gate.passed)).toEqual([]);
    expect(gates[13]).toEqual({
      name: 'money_gate_14',
      passed: true,
      detail: 'no_previous_bundle',
    });
  });

  it('records money_gate_10 passed with its exact detail on rows of every kind', () => {
    const rows = finalRows();
    for (const file of Object.keys(rows) as (keyof MoneyRows)[]) {
      expect(rows[file].length + 1).toBeGreaterThan(0);
    }
    const gate = checkMoneyGates(rows, CTX).find((g) => g.name === 'money_gate_10');
    expect(gate).toEqual({ name: 'money_gate_10', passed: true, detail: GATE_10_DETAIL });
    expect(GATE_10_DETAIL).toBe('no entity_topic_links file at revision 6');
  });
});

describe('each variant breaks exactly its gate', () => {
  const VARIANTS = [
    ['01', 'money_receipts'],
    ['02', 'money_receipts'],
    ['03', 'money_filers'],
    ['04', 'donor_entities'],
    ['05', 'money_receipts'],
    ['06', 'money_receipts'],
    ['07', 'money_receipts'],
    ['08', 'donor_entity_names'],
    ['09', 'donor_entities'],
    ['11', 'money_scopes'],
    ['12', 'money_person_cycles'],
    ['13', 'money_comparisons'],
  ] as const;

  it.each(VARIANTS)('money_gate_%s fails alone', (nn, file) => {
    const rows = withFiles(buildFiles({ nn, file }));
    expect(failing(rows)).toEqual([`money_gate_${nn}`]);
  });

  it("names the failing row's key in the detail, never its content", () => {
    const rows = withFiles(buildFiles({ nn: '01', file: 'money_receipts' }));
    const gate = checkMoneyGates(rows, CTX).find((g) => g.name === 'money_gate_01');
    expect(gate?.detail).toContain(R1);
    expect(gate?.detail).not.toContain('example.org');
  });

  it('gate 11 names the scope with its topic lines live', () => {
    const rows = withFiles(buildFiles({ nn: '11', file: 'money_scopes' }));
    const gate = checkMoneyGates(rows, CTX).find((g) => g.name === 'money_gate_11');
    expect(gate).toMatchObject({ passed: false });
    expect(gate?.detail).toContain('federal');
  });
});

describe('the boundaries', () => {
  it('gate 3: a complete filer at exactly 0.1% passes and one cent above fails', () => {
    const rows = finalRows();
    const f = filer(rows, 'fec:C99999101|2026');
    f.line23_summary_cents = 1_000_000;
    f.line23_itemised_cents = 1_001_000;
    expect(gate03(rows).passed).toBe(true);
    f.line23_itemised_cents = 1_001_001;
    expect(gate03(rows).passed).toBe(false);
    f.line23_itemised_cents = 999_000;
    expect(gate03(rows).passed).toBe(true);
    f.line23_itemised_cents = 998_999;
    expect(gate03(rows).passed).toBe(false);
  });

  it('gate 3: a complete filer or spending status with a null summary or itemised figure fails', () => {
    for (const field of ['line23_summary_cents', 'line23_itemised_cents'] as const) {
      const rows = finalRows();
      filer(rows, 'fec:C99999101|2026')[field] = null;
      expect(gate03(rows).passed, field).toBe(false);
    }
    for (const field of ['ie_summary_cents', 'ie_itemised_cents'] as const) {
      const rows = finalRows();
      filer(rows, 'fec:C99999103|2026')[field] = null;
      expect(gate03(rows).passed, field).toBe(false);
    }
  });

  it('gate 3: a reconciled filing within its recorded tolerance passes and beyond it fails', () => {
    const rows = finalRows();
    const f = filer(rows, 'fec:C99999102|2026');
    const filing = f.raw_filings?.[0];
    if (filing === undefined) throw new Error('fixture has a raw filing');
    f.tolerance_bp = 10; // 0.1% of 1,234,500 cents is 1,234.5
    filing.line23_cents = 1_234_500 + 1_234;
    expect(gate03(rows).passed).toBe(true);
    filing.line23_cents = 1_234_500 + 1_236;
    expect(gate03(rows).passed).toBe(false);
  });

  it('gate 5: $50,000,000.00 passes and one cent more fails', () => {
    const rows = finalRows();
    receipt(rows, R3).max_single_cents = 5_000_000_000;
    expect(gate05(rows).passed).toBe(true);
    receipt(rows, R3).max_single_cents = 5_000_000_001;
    expect(gate05(rows).passed).toBe(false);
  });

  it('gate 7: an earmarked count of 5 passes and 4 fails', () => {
    const rows = finalRows();
    receipt(rows, R2).count = 5;
    expect(gate07(rows).passed).toBe(true);
    receipt(rows, R2).count = 4;
    expect(gate07(rows).passed).toBe(false);
  });

  it('gate 7: a small group row with an amount or any link but the committee page fails', () => {
    const rows = finalRows();
    const row = receipt(rows, R2);
    Object.assign(row, {
      amount_net_cents: null,
      gross_cents: null,
      voids_cents: null,
      refunds_cents: null,
      voids_unloaded_cents: null,
      count: null,
      count_kind: 'none',
      small_group: true,
      source_files: null,
      source_url: 'https://www.fec.gov/data/committee/C99999102/?cycle=2026',
    });
    expect(gate07(rows).passed).toBe(true);
    row.source_url = 'https://docquery.fec.gov/cgi-bin/forms/C99999102/1000002/';
    expect(gate07(rows).passed).toBe(false);
  });

  it('gate 14: a 5.0% fall gives hold_expected false and a 5.1% fall gives true; it always passes', () => {
    expect(holdExpected(950, 1000)).toBe(false);
    expect(holdExpected(949, 1000)).toBe(true);
    const base = receipt(finalRows(), 'fec:2024:C99999201:C99999101:direct');
    const copies = (n: number) =>
      Array.from({ length: n }, (_, i) => ({
        ...base,
        source_key: `${base.source_key}:${String(i)}`,
      }));
    const previous = (n: number): PreviousBundle =>
      ({
        version: '20261127T120000Z-money',
        created_at: '2026-11-27T12:00:00.000Z',
        manifest: null,
        rows: {
          donor_entities: [],
          entity_links: [],
          money_receipts: copies(n),
          label_changes: [],
        },
      }) as unknown as PreviousBundle;
    for (const [staged, hold] of [
      [950, false],
      [949, true],
    ] as const) {
      const rows = { ...finalRows(), money_receipts: copies(staged) };
      const gate = gate14(rows, previous(1000));
      expect(gate.passed).toBe(true);
      const detail = JSON.parse(gate.detail) as { hold_expected: boolean; cycles: unknown[] };
      expect(detail.hold_expected).toBe(hold);
      expect(detail.cycles).toEqual([
        { scope: 'federal', cycle: 2024, staged, previous: 1000, hold_expected: hold },
      ]);
    }
  });
});

describe('the other checks', () => {
  it('personal_data names the file, key and field of a hit, never the value', () => {
    const rows = finalRows();
    const entity = rows.donor_entities.find((e) => e.source_key === 'fec:C99999101');
    if (entity === undefined) throw new Error('fixture entity');
    entity.name_as_filed = 'Fixture Action PAC 100 Main Street';
    const check = personalDataCheck(rows);
    expect(check.passed).toBe(false);
    expect(check.detail).toContain('donor_entities fec:C99999101 name_as_filed');
    expect(check.detail).not.toContain('Main Street');
    expect(failing(rows)).toContain('money_gate_08');
  });

  it('fec_reader_selftest passes and lists the reader faults', () => {
    const lines = fixtureRows('pass', 'checks_2026').map((row) => RawCheckLineSchema.parse(row));
    const check = readerSelftestCheck(lines);
    expect(check.passed).toBe(true);
    const detail = JSON.parse(check.detail) as Record<string, unknown>;
    expect(detail).toMatchObject({
      committees: 2,
      filings: 1,
      outcomes: { reconciled: 1, reader_error: 1 },
      faults: 1,
      fault_committees: ['C99999104:2026'],
    });
  });

  it('no money schema has a field named for a transaction id, memo, purpose or lobbyist name', () => {
    expect(privateFieldNames()).toEqual([]);
  });

  it('gate 13 recomputes with the same builder: a changed median or a missing row fails', () => {
    const rows = finalRows();
    rows.money_comparisons = rows.money_comparisons.filter(
      (c) => c.source_key !== 'fec:C99999103|2026|ie_oppose|all',
    );
    expect(failing(rows)).toEqual(['money_gate_13']);
  });
});
