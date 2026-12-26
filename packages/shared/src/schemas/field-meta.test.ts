import { describe, expect, it } from 'vitest';
import { SOURCE_CADENCES } from '../freshness/source-cadences.ts';
import { STORED_CHECK_LAG_HOURS } from '../freshness/targets.ts';
import { FieldMetaSchema } from './common.ts';
import { fieldMetaEntries, freshnessOf, nameProofOf, toFieldMeta } from './field-meta.ts';
import type { FieldMetaOptions } from './field-meta.ts';

const ROW = {
  source_url: 'https://example.test/fixture-ordinance',
  quote: 'Fixture quote of the ordinance.',
  confidence: 'high',
  checked_at: '2027-03-05T17:00:00.000Z',
};

// One hour after the fixture check: inside every family's target.
const NOW = new Date('2027-03-05T18:00:00.000Z');
const PAGES: FieldMetaOptions = { family: 'official_pages', now: NOW };
const TABLE = { table: 'offices', now: NOW } as const;

const META = {
  sourceUrl: 'https://example.test/fixture-ordinance',
  quote: 'Fixture quote of the ordinance.',
  confidence: 'high',
  checkedAt: '2027-03-05T17:00:00.000Z',
  ruleCitation: null,
  asOf: '2027-03-05',
  stale: false,
  secondSourceUrl: null,
  conflict: null,
};

/** `now` this many hours after `checkedAt`. */
function hoursAfter(checkedAt: string, hours: number): Date {
  return new Date(Date.parse(checkedAt) + hours * 3_600_000);
}

