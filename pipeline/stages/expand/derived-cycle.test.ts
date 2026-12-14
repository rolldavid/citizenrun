import { BResultSchema } from '@citizenrun/shared';
import type { BResult } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { toRulesOfficeRef } from '../shared/office-ref.ts';
import { derivedCycles, novemberCycle } from './derived-cycle.ts';

const SLUG = 'zz-fixture-county-sheriff';
const URL = 'https://example.test/zz/results/2024-general';

/** A fixture result row of the sheriff's office: certified regular general unless `extra` says. */
function result(date: string, extra: Partial<BResult> = {}): BResult {
  const kind = extra.kind ?? 'general';
  const party = extra.party ?? null;
  return BResultSchema.parse({
    source_key: `${extra.office_key ?? SLUG}|${date}|${kind}|${party ?? ''}`,
    office_key: SLUG,
    election_key: null,
    election_date: date,
    kind,
    party,
    turnout_class: 'midterm_general',
    total_votes: 3000,
    winner_votes: 1800,
    margin_votes: 600,
    contested: true,
    yes_votes: null,
    no_votes: null,
    retained: null,
    candidates: [
      { name: 'Fixture Winner', party: null, votes: 1800, winner: true },
      { name: 'Fixture Runner', party: null, votes: 1200, winner: false },
    ],
    certified: true,
    source_url: URL,
    checked_at: '2026-11-01T00:00:00.000Z',
    ...extra,
  });
}

function ref(extra: Partial<OfficeRefRow> = {}): OfficeRefRow {
  return {
    slug: SLUG,
    identity: 'census:990001|sheriff|tiger:county:99001',
    origin: 's04-expand',
    template_key: 'sheriff',
    office_type_id: 'sheriff',
    jurisdiction_key: 'census:990001',
    jurisdiction_kind: 'county',
    district_key: 'tiger:county:99001',
    county_geoid: '99001',
    party: null,
    party_selection: null,
    partisan: true,
    schedule: 'zz_county_general',
    track_set: 'zz_partisan',
    stagger: [],
    stagger_group: null,
    seats: 1,
    body_size: null,
    term_years: 4,
    pay_annual_cents: null,
    pay_range: null,
    template_seats: null,
    population: null,
    ...extra,
  };
}

