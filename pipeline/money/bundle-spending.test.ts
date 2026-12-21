import type { BMoneySpendingLine } from '@citizenrun/shared/kinds';
import { describe, expect, it } from 'vitest';
import { emptyMoneyRows } from './bundle-rows.ts';
import { gate18, spendingFiles, withoutWithdrawnFilers } from './bundle-spending.ts';
import type { BFinanceFilerLink, BMoneyScope } from './types.ts';

const CHECKED_AT = '2026-12-20T12:00:00.000Z';
const CMTE = 'C99000001';

function line(p: Partial<BMoneySpendingLine> = {}): BMoneySpendingLine {
  return {
    source_key: `fec:2026:${CMTE}:spend:advertising`,
    scope: 'federal',
    cycle: 2026,
    filer_kind: 'fec_committee',
    fec_committee_id: CMTE,
    state_filer_id: null,
    purpose: 'advertising',
    basis: 'filed_code',
    amount_cents: 60_000,
    count: 2,
    filer_itemised_cents: 100_000,
    second_source_cents: 100_000,
    second_source_url: `https://www.fec.gov/data/committee/${CMTE}/?cycle=2026`,
    totals_agreement: 'agrees',
    built_from: 'bulk_oppexp',
    through: '2026-06-30',
    source_url: `https://www.fec.gov/data/disbursements/?committee_id=${CMTE}&two_year_transaction_period=2026`,
    source_files: [2_000_100],
    checked_at: CHECKED_AT,
    individual_payees_cents: null,
    individual_payees_few: false,
    ...p,
  };
}

const travel = (p: Partial<BMoneySpendingLine> = {}) =>
  line({
    source_key: `fec:2026:${CMTE}:spend:travel`,
    purpose: 'travel',
    amount_cents: 40_000,
    count: 1,
    ...p,
  });

function payee(amount: number, lineKey = `fec:2026:${CMTE}:spend:advertising`) {
  return {
    source_key: `${lineKey}:payee:0123456789abcdef`,
    line_source_key: lineKey,
    scope: 'federal',
    cycle: 2026,
    purpose: 'advertising',
    payee_name: 'Fixture Media LLC',
    payee_entity: 'ORG',
    amount_cents: amount,
    count: 1,
    latest_date: '2026-06-30',
    source_url: `https://docquery.fec.gov/cgi-bin/forms/${CMTE}/2000100/`,
    checked_at: CHECKED_AT,
  };
}

function rowsWith(links: BFinanceFilerLink[], scopes: BMoneyScope[] = []) {
  const rows = emptyMoneyRows();
  rows.finance_filer_links = links;
  rows.money_scopes = scopes;
  return rows;
}

const LINK: BFinanceFilerLink = {
  source_key: `p:1|${CMTE}|2026`,
  person_key: 'p:1',
  scope: 'federal',
  cycle: 2026,
  filer_kind: 'fec_committee',
  fec_candidate_id: 'H6ZZ99901',
  fec_committee_id: CMTE,
  state_filer_id: null,
  committee_name: 'Fixture for Congress',
  fec_committee_type: 'H',
  fec_designation: 'A',
  link_kind: 'campaign',
  campaign_group: 'house',
  method: 'admin',
  reviewed_on: '2026-12-01',
  checked_at: CHECKED_AT,
};