describe('toFieldMeta', () => {
  it('maps the stored keys', () => {
    expect(
      toFieldMeta(
        {
          ...ROW,
          rule_citation: 'Fixture Code § 12-3',
          population_source: 'acs5',
          population_year: 2023,
        },
        PAGES,
      ),
    ).toEqual({ ...META, ruleCitation: 'Fixture Code § 12-3' });
  });

  it('an absent rule citation is null', () => {
    expect(toFieldMeta(ROW, PAGES)).toEqual(META);
  });

  it('says how often its source is checked, only of one source that is on time', () => {
    const daily = { ...ROW, source_url: SOURCE_CADENCES.daily[0] };
    const weekly = { ...ROW, source_url: SOURCE_CADENCES.weekly[0] };
    const read = (row: unknown, hours = 1) => {
      const meta = toFieldMeta(row, { ...PAGES, now: hoursAfter(ROW.checked_at, hours) });
      return meta === null ? undefined : FieldMetaSchema.parse(meta);
    };
    expect(read(daily)?.cadence).toBe('daily');
    expect(read(weekly)?.cadence).toBe('weekly');
    // Late for its rhythm, though not yet past the target of a stored check.
    expect(read(daily, 31)).toMatchObject({ stale: false });
    expect(read(daily, 31)).not.toHaveProperty('cadence');
    // Inside the rhythm, but past the target of its family: only the day is said.
    expect(read(weekly, 150)).toMatchObject({ stale: true });
    expect(read(weekly, 150)).not.toHaveProperty('cadence');
    const second = { ...daily, second_source_url: 'https://example.test/second' };
    expect(read(second)).not.toHaveProperty('cadence');
    expect(read({ ...daily, confidence: 'low' })).not.toHaveProperty('cadence');
    expect(read({ ...daily, checked_at: '2027-03-05T00:00:00.000Z' })).not.toHaveProperty(
      'cadence',
    );
    const conflict = [{ value: '4', source_url: null, quote: null, checked_at: ROW.checked_at }];
    expect(read({ ...daily, conflict })).not.toHaveProperty('cadence');
    const name = (row: unknown) => {
      const meta = read(row);
      return meta === undefined ? undefined : nameProofOf(meta).cadence;
    };
    expect(name(daily)).toBe('daily');
    expect(name(ROW)).toBeNull();
  });

  it('a mapped entry parses as the wire FieldMeta', () => {
    expect(FieldMetaSchema.parse(toFieldMeta(ROW, PAGES))).toEqual(META);
  });

  it('the address of a source goes out only where it holds no personal data, escaped or not', () => {
    const page = 'https://example.test/fixture-page';
    const withheld = [
      `${page}?by=jane@fixture.example`,
      `${page}?by=jane%40fixture.example`,
      `${page}?by=jane%2540fixture.example`,
      `${page}?by=jane%252540fixture.example`,
      `${page}?call=(555)%20555-0100`,
      `${page}?at=12+Fixture+Lane`,
    ];
    for (const address of withheld) {
      const meta = toFieldMeta(
        {
          ...ROW,
          source_url: address,
          second_source_url: address,
          conflict: [{ value: 'b', source_url: address, quote: 'b', checked_at: ROW.checked_at }],
        },
        PAGES,
      );
      // The value is as sure as it was: only the address is kept back, and that is said.
      expect(FieldMetaSchema.parse(meta), address).toMatchObject({
        sourceUrl: null,
        sourceWithheld: true,
        confidence: 'high',
        secondSourceUrl: null,
        conflict: [{ value: 'b', sourceUrl: null, sourceWithheld: true }],
      });
    }
    for (const address of [
      `${page}?a=1%202&b=50%25`,
      `${page}/%E2%80%93/%zz`,
      `${page}/@council`,
    ]) {
      expect(toFieldMeta({ ...ROW, source_url: address }, PAGES)).toMatchObject({
        sourceUrl: address,
        confidence: 'high',
      });
      expect(toFieldMeta({ ...ROW, source_url: address }, PAGES)).not.toHaveProperty(
        'sourceWithheld',
      );
    }
    // A default has no source, which is another thing.
    const none = toFieldMeta({ ...ROW, source_url: null, quote: null, confidence: 'low' }, PAGES);
    expect(none).not.toHaveProperty('sourceWithheld');
    expect(FieldMetaSchema.safeParse({ ...none, confidence: 'high' }).success).toBe(false);
  });

  it('an offset instant does not parse', () => {
    const offset = { ...ROW, checked_at: '2027-03-05T17:00:00+00:00' };
    expect(toFieldMeta(offset, PAGES)).toBeNull();
    expect(
      fieldMetaEntries(
        { pay_annual_cents: offset },
        [['payAnnualCents', 'pay_annual_cents', 1_200_000]],
        TABLE,
      ),
    ).toEqual({ entries: {}, invalid: ['pay_annual_cents'] });
  });

  it('a stored entry that does not parse gives null', () => {
    expect(toFieldMeta(null, PAGES)).toBeNull();
    expect(toFieldMeta('high', PAGES)).toBeNull();
    expect(toFieldMeta({ ...ROW, source_url: null }, PAGES)).toBeNull();
    expect(toFieldMeta({ ...ROW, source_url: 'http://example.test/plain' }, PAGES)).toBeNull();
    expect(toFieldMeta({ ...ROW, extra: true }, PAGES)).toBeNull();
  });

  it('a holder meta an hour past its target and the lag is stale, with its date as asOf', () => {
    const checked = '2027-03-04T23:30:00.000Z';
    const meta = toFieldMeta(
      { ...ROW, checked_at: checked },
      { family: 'holders', now: hoursAfter(checked, 25 + STORED_CHECK_LAG_HOURS) },
    );
    expect(meta).toMatchObject({ asOf: '2027-03-04', stale: true });
  });

  it('an official-page meta an hour short of its target and the lag is not stale', () => {
    const meta = toFieldMeta(ROW, {
      family: 'official_pages',
      now: hoursAfter(ROW.checked_at, 23 + STORED_CHECK_LAG_HOURS),
    });
    expect(meta).toMatchObject({ asOf: '2027-03-05', stale: false });
  });

  it('a value exactly at its target and the lag is not past it; a minute more is', () => {
    const at = hoursAfter(ROW.checked_at, 24 + STORED_CHECK_LAG_HOURS);
    expect(toFieldMeta(ROW, { family: 'holders', now: at })?.stale).toBe(false);
    const later = new Date(at.getTime() + 60_000);
    expect(toFieldMeta(ROW, { family: 'holders', now: later })?.stale).toBe(true);
  });

  it('a meta that is always the last check is stale an hour past its target', () => {
    const now = hoursAfter(ROW.checked_at, 25);
    const opts = { family: 'official_pages', now } as const;
    expect(toFieldMeta(ROW, { ...opts, lastChecked: true })?.stale).toBe(true);
    expect(toFieldMeta(ROW, { ...opts, lastChecked: false })?.stale).toBe(false);
    expect(toFieldMeta(ROW, opts)?.stale).toBe(false);
  });

  it('a certified result is never stale', () => {
    const years = hoursAfter(ROW.checked_at, 24 * 900);
    expect(
      toFieldMeta(ROW, {
        family: 'results',
        now: years,
        certified: true,
        electionDate: '2027-03-01',
      })?.stale,
    ).toBe(false);
    // The same result uncertified, 30 hours after a check, a few days after its election, is: the
    // check of a result never lags.
    expect(
      toFieldMeta(ROW, {
        family: 'results',
        now: hoursAfter(ROW.checked_at, 30),
        certified: false,
        electionDate: '2027-03-01',
      })?.stale,
    ).toBe(true);
  });

  it('a registration is past target after an hour while its window is open, and not otherwise', () => {
    const now = hoursAfter(ROW.checked_at, 2 + STORED_CHECK_LAG_HOURS);
    expect(toFieldMeta(ROW, { family: 'registrations', now, windowOpen: true })?.stale).toBe(true);
    expect(toFieldMeta(ROW, { family: 'registrations', now, windowOpen: false })?.stale).toBe(
      false,
    );
    expect(toFieldMeta(ROW, { family: 'registrations', now })?.stale).toBe(false);
  });

  it('second_source_url and conflict map to camelCase, without the conflict quote', () => {
    const meta = toFieldMeta(
      {
        ...ROW,
        confidence: 'medium',
        second_source_url: 'https://example.test/fixture-second',
        conflict: [
          {
            value: '2029-01-01',
            source_url: 'https://example.test/fixture-other',
            quote: 'Fixture other quote.',
            checked_at: '2027-03-04T09:00:00.000Z',
          },
          {
            value: '2029-01-02',
            source_url: null,
            quote: null,
            checked_at: '2027-03-03T09:00:00.000Z',
          },
        ],
      },
      PAGES,
    );
    expect(meta).toEqual({
      ...META,
      confidence: 'medium',
      secondSourceUrl: 'https://example.test/fixture-second',
      conflict: [
        {
          value: '2029-01-01',
          sourceUrl: 'https://example.test/fixture-other',
          checkedAt: '2027-03-04T09:00:00.000Z',
        },
        { value: '2029-01-02', sourceUrl: null, checkedAt: '2027-03-03T09:00:00.000Z' },
      ],
    });
    expect(FieldMetaSchema.safeParse(meta).success).toBe(true);
  });

  it('derived maps to rule and inputCount', () => {
    const derived = {
      ...ROW,
      quote: null,
      confidence: 'low',
      derived: { rule: 'result_winner', inputs: ['fixture-result-a', 'fixture-result-b'] },
    };
    const meta = toFieldMeta(derived, PAGES);
    expect(meta).toEqual({
      ...META,
      quote: null,
      confidence: 'low',
      derived: { rule: 'result_winner', inputCount: 2 },
    });
    expect(FieldMetaSchema.parse(meta)).toEqual(meta);
    // A stored mark the row schema refuses gives no entry at all.
    expect(
      toFieldMeta({ ...derived, confidence: 'high', quote: 'Fixture quote.' }, PAGES),
    ).toBeNull();
    // The wire mark holds one to ten inputs and a known rule.
    expect(
      FieldMetaSchema.safeParse({ ...meta, derived: { rule: 'result_winner', inputCount: 0 } })
        .success,
    ).toBe(false);
    expect(
      FieldMetaSchema.safeParse({ ...meta, derived: { rule: 'guess', inputCount: 1 } }).success,
    ).toBe(false);
  });

  it('no derived, no key', () => {
    const meta = toFieldMeta(ROW, PAGES);
    expect(meta).not.toBeNull();
    expect(Object.hasOwn(meta ?? {}, 'derived')).toBe(false);
    // An entry without the key is still a valid wire FieldMeta.
    expect(FieldMetaSchema.parse(META)).toEqual(META);
  });

  it('an empty conflict list is no conflict', () => {
    expect(toFieldMeta({ ...ROW, conflict: [] }, PAGES)?.conflict).toBeNull();
  });
});

