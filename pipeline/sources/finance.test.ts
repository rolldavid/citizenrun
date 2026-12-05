import { describe, expect, it } from 'vitest';
import { balanceFacts, balanceQuote } from './finance.ts';
import type { FinanceBalance, OfficeholderRef } from './finance.ts';

const CHECKED_AT = '2027-03-01T12:00:00.000Z';
const OFFICE = 'zz-fixture-state-senate-district-1';
const SOURCE_URL = 'https://example.test/fixture-finance-search';

const BALANCE: FinanceBalance = {
  filerName: 'Person, Fixture Q',
  officeText: 'ZZSEN|1|',
  endingBalanceCents: 12345067,
  reportDate: '2027-01-15',
  sourceUrl: SOURCE_URL,
};

const HOLDER: OfficeholderRef = {
  sourceKey: 'zz-fixture-holder-1',
  officeSlug: OFFICE,
  firstName: 'Fixture',
  lastName: 'Person',
  current: true,
};

/** The fixture's office codes: one senate district, nothing else. */
function resolveOffice(officeText: string): string | null {
  return officeText === 'ZZSEN|1|' ? OFFICE : null;
}

describe('balance facts', () => {
  it('one officeholder matches by name and office', () => {
    const result = balanceFacts({
      balances: [BALANCE],
      officeholders: [HOLDER, { ...HOLDER, sourceKey: 'zz-fixture-holder-2', firstName: 'Other' }],
      resolveOffice,
      checkedAt: CHECKED_AT,
    });
    expect(result).toMatchObject({
      matched: 1,
      unmatchedOffice: 0,
      unmatchedName: 0,
      ambiguous: 0,
    });
    const evidence = (value: number | string) => ({
      kind: 'dataset',
      value,
      source_url: SOURCE_URL,
      quote: 'Person, Fixture Q | ZZSEN|1| | period ending 2027-01-15 | ending balance 123450.67',
      rule_citation: null,
      checked_at: CHECKED_AT,
    });
    expect(result.facts).toEqual([
      {
        table: 'officeholders',
        key: 'zz-fixture-holder-1',
        field: 'cash_on_hand_cents',
        value: 12345067,
        evidence: evidence(12345067),
        origin: 's07-money',
      },
      {
        table: 'officeholders',
        key: 'zz-fixture-holder-1',
        field: 'cash_as_of',
        value: '2027-01-15',
        evidence: evidence('2027-01-15'),
        origin: 's07-money',
      },
      {
        table: 'officeholders',
        key: 'zz-fixture-holder-1',
        field: 'cash_source_url',
        value: SOURCE_URL,
        evidence: evidence(SOURCE_URL),
        origin: 's07-money',
      },
    ]);
  });

  it('an office the adapter cannot place matches nothing', () => {
    const result = balanceFacts({
      balances: [{ ...BALANCE, officeText: 'ZZJUDGE|1|' }],
      officeholders: [HOLDER],
      resolveOffice,
      checkedAt: CHECKED_AT,
    });
    expect(result).toMatchObject({ matched: 0, unmatchedOffice: 1, facts: [] });
  });

  it('a different name matches nothing', () => {
    const result = balanceFacts({
      balances: [{ ...BALANCE, filerName: 'Other, Fixture' }],
      officeholders: [HOLDER],
      resolveOffice,
      checkedAt: CHECKED_AT,
    });
    expect(result).toMatchObject({ matched: 0, unmatchedName: 1, facts: [] });
  });

  it('the holder of another office matches nothing', () => {
    const result = balanceFacts({
      balances: [BALANCE],
      officeholders: [{ ...HOLDER, officeSlug: 'zz-fixture-state-senate-district-2' }],
      resolveOffice,
      checkedAt: CHECKED_AT,
    });
    expect(result).toMatchObject({ matched: 0, unmatchedName: 1, facts: [] });
  });

  it('two officeholders with one name key are ambiguous', () => {
    const result = balanceFacts({
      balances: [BALANCE],
      officeholders: [
        HOLDER,
        { ...HOLDER, sourceKey: 'zz-fixture-holder-2', firstName: 'FIXTURE', lastName: 'Pérson' },
      ],
      resolveOffice,
      checkedAt: CHECKED_AT,
    });
    expect(result).toMatchObject({ matched: 0, ambiguous: 1, facts: [] });
  });

  it('a past officeholder is ignored', () => {
    const result = balanceFacts({
      balances: [BALANCE],
      officeholders: [{ ...HOLDER, current: false }],
      resolveOffice,
      checkedAt: CHECKED_AT,
    });
    expect(result).toMatchObject({ matched: 0, unmatchedName: 1, facts: [] });
  });

  it('the quote names the row', () => {
    expect(balanceQuote(BALANCE)).toBe(
      'Person, Fixture Q | ZZSEN|1| | period ending 2027-01-15 | ending balance 123450.67',
    );
    expect(balanceQuote({ ...BALANCE, endingBalanceCents: 7 })).toBe(
      'Person, Fixture Q | ZZSEN|1| | period ending 2027-01-15 | ending balance 0.07',
    );
    expect(balanceQuote({ ...BALANCE, endingBalanceCents: 0 })).toMatch(/ending balance 0\.00$/);
  });
});