describe('money_gate_18 on the bundle', () => {
  it('passes lines that resolve an A link, sum to their filer total and agree by the spending rule', () => {
    const result = gate18({ lines: [line(), travel()], payees: [payee(60_000)] }, rowsWith([LINK]));
    expect(result).toEqual({ name: 'money_gate_18', passed: true, detail: 'checked 3 rows' });
  });

  it('fails a line whose committee has no P or A link, naming its key', () => {
    const result = gate18(
      { lines: [line(), travel()], payees: [] },
      rowsWith([{ ...LINK, fec_designation: 'D', link_kind: 'leadership_pac' }]),
    );
    expect(result.passed).toBe(false);
    expect(result.detail).toContain(`fec:2026:${CMTE}:spend:advertising (no own campaign link`);
  });

  it('fails a filer total that is not the sum of its lines, and a stored agrees whose figures conflict', () => {
    const wrongTotal = gate18(
      { lines: [line(), travel({ filer_itemised_cents: 99_000 })], payees: [] },
      rowsWith([LINK]),
    );
    expect(wrongTotal.detail).toContain("filer_itemised_cents is not the sum of its filer's lines");
    const conflict = gate18(
      {
        lines: [line({ second_source_cents: 50_000 }), travel({ second_source_cents: 50_000 })],
        payees: [],
      },
      rowsWith([LINK]),
    );
    expect(conflict.passed).toBe(false);
    expect(conflict.detail).toContain("totals_agreement is not the spending rule's");
  });

  it('fails a payee of no line and payees summing above their line', () => {
    const orphan = gate18(
      {
        lines: [line(), travel()],
        payees: [{ ...payee(1_000, `fec:2026:${CMTE}:spend:polling`), purpose: 'polling' }],
      },
      rowsWith([LINK]),
    );
    expect(orphan.detail).toContain('(a payee of no line)');
    const above = gate18({ lines: [line(), travel()], payees: [payee(60_001)] }, rowsWith([LINK]));
    expect(above.detail).toContain('its payees sum above its amount');
  });

  it('fails a row that does not parse and a source off the money hosts', () => {
    const result = gate18(
      {
        lines: [
          line({ source_url: 'https://example.test/disbursements' }),
          travel(),
          { source_key: 'fec:2026:C99000001:spend:polling', payee_name: 'x' },
        ],
        payees: [{ ...payee(10), payee_name: 'Fixture Person, 123 Fixture St' }],
      },
      rowsWith([LINK]),
    );
    expect(result.detail).toContain('source_url is off the money hosts');
    expect(result.detail).toContain('fec:2026:C99000001:spend:polling (does not parse)');
    expect(result.detail).toContain(':payee:0123456789abcdef (does not parse)');
  });

  it("fails a payee named in a person's LAST, FIRST shape (D-1060 item 2)", () => {
    const result = gate18(
      { lines: [line(), travel()], payees: [{ ...payee(10), payee_name: 'SMITH, JOHN' }] },
      rowsWith([LINK]),
    );
    expect(result.passed).toBe(false);
    expect(result.detail).toContain(':payee:0123456789abcdef (personal data)');
    expect(result.detail).not.toContain('SMITH');
    const organisation = gate18(
      {
        lines: [line(), travel()],
        payees: [{ ...payee(10), payee_name: 'SMITH CONSULTING, LLC' }],
      },
      rowsWith([LINK]),
    );
    expect(organisation.passed).toBe(true);
  });

  it("resolves a state line through the state filer link and the scope's official hosts", () => {
    const state = line({
      source_key: 'ZZ:2026:F-1:spend:advertising',
      scope: 'ZZ',
      filer_kind: 'state_filer',
      fec_committee_id: null,
      state_filer_id: 'F-1',
      filer_itemised_cents: 60_000,
      second_source_cents: null,
      second_source_url: null,
      totals_agreement: 'no_second_source',
      built_from: 'state_file',
      source_files: null,
      source_url: 'https://cf.fixture.test/reports/1',
    });
    const stateLink: BFinanceFilerLink = {
      ...LINK,
      source_key: 'p:1|F-1|2026',
      scope: 'ZZ',
      filer_kind: 'state_filer',
      fec_candidate_id: null,
      fec_committee_id: null,
      state_filer_id: 'F-1',
      fec_committee_type: null,
      fec_designation: null,
      campaign_group: null,
    };
    const scope = { scope: 'ZZ', official_hosts: ['cf.fixture.test'] } as unknown as BMoneyScope;
    expect(gate18({ lines: [state], payees: [] }, rowsWith([stateLink], [scope])).passed).toBe(
      true,
    );
    expect(gate18({ lines: [state], payees: [] }, rowsWith([stateLink], [])).passed).toBe(false);
  });
});

describe('the spending files of a bundle', () => {
  it('lists none before any output has them, and the federal and state rows by source key after', () => {
    expect(spendingFiles({ lines: null, payees: null }, [], false)).toBeNull();
    expect(spendingFiles({ lines: null, payees: null }, [], true)).toEqual({
      lines: [],
      payees: [],
    });
    const files = spendingFiles(
      { lines: [line()], payees: [] },
      [{ spendingLines: [{ source_key: 'ZZ:2026:F-1:spend:travel' }], spendingPayees: [] }],
      false,
    );
    // Sorted by source key, byte for byte, as every bundle file is.
    expect(files?.lines.map((row) => (row as { source_key: string }).source_key)).toEqual([
      'ZZ:2026:F-1:spend:travel',
      `fec:2026:${CMTE}:spend:advertising`,
    ]);
  });
});

describe('the spending files after a finance_link withdraw', () => {
  const OTHER = 'C99000002';
  const otherLine = line({
    source_key: `fec:2026:${OTHER}:spend:advertising`,
    fec_committee_id: OTHER,
    filer_itemised_cents: 60_000,
    second_source_cents: 60_000,
    second_source_url: `https://www.fec.gov/data/committee/${OTHER}/?cycle=2026`,
    source_url: `https://www.fec.gov/data/disbursements/?committee_id=${OTHER}&two_year_transaction_period=2026`,
  });
  const otherLink: BFinanceFilerLink = {
    ...LINK,
    source_key: `p:2|${OTHER}|2026`,
    person_key: 'p:2',
    fec_committee_id: OTHER,
  };

  it("leaves out the withdrawn filer's lines and their payees, and keeps every other filer's", () => {
    const files = {
      lines: [line(), travel(), otherLine],
      payees: [payee(60_000), payee(10_000, otherLine.source_key)],
    };
    const after = withoutWithdrawnFilers(files, [LINK, otherLink], [otherLink]);
    expect(after).toEqual({
      lines: [otherLine],
      payees: [payee(10_000, otherLine.source_key)],
    });
    expect(gate18(after, rowsWith([otherLink])).passed).toBe(true);
  });

  it('keeps a filer that still has an own link, and a line no link resolved before, for the gate', () => {
    const files = { lines: [line(), otherLine], payees: [payee(60_000)] };
    const secondLink = { ...LINK, source_key: `p:3|${CMTE}|2026`, person_key: 'p:3' };
    expect(withoutWithdrawnFilers(files, [LINK, secondLink], [secondLink])).toBe(files);
    // A line that resolved through no link before the overrides is not withdrawn: the gate fails it.
    const unlinked = withoutWithdrawnFilers(files, [LINK], [LINK]);
    expect(unlinked).toBe(files);
    expect(gate18(unlinked, rowsWith([LINK])).passed).toBe(false);
  });
});
