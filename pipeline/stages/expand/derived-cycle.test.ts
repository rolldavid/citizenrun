import { novemberElectionDay, rulesFor } from '@citizenrun/rules';
import type { StateRules } from '@citizenrun/rules';
import { BResultSchema } from '@citizenrun/shared';
import type { BResult } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { OfficeRefRowSchema, toRulesOfficeRef } from '../shared/office-ref.ts';
import { derivedCycles, hasMajorityWinner, ruleDateCycle } from './derived-cycle.ts';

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

/** November's election day is a rule date of every module (A2). */
function onNovember(date: string): boolean {
  return date === novemberElectionDay(Number(date.slice(0, 4)));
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
      basis: 'result',
    });
    // The row is a valid office reference cycle.
    expect(
      OfficeRefRowSchema.safeParse({ ...ref(), derived_cycle: cycles.get(SLUG) }).success,
    ).toBe(true);
    // The rules see the cycle without the row's own keys.
    expect(
      toRulesOfficeRef({ ...ref(), derived_cycle: cycles.get(SLUG) }, 'ZZ').derivedCycle,
    ).toEqual({
      first: 2024,
      every: 4,
      citation: cycles.get(SLUG)?.citation,
    });
  });

  it('an uncertified, special, partisan or unconfirmed runoff result does not', () => {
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

  it('a single-seat scheduled office with unknown term derives a 4-year cycle from two regular results 4 years apart and holds vacancy-split seats', () => {
    const mayor = ref({
      slug: 'wa-fixture-city-mayor',
      office_type_id: 'mayor',
      jurisdiction_kind: 'city',
      schedule: 'wa_local_odd_year',
      track_set: 'wa_filing_week',
      seats: 1,
      term_years: null,
    });
    const mayorResult = (date: string) =>
      result(date, {
        source_key: `wa-fixture-city-mayor|${date}|general|`,
        office_key: 'wa-fixture-city-mayor',
      });

    // Two regular November generals 4 years apart anchor the 4-year cycle.
    const derived = derivedCycles({
      refs: [mayor],
      results: [mayorResult('2019-11-05'), mayorResult('2023-11-07')],
    }).get(mayor.slug);
    expect(derived).toMatchObject({
      first: 2023,
      every: 4,
      result_key: 'wa-fixture-city-mayor|2023-11-07|general|',
      basis: 'result',
    });

    // A vacancy vote two years after a regular election produces a 2-year spacing -> held.
    expect(
      derivedCycles({
        refs: [mayor],
        results: [mayorResult('2021-11-02'), mayorResult('2023-11-07')],
      }).size,
    ).toBe(0);

    // Earlier off-rhythm regular vote mixed with a 4-year pair -> held.
    expect(
      derivedCycles({
        refs: [mayor],
        results: [mayorResult('2019-11-05'), mayorResult('2021-11-02'), mayorResult('2025-11-04')],
      }).size,
    ).toBe(0);

    // Multi-seat board with unknown term is not inferred by the single-seat rule.
    expect(
      derivedCycles({
        refs: [{ ...mayor, seats: 5 }],
        results: [mayorResult('2019-11-05'), mayorResult('2023-11-07')],
      }).size,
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
    expect(ruleDateCycle(results, onNovember)).toMatchObject({ first: 2024, every: 2 });
    expect(derivedCycles({ refs: [inventory], results }).get(SLUG)).toMatchObject({
      first: 2024,
      every: 2,
      result_key: `${SLUG}|2024-11-05|general|`,
      date_schedule: null,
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
    expect(ruleDateCycle([result('2024-11-05')], onNovember)).toBeNull();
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
      basis: 'result',
    });
    // A newer question that did not retain its judge anchors nothing, nor does what came before.
    expect(
      derivedCycles({
        refs: [judge],
        results: [question('2022-11-08', true), question('2028-11-07', false)],
      }).size,
    ).toBe(0);
    // An office with no schedule takes its cycle from any anchoring result on a rule date (A2),
    // retained questions included; a newest question that did not retain anchors nothing.
    const inventory = ref({ schedule: null, track_set: null, term_years: null });
    expect(
      derivedCycles({
        refs: [inventory],
        results: [question('2018-11-06', true), question('2024-11-05', true)],
      }).get(SLUG),
    ).toMatchObject({ first: 2024, every: 6, date_schedule: null });
    expect(
      derivedCycles({
        refs: [inventory],
        results: [question('2018-11-06', true), question('2024-11-05', false)],
      }).size,
    ).toBe(0);
  });

  it('a general on no date the rules give gives no cycle', () => {
    expect(ruleDateCycle([result('2021-04-06'), result('2025-04-01')], onNovember)).toBeNull();
    expect(ruleDateCycle([result('2021-11-02'), result('2025-11-04')], onNovember)).toMatchObject({
      first: 2025,
      every: 4,
    });
    // With no module, an inventory office's April generals give nothing.
    const inventory = ref({ schedule: null, track_set: null, term_years: null });
    expect(
      derivedCycles({
        refs: [inventory],
        results: [result('2021-04-06'), result('2025-04-01')],
      }).size,
    ).toBe(0);
  });

  it('a year with two anchoring results counts once, by its newest', () => {
    const cycle = ruleDateCycle(
      [
        result('2020-11-03'),
        result('2024-11-05'),
        result('2024-12-03', { kind: 'general_runoff' }),
      ],
      (date) => date === '2024-12-03' || onNovember(date),
    );
    expect(cycle).toMatchObject({ first: 2024, every: 4 });
    expect(cycle?.newest.election_date).toBe('2024-12-03');
  });
});

describe('derivedCycles with electing primaries and rule dates (D-1016 A2)', () => {
  const CA = rulesFor('CA');
  const TX = rulesFor('TX');
  if (CA === null || TX === null) {
    throw new Error('the California and Texas modules are registered');
  }
  const SUPERVISOR = 'zz-fixture-county-supervisor-district-3';
  const supervisor = ref({
    slug: SUPERVISOR,
    identity: 'census:990001|board-of-supervisors|parent_fallback:census:990001:district-3',
    template_key: 'board-of-supervisors',
    office_type_id: 'county-commission',
    district_key: 'parent_fallback:census:990001:district-3',
    partisan: false,
    schedule: 'ca_supervisor',
    track_set: 'ca_local_nonpartisan',
  });
  /** A certified result of the supervisor's seat; the first candidate wins. */
  const seatResult = (date: string, kind: BResult['kind'], votes: readonly number[]) =>
    result(date, {
      source_key: `${SUPERVISOR}|${date}|${kind}|`,
      office_key: SUPERVISOR,
      kind,
      total_votes: votes.reduce((sum, v) => sum + v, 0),
      winner_votes: votes[0] ?? null,
      candidates: votes.map((v, i) => ({
        name: `Fixture Candidate ${String(i + 1)}`,
        party: null,
        votes: v,
        winner: i === 0,
      })),
    });
  const run = (results: readonly BResult[], rules: StateRules | null = CA) =>
    derivedCycles({ refs: [supervisor], results, rules, state: 'CA' }).get(SUPERVISOR);

  it('a California supervisor seat with a March primary majority win gets a four-year cycle', () => {
    const primary = seatResult('2024-03-05', 'primary', [6100, 2400, 1500]);
    expect(hasMajorityWinner(primary)).toBe(true);
    expect(run([primary])).toEqual({
      first: 2024,
      every: 4,
      citation: {
        citation: 'Certified results, 2024-03-05 primary',
        sourceUrl: URL,
        quote: 'Fixture Candidate 1 6100',
        validFrom: '2024-03-05',
        validTo: null,
      },
      result_key: `${SUPERVISOR}|2024-03-05|primary|`,
      checked_at: '2026-11-01T00:00:00.000Z',
      basis: 'result',
    });
    // It is newer than a 2020 general, which no longer anchors the seat.
    expect(run([seatResult('2020-11-03', 'general', [900, 800]), primary])?.first).toBe(2024);
  });

  it('a primary without a majority, on another date, or with no module anchors nothing', () => {
    // A plurality only: the November general decides, and is the anchor when there is one.
    const plurality = seatResult('2024-03-05', 'primary', [4000, 3500, 2500]);
    expect(hasMajorityWinner(plurality)).toBe(false);
    expect(run([plurality])).toBeUndefined();
    expect(run([plurality, seatResult('2024-11-05', 'general', [5200, 4800])])?.result_key).toBe(
      `${SUPERVISOR}|2024-11-05|general|`,
    );
    // A majority on a date the module gives no primary.
    expect(run([seatResult('2024-04-09', 'primary', [6100, 2400])])).toBeUndefined();
    // No module: no primary is confirmed to elect.
    expect(run([seatResult('2024-03-05', 'primary', [6100, 2400])], null)).toBeUndefined();
    // The top-two primary of a voter-nominated office never elects.
    const topTwo = derivedCycles({
      refs: [{ ...supervisor, schedule: 'ca_statewide_primary', track_set: 'ca_voter_nominated' }],
      results: [seatResult('2024-03-05', 'primary', [6100, 2400])],
      rules: CA,
      state: 'CA',
    });
    expect(topTwo.size).toBe(0);
  });

  it('a seat with only an uncontested general does not', () => {
    // Declared elected unopposed: the row names no candidate and no vote count.
    const unopposed = result('2024-11-05', {
      source_key: `${SUPERVISOR}|2024-11-05|general|`,
      office_key: SUPERVISOR,
      total_votes: null,
      winner_votes: null,
      margin_votes: null,
      contested: false,
      candidates: null,
    });
    expect(run([unopposed])).toBeUndefined();
    // With no schedule, one result is never a cycle either.
    const inventory = { ...supervisor, schedule: null, track_set: null, term_years: null };
    expect(
      derivedCycles({
        refs: [inventory],
        results: [seatResult('2024-11-05', 'general', [5000])],
        rules: CA,
        state: 'CA',
      }).size,
    ).toBe(0);
  });

  it('a Texas May election gets a cycle from two May results', () => {
    const COUNCIL = 'zz-fixture-city-council-place-2';
    const council = ref({
      slug: COUNCIL,
      identity: 'census:990002|city-council|tiger:place:9900002',
      template_key: null,
      office_type_id: 'city-council',
      jurisdiction_key: 'census:990002',
      jurisdiction_kind: 'city',
      district_key: 'tiger:place:9900002',
      partisan: false,
      schedule: null,
      track_set: null,
      term_years: null,
    });
    const may = (date: string) =>
      result(date, { source_key: `${COUNCIL}|${date}|general|`, office_key: COUNCIL });
    const cycles = (results: readonly BResult[], term: number | null = null) =>
      derivedCycles({ refs: [{ ...council, term_years: term }], results, rules: TX, state: 'TX' });
    expect(cycles([may('2021-05-01'), may('2023-05-06')]).get(COUNCIL)).toMatchObject({
      first: 2023,
      every: 2,
      result_key: `${COUNCIL}|2023-05-06|general|`,
      basis: 'result',
      date_schedule: 'tx_uniform_may',
    });
    // A Saturday that is not the uniform date is no rule date.
    expect(cycles([may('2021-05-01'), may('2023-05-13')]).size).toBe(0);
    // A known term must equal the spacing.
    expect(cycles([may('2021-05-01'), may('2023-05-06')], 3).size).toBe(0);
  });
});
