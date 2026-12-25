import { describe, expect, it } from 'vitest';
import { ConflictRowSchema } from '../lib/conflicts.ts';
import { balanceFacts, balanceQuote, cashConflicts, filerNameKeys } from './finance.ts';
import type { FinanceBalance, OfficeholderRef, SourcedBalance } from './finance.ts';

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

  it('matches normalized exact first and last name in both first-last and last-first formats', () => {
    expect(filerNameKeys('Fixture Person')).toContain('fixture person');
    expect(filerNameKeys('Person, Fixture Q')).toContain('fixture person');
    expect(filerNameKeys('Person, Robert W. (Fixture Person)')).toContain('fixture person');

    const firstLast = balanceFacts({
      balances: [{ ...BALANCE, filerName: 'Fixture Q. Person' }],
      officeholders: [HOLDER],
      resolveOffice,
      checkedAt: CHECKED_AT,
    });
    expect(firstLast.matched).toBe(1);
    expect(firstLast.facts).toHaveLength(3);

    const hyphenated = balanceFacts({
      balances: [{ ...BALANCE, filerName: 'Fixture Doe-Person' }],
      officeholders: [{ ...HOLDER, firstName: 'Fixture', lastName: 'Doe Person' }],
      resolveOffice,
      checkedAt: CHECKED_AT,
    });
    expect(hyphenated.matched).toBe(1);

    // Ambiguous holders with the same normalized first+last name still publish nothing.
    const ambiguous = balanceFacts({
      balances: [{ ...BALANCE, filerName: 'Fixture Person' }],
      officeholders: [
        HOLDER,
        { ...HOLDER, sourceKey: 'zz-fixture-holder-2', firstName: 'FIXTURE', lastName: 'Person' },
      ],
      resolveOffice,
      checkedAt: CHECKED_AT,
    });
    expect(ambiguous.matched).toBe(0);
    expect(ambiguous.ambiguous).toBe(1);
    expect(ambiguous.facts).toEqual([]);
  });

  it('skips undated or negative cash balances even if passed directly', () => {
    const result = balanceFacts({
      balances: [
        { ...BALANCE, reportDate: '' },
        { ...BALANCE, reportDate: '2027-02-30' },
        { ...BALANCE, endingBalanceCents: -500 },
      ],
      officeholders: [HOLDER],
      resolveOffice,
      checkedAt: CHECKED_AT,
    });
    expect(result.matched).toBe(0);
    expect(result.facts).toEqual([]);
  });
});

// A county office of a made-up state: the jurisdiction by its exact name among the state's units,
// then the office by its title among that jurisdiction's offices.
const COUNTY = { key: 'census:zz-fixture-county', kind: 'county', name: 'Fixture County' };
const OTHER_COUNTY = { key: 'census:zz-other-county', kind: 'county', name: 'Other County' };
const UNITS = [COUNTY, OTHER_COUNTY];
const COMMISSIONER = 'zz-fixture-county-commissioner-district-2';
const LOCAL_OFFICES = [
  { slug: COMMISSIONER, title: 'County Commissioner, District 2', jurisdictionKey: COUNTY.key },
  {
    slug: 'zz-other-county-commissioner-district-2',
    title: 'County Commissioner, District 2',
    jurisdictionKey: OTHER_COUNTY.key,
  },
];
const LOCAL_HOLDER: OfficeholderRef = {
  sourceKey: 'zz-fixture-holder-commissioner',
  officeSlug: COMMISSIONER,
  firstName: 'Fixture',
  lastName: 'Commissioner',
  current: true,
};

/** `<office>|<jurisdiction>`: the jurisdiction by exact name, then the office by title within it. */
function resolveLocal(officeText: string): string | null {
  const [office = '', place = ''] = officeText.split('|');
  const unit = UNITS.find((candidate) => candidate.name === place);
  if (unit === undefined) return null;
  const matches = LOCAL_OFFICES.filter(
    (candidate) => candidate.jurisdictionKey === unit.key && candidate.title === office,
  );
  return matches.length === 1 ? (matches[0]?.slug ?? null) : null;
}