describe('derivedCycles', () => {
  it('the newest certified general anchors the cycle', () => {
    const cycles = derivedCycles({
      refs: [ref()],
      results: [result('2020-11-03'), result('2024-11-05')],
    });
    expect(cycles.get(SLUG)).toEqual({
      first: 2024,
      every: 4,
      citation: {
        citation: 'Certified results, 2024-11-05 general',
        sourceUrl: URL,
        quote: 'Fixture Winner 1800',
        validFrom: '2024-11-05',
        validTo: null,
      },
      result_key: `${SLUG}|2024-11-05|general|`,
      checked_at: '2026-11-01T00:00:00.000Z',
    });
    // The rules see the cycle without the row's own keys.
    expect(
      toRulesOfficeRef({ ...ref(), derived_cycle: cycles.get(SLUG) }, 'ZZ').derivedCycle,
    ).toEqual({
      first: 2024,
      every: 4,
      citation: cycles.get(SLUG)?.citation,
    });
  });

  it('an uncertified, special or runoff result does not', () => {
    const newer = [
      result('2025-11-04', { certified: false }),
      result('2025-03-11', { kind: 'special' }),
      result('2024-12-03', { kind: 'general_runoff' }),
      result('2024-11-05', { party: 'democratic' }),
    ];
    expect(derivedCycles({ refs: [ref()], results: newer }).size).toBe(0);
    // With an older certified regular general, it alone anchors.
    const cycles = derivedCycles({ refs: [ref()], results: [...newer, result('2022-11-08')] });
    expect(cycles.get(SLUG)?.first).toBe(2022);
    expect(cycles.get(SLUG)?.result_key).toBe(`${SLUG}|2022-11-08|general|`);
  });

  it('a fractional term gives no cycle', () => {
    expect(
      derivedCycles({ refs: [ref({ term_years: 2.5 })], results: [result('2024-11-05')] }).size,
    ).toBe(0);
    expect(
      derivedCycles({ refs: [ref({ term_years: null })], results: [result('2024-11-05')] }).size,
    ).toBe(0);
  });

  it('a result with no source or no winner anchors nothing', () => {
    expect(
      derivedCycles({ refs: [ref()], results: [result('2024-11-05', { source_url: null })] }).size,
    ).toBe(0);
    expect(
      derivedCycles({ refs: [ref()], results: [result('2024-11-05', { candidates: null })] }).size,
    ).toBe(0);
  });

  it('another office’s result anchors nothing', () => {
    const other = result('2024-11-05', { office_key: 'zz-fixture-county-clerk' });
    expect(derivedCycles({ refs: [ref()], results: [other] }).size).toBe(0);
  });

  it('two November generals two years apart give a two-year cycle with no term', () => {
    const inventory = ref({
      schedule: null,
      track_set: null,
      term_years: null,
      template_key: null,
    });
    const results = [result('2022-11-08'), result('2024-11-05')];
    expect(novemberCycle(results)).toEqual({ first: 2024, every: 2 });
    expect(derivedCycles({ refs: [inventory], results }).get(SLUG)).toMatchObject({
      first: 2024,
      every: 2,
      result_key: `${SLUG}|2024-11-05|general|`,
    });
    // A known term must equal the spacing.
    expect(derivedCycles({ refs: [{ ...inventory, term_years: 4 }], results }).size).toBe(0);
    expect(derivedCycles({ refs: [{ ...inventory, term_years: 2 }], results }).size).toBe(1);
  });

  it('one result and no term give none', () => {
    const inventory = ref({
      schedule: null,
      track_set: null,
      term_years: null,
      template_key: null,
    });
    expect(novemberCycle([result('2024-11-05')])).toBeNull();
    expect(derivedCycles({ refs: [inventory], results: [result('2024-11-05')] }).size).toBe(0);
  });

  it('a certified retention question that retained its judge anchors the next one', () => {
    const judge = ref({ schedule: 'zz_retention', term_years: 6, office_type_id: 'trial-judge' });
    const question = (date: string, retained: boolean) =>
      result(date, {
        kind: 'retention',
        winner_votes: null,
        margin_votes: null,
        contested: null,
        yes_votes: retained ? 700 : 400,
        no_votes: retained ? 300 : 600,
        retained,
        candidates: null,
      });
    const cycles = derivedCycles({
      refs: [judge],
      results: [result('2016-11-08'), question('2022-11-08', true)],
    });
    expect(cycles.get(SLUG)).toEqual({
      first: 2022,
      every: 6,
      citation: {
        citation: 'Certified results, 2022-11-08 retention',
        sourceUrl: URL,
        quote: 'retained: yes 700; no 300',
        validFrom: '2022-11-08',
        validTo: null,
      },
      result_key: `${SLUG}|2022-11-08|retention|`,
      checked_at: '2026-11-01T00:00:00.000Z',
    });
    // A newer question that did not retain its judge anchors nothing, nor does what came before.
    expect(
      derivedCycles({
        refs: [judge],
        results: [question('2022-11-08', true), question('2028-11-07', false)],
      }).size,
    ).toBe(0);
    // An office with no schedule takes its November cycle from generals only.
    const inventory = ref({ schedule: null, track_set: null, term_years: null });
    expect(
      derivedCycles({
        refs: [inventory],
        results: [question('2020-11-03', true), question('2022-11-08', true)],
      }).size,
    ).toBe(0);
  });

  it('a general off its November election day gives no November cycle', () => {
    expect(novemberCycle([result('2021-04-06'), result('2025-04-01')])).toBeNull();
    expect(novemberCycle([result('2021-11-02'), result('2025-11-04')])).toEqual({
      first: 2025,
      every: 4,
    });
  });
});