describe('freshnessOf', () => {
  it('gives the UTC date of the instant', () => {
    expect(freshnessOf('2027-03-05T23:59:59.999Z', PAGES)).toEqual({
      asOf: '2027-03-05',
      stale: false,
    });
  });
});

describe('fieldMetaEntries', () => {
  it('gives one entry per sourced non-null value, under its wire key', () => {
    expect(
      fieldMetaEntries(
        { pay_annual_cents: ROW, filing_fee_cents: { ...ROW, confidence: 'low' } },
        [
          ['payAnnualCents', 'pay_annual_cents', 1_200_000],
          ['filingFeeCents', 'filing_fee_cents', 0],
        ],
        TABLE,
      ),
    ).toEqual({
      entries: { payAnnualCents: META, filingFeeCents: { ...META, confidence: 'low' } },
      invalid: [],
    });
  });

  it("each entry takes its column's family from the table", () => {
    // Past the 24 hours of holders and official pages, inside the 400 days of reference.
    const now = hoursAfter(ROW.checked_at, 25 + STORED_CHECK_LAG_HOURS);
    expect(
      fieldMetaEntries(
        { since: ROW, term_end: ROW },
        [
          ['since', 'since', '2023-01-02'],
          ['termEnd', 'term_end', '2027-01-04'],
        ],
        { table: 'officeholders', now },
      ).entries,
    ).toEqual({ since: { ...META, stale: true }, termEnd: { ...META, stale: true } });
    expect(
      fieldMetaEntries({ budget_cents: ROW }, [['budget', 'budget_cents', 100]], {
        table: 'jurisdictions',
        now,
      }).entries,
    ).toEqual({ budget: META });
  });

  it('a null value never gets an entry', () => {
    expect(
      fieldMetaEntries(
        { pay_annual_cents: ROW },
        [['payAnnualCents', 'pay_annual_cents', null]],
        TABLE,
      ),
    ).toEqual({ entries: {}, invalid: [] });
  });

  it('a missing stored entry gives no entry', () => {
    expect(
      fieldMetaEntries({ pay_annual_cents: ROW }, [['hoursPerWeek', 'hours_per_week', 10]], TABLE),
    ).toEqual({ entries: {}, invalid: [] });
  });

  it('an invalid stored entry is named', () => {
    expect(
      fieldMetaEntries(
        { pay_annual_cents: ROW, hours_per_week: { confidence: 'high' } },
        [
          ['payAnnualCents', 'pay_annual_cents', 1_200_000],
          ['hoursPerWeek', 'hours_per_week', 10],
        ],
        TABLE,
      ),
    ).toEqual({ entries: { payAnnualCents: META }, invalid: ['hours_per_week'] });
  });

  it('a stored value that is not an object gives nothing', () => {
    for (const stored of [null, undefined, 'x', 3, [ROW]]) {
      expect(fieldMetaEntries(stored, [['payAnnualCents', 'pay_annual_cents', 1]], TABLE)).toEqual({
        entries: {},
        invalid: [],
      });
    }
  });

  it('a stored key inherited from the prototype is not read', () => {
    expect(fieldMetaEntries({}, [['payAnnualCents', 'toString', 1]], TABLE)).toEqual({
      entries: {},
      invalid: [],
    });
  });
});