const isLocalOffice = (slug: string) =>
  LOCAL_OFFICES.some((office) => office.slug === slug && office.jurisdictionKey !== 'state:ZZ');

describe('local holders', () => {
  it('a local holder matches by jurisdiction and office', () => {
    const balance: FinanceBalance = {
      filerName: 'Commissioner, Fixture',
      officeText: 'County Commissioner, District 2|Fixture County',
      endingBalanceCents: 250_00,
      reportDate: '2027-01-31',
      sourceUrl: SOURCE_URL,
    };
    const result = balanceFacts({
      balances: [
        balance,
        // The same office title in a county the state does not have: no office.
        { ...balance, officeText: 'County Commissioner, District 2|Nowhere County' },
        // The other county's commissioner is not this holder.
        { ...balance, officeText: 'County Commissioner, District 2|Other County' },
      ],
      officeholders: [LOCAL_HOLDER, HOLDER],
      resolveOffice: resolveLocal,
      isLocalOffice,
      checkedAt: CHECKED_AT,
    });
    expect(result).toMatchObject({
      matched: 1,
      matchedLocal: 1,
      unmatchedOffice: 1,
      unmatchedName: 1,
      ambiguous: 0,
      conflicts: [],
    });
    expect(result.facts.map((fact) => [fact.key, fact.field, fact.value])).toEqual([
      [LOCAL_HOLDER.sourceKey, 'cash_on_hand_cents', 25000],
      [LOCAL_HOLDER.sourceKey, 'cash_as_of', '2027-01-31'],
      [LOCAL_HOLDER.sourceKey, 'cash_source_url', SOURCE_URL],
    ]);
  });

  it('a state-level match is not counted as local', () => {
    const result = balanceFacts({
      balances: [BALANCE],
      officeholders: [HOLDER],
      resolveOffice,
      isLocalOffice,
      checkedAt: CHECKED_AT,
    });
    expect(result).toMatchObject({ matched: 1, matchedLocal: 0 });
  });
});

const URL_A = 'https://authority.example.test/report/1';
const URL_B = 'https://second.example.test/filer/1';

/** The holder's balance from source `sourceId`. */
function sourced(sourceId: string, over: Partial<FinanceBalance> = {}): SourcedBalance {
  return { ...BALANCE, sourceUrl: sourceId === 'zz-a' ? URL_A : URL_B, ...over, sourceId };
}

describe('two sources', () => {
  it('two equal sources give two evidences', () => {
    const result = balanceFacts({
      balances: [sourced('zz-a'), sourced('zz-b')],
      officeholders: [HOLDER],
      resolveOffice,
      authority: ['zz-a'],
      checkedAt: CHECKED_AT,
    });
    expect(result.conflicts).toEqual([]);
    expect(result.matched).toBe(2);
    const cash = result.facts.filter((fact) => fact.field === 'cash_on_hand_cents');
    expect(cash.map((fact) => [fact.key, fact.value, fact.evidence.kind])).toEqual([
      [HOLDER.sourceKey, 12345067, 'dataset'],
      [HOLDER.sourceKey, 12345067, 'dataset'],
    ]);
    expect(new Set(cash.map((fact) => fact.evidence.source_url))).toEqual(new Set([URL_A, URL_B]));
    const asOf = result.facts.filter((fact) => fact.field === 'cash_as_of');
    expect(asOf.map((fact) => fact.evidence.source_url)).toEqual([URL_A, URL_B]);
    // The source link is the authority's own.
    expect(
      result.facts.filter((fact) => fact.field === 'cash_source_url').map((fact) => fact.value),
    ).toEqual([URL_A]);
    // One source given twice is still one source.
    const once = balanceFacts({
      balances: [sourced('zz-a'), sourced('zz-a')],
      officeholders: [HOLDER],
      resolveOffice,
      checkedAt: CHECKED_AT,
    });
    expect(once.facts.filter((fact) => fact.field === 'cash_on_hand_cents')).toHaveLength(1);
  });

  it('two different amounts are a conflict', () => {
    const result = balanceFacts({
      // The second source comes first in the input; the authority's amount is still written.
      balances: [sourced('zz-b', { endingBalanceCents: 999 }), sourced('zz-a')],
      officeholders: [HOLDER],
      resolveOffice,
      authority: ['zz-a'],
      checkedAt: CHECKED_AT,
    });
    expect(result.facts.map((fact) => [fact.field, fact.value])).toEqual([
      ['cash_on_hand_cents', 12345067],
      ['cash_as_of', '2027-01-15'],
      ['cash_source_url', URL_A],
    ]);
    expect(result.facts.every((fact) => fact.evidence.source_url === URL_A)).toBe(true);
    expect(result.conflicts).toEqual([
      {
        table: 'officeholders',
        row_key: HOLDER.sourceKey,
        field: 'cash_on_hand_cents',
        chosen: { value: '12345067', source_url: URL_A, checked_at: CHECKED_AT },
        others: [
          {
            value: '999',
            source_url: URL_B,
            quote: 'Person, Fixture Q | ZZSEN|1| | period ending 2027-01-15 | ending balance 9.99',
            checked_at: CHECKED_AT,
          },
        ],
      },
    ]);
    for (const row of result.conflicts) {
      expect(ConflictRowSchema.parse(row)).toEqual(row);
    }
    // With no authority named, the source whose id sorts first, whatever the input order.
    const unnamed = balanceFacts({
      balances: [sourced('zz-b', { endingBalanceCents: 999 }), sourced('zz-a')],
      officeholders: [HOLDER],
      resolveOffice,
      checkedAt: CHECKED_AT,
    });
    expect(unnamed.facts[0]?.value).toBe(12345067);
    expect(unnamed.conflicts).toHaveLength(1);
  });

  it('the newest period wins across sources', () => {
    const result = balanceFacts({
      balances: [
        sourced('zz-a'),
        sourced('zz-b', { endingBalanceCents: 4_200, reportDate: '2027-03-31' }),
      ],
      officeholders: [HOLDER],
      resolveOffice,
      authority: ['zz-a'],
      checkedAt: CHECKED_AT,
    });
    expect(result.conflicts).toEqual([]);
    expect(result.facts.map((fact) => [fact.field, fact.value, fact.evidence.source_url])).toEqual([
      ['cash_on_hand_cents', 4200, URL_B],
      ['cash_as_of', '2027-03-31', URL_B],
      ['cash_source_url', URL_B, URL_B],
    ]);
    // Within one source too: the older report of the holder is not written.
    const one = balanceFacts({
      balances: [
        sourced('zz-a', { reportDate: '2026-12-31', endingBalanceCents: 1 }),
        sourced('zz-a'),
      ],
      officeholders: [HOLDER],
      resolveOffice,
      checkedAt: CHECKED_AT,
    });
    expect(one.conflicts).toEqual([]);
    expect(one.facts.map((fact) => fact.value)).toEqual([12345067, '2027-01-15', URL_A]);
  });

  it('each source resolves its own office text', () => {
    const seen: [string, string][] = [];
    const result = balanceFacts({
      balances: [sourced('zz-a'), sourced('zz-b', { officeText: 'B-SENATE-1' })],
      officeholders: [HOLDER],
      resolveOffice: (text, sourceId) => {
        seen.push([text, sourceId]);
        return (sourceId === 'zz-a' && text === 'ZZSEN|1|') ||
          (sourceId === 'zz-b' && text === 'B-SENATE-1')
          ? OFFICE
          : null;
      },
      checkedAt: CHECKED_AT,
    });
    expect(seen).toEqual([
      ['ZZSEN|1|', 'zz-a'],
      ['B-SENATE-1', 'zz-b'],
    ]);
    expect(result.matched).toBe(2);
  });

  it('a conflict row lists at most five other amounts and never adds them', () => {
    const others = [1, 2, 3, 4, 5, 6].map((cents) =>
      sourced(`zz-b${String(cents)}`, { endingBalanceCents: cents }),
    );
    const [row] = cashConflicts(
      [{ holderKey: HOLDER.sourceKey, chosen: sourced('zz-a'), others }],
      CHECKED_AT,
    );
    expect(row?.others.map((other) => other.value)).toEqual(['1', '2', '3', '4', '5']);
    expect(row?.chosen.value).toBe('12345067');
  });
});
