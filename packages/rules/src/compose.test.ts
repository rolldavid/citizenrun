import { describe, expect, it } from 'vitest';
import { WA_FIXTURES } from './__fixtures__/wa/index.ts';
import { RulesCompositionError, composeStateRules } from './compose.ts';
import type { StateHolidays, StateRulesPart } from './compose.ts';
import { federalHolidays, roll } from './dates.ts';
import type { Holiday } from './dates.ts';
import { ncRules } from './states/nc.ts';
import { waRules } from './states/wa.ts';
import { fixtureOffice } from './testing/check-fixtures.ts';
import type { Citation, ContestRef, OfficeRef, TrackOut } from './types.ts';

function cite(n: number): Citation {
  return {
    citation: `ZZ Fixture Code ${String(n)}`,
    sourceUrl: 'https://example.test/zz/code',
    quote: `Fixture text ${String(n)}.`,
    validFrom: '2000-01-01',
    validTo: null,
  };
}

const WA_PLAN = waRules.runPlan('county-commission', null, '2026-06-01');
const NC_PLAN = ncRules.runPlan('county-commission', null, '2026-06-01');

function track(closesOn: string, n: number): TrackOut {
  return {
    track: 'nonpartisan',
    opensOn: null,
    closesOn: { value: closesOn, citation: cite(n) },
    closesTime: null,
    petitionOpens: null,
    petitionDue: null,
    fee: null,
    signatures: null,
    alternatives: [],
    whereToFile: null,
    withdrawalDeadline: null,
  };
}

/** A part whose every answer carries its own fixed date, so the answering part is visible. */
function part(
  family: string,
  ids: { schedule: string; trackSet: string; officeType: string },
  date: string,
  extra: Partial<StateRulesPart> = {},
): StateRulesPart {
  return {
    family,
    schedules: [ids.schedule],
    trackSets: [ids.trackSet],
    runPlanOfficeTypes: [ids.officeType],
    contests: () => [
      { date, kind: 'general', party: null, dateCitation: cite(1), electsOutright: false },
    ],
    filingTracks: () => [track(date, 2)],
    certificationDate: () => ({ value: date, citation: cite(3) }),
    runPlan: () => (family === 'statewide' ? WA_PLAN : NC_PLAN),
    ...extra,
  };
}

const STATEWIDE = part(
  'statewide',
  { schedule: 'zz_general', trackSet: 'zz_filing', officeType: 'governor' },
  '2026-11-03',
);
const COUNTIES = part(
  'counties',
  { schedule: 'zz_county_general', trackSet: 'zz_county_filing', officeType: 'sheriff' },
  '2027-11-02',
);

function federal(state: string): StateHolidays {
  return (year) => ({ state, year, holidays: federalHolidays(year) });
}

function office(schedule: string, trackSet: string): OfficeRef {
  return {
    state: 'ZZ',
    templateKey: 'office',
    officeTypeId: 'sheriff',
    jurisdictionKind: 'county',
    countyGeoid: null,
    partisan: false,
    schedule,
    trackSet,
    staggerGroup: null,
    termYears: 4,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
  };
}

const CONTEST: ContestRef = { date: '2026-11-03', kind: 'general', party: null };

describe('composeStateRules', () => {
  it('parts dispatch by schedule, track set and office type', () => {
    const rules = composeStateRules({
      state: 'ZZ',
      holidays: federal('ZZ'),
      parts: [STATEWIDE, COUNTIES],
    });
    expect(rules.schedules).toEqual(['zz_general', 'zz_county_general']);
    expect(rules.trackSets).toEqual(['zz_filing', 'zz_county_filing']);

    // The schedule picks the part for contests and certification, the track set for tracks.
    const mixed = office('zz_county_general', 'zz_filing');
    expect(rules.contests({ office: mixed, year: 2027 }).map((c) => c.date)).toEqual([
      '2027-11-02',
    ]);
    expect(rules.certificationDate({ office: mixed, contest: CONTEST })?.value).toBe('2027-11-02');
    expect(
      rules.filingTracks({ office: mixed, contest: CONTEST }).map((t) => t.closesOn.value),
    ).toEqual(['2026-11-03']);
    const statewide = office('zz_general', 'zz_county_filing');
    expect(rules.contests({ office: statewide, year: 2026 }).map((c) => c.date)).toEqual([
      '2026-11-03',
    ]);
    expect(
      rules.filingTracks({ office: statewide, contest: CONTEST }).map((t) => t.closesOn.value),
    ).toEqual(['2027-11-02']);

    expect(rules.runPlan('governor', null, '2026-06-01')).toBe(WA_PLAN);
    expect(rules.runPlan('sheriff', 'nonpartisan', '2026-06-01')).toBe(NC_PLAN);
    expect(WA_PLAN).not.toBeNull();
    expect(NC_PLAN).not.toBeNull();
    expect(WA_PLAN).not.toEqual(NC_PLAN);

    // An id no part exports answers as a module does for an id it does not export.
    const unknown = office('zz_other', 'zz_other');
    expect(rules.contests({ office: unknown, year: 2026 })).toEqual([]);
    expect(rules.filingTracks({ office: unknown, contest: CONTEST })).toEqual([]);
    expect(rules.certificationDate({ office: unknown, contest: CONTEST })).toBeNull();
    expect(rules.runPlan('mayor', null, '2026-06-01')).toBeNull();
    expect(rules.countyPay({ office: unknown, year: 2026 })).toBeNull();
  });

  it('countyPay comes from the one part that gives it', () => {
    const pay = { value: { amountCents: 4_500_000, period: 'year' as const }, citation: cite(9) };
    const rules = composeStateRules({
      state: 'ZZ',
      holidays: federal('ZZ'),
      parts: [STATEWIDE, { ...COUNTIES, countyPay: () => pay }],
    });
    expect(
      rules.countyPay({ office: office('zz_county_general', 'zz_county_filing'), year: 2026 }),
    ).toBe(pay);
  });

  it.each([
    [
      'schedule',
      part(
        'courts',
        { schedule: 'zz_general', trackSet: 'zz_court_filing', officeType: 'trial-judge' },
        '2026-11-03',
      ),
      'zz_general',
    ],
    [
      'track set',
      part(
        'courts',
        { schedule: 'zz_court_general', trackSet: 'zz_county_filing', officeType: 'trial-judge' },
        '2026-11-03',
      ),
      'zz_county_filing',
    ],
    [
      'run-plan office type',
      part(
        'courts',
        { schedule: 'zz_court_general', trackSet: 'zz_court_filing', officeType: 'sheriff' },
        '2026-11-03',
      ),
      'sheriff',
    ],
  ])('a duplicate %s throws', (what, courts, id) => {
    const compose = () =>
      composeStateRules({
        state: 'ZZ',
        holidays: federal('ZZ'),
        parts: [STATEWIDE, COUNTIES, courts],
      });
    expect(compose).toThrow(RulesCompositionError);
    try {
      compose();
    } catch (error) {
      expect(error).toBeInstanceOf(RulesCompositionError);
      if (error instanceof RulesCompositionError) {
        expect(error.id).toBe(id);
        expect(error.owners[1]).toBe('courts');
        expect([STATEWIDE.family, COUNTIES.family]).toContain(error.owners[0]);
        expect(error.message).toBe(
          `${what} ${id} is declared by both ${error.owners[0]} and courts`,
        );
      }
    }
  });

  it('two countyPays throw, a base counting as one', () => {
    const pay = () => null;
    expect(() =>
      composeStateRules({
        state: 'ZZ',
        holidays: federal('ZZ'),
        parts: [
          { ...STATEWIDE, countyPay: pay },
          { ...COUNTIES, countyPay: pay },
        ],
      }),
    ).toThrow('countyPay is declared by both statewide and counties');
    expect(() =>
      composeStateRules({
        state: 'WA',
        holidays: (year) => waRules.holidays(year),
        base: waRules,
        parts: [{ ...COUNTIES, countyPay: pay }],
      }),
    ).toThrow('countyPay is declared by both base and counties');
  });

  it('a part may not reuse a base id', () => {
    expect(() =>
      composeStateRules({
        state: 'WA',
        holidays: (year) => waRules.holidays(year),
        base: waRules,
        parts: [
          part(
            'counties',
            { schedule: 'wa_county_general', trackSet: 'wa_x', officeType: 'sheriff' },
            '2026-11-03',
          ),
        ],
      }),
    ).toThrow('schedule wa_county_general is declared by both base and counties');
  });

  it("holidays are the input's", () => {
    // 2026-03-02 is a Monday that no federal holiday falls on; the input's calendar lists it.
    const holiday: Holiday = { date: '2026-03-02', name: 'Fixture Day', citation: cite(7) };
    const holidays: StateHolidays = (year) => ({
      state: 'ZZ',
      year,
      holidays: year === 2026 ? [...federalHolidays(year), holiday] : federalHolidays(year),
    });
    const rolling: StateRulesPart = {
      ...STATEWIDE,
      filingTracks: (_input, cal) => [track(roll('2026-03-02', 'next_business_day', cal(2026)), 2)],
      certificationDate: (_input, cal) => ({
        value: roll('2026-03-02', 'next_business_day', cal(2026)),
        citation: cite(3),
      }),
    };
    const rules = composeStateRules({ state: 'ZZ', holidays, parts: [rolling] });
    const at = office('zz_general', 'zz_filing');
    expect(rules.filingTracks({ office: at, contest: CONTEST })[0]?.closesOn.value).toBe(
      '2026-03-03',
    );
    expect(rules.certificationDate({ office: at, contest: CONTEST })?.value).toBe('2026-03-03');
    expect(rules.holidays(2026)).toEqual(holidays(2026));
    const federalOnly = composeStateRules({
      state: 'ZZ',
      holidays: federal('ZZ'),
      parts: [rolling],
    });
    expect(federalOnly.filingTracks({ office: at, contest: CONTEST })[0]?.closesOn.value).toBe(
      '2026-03-02',
    );
  });

  it('a base keeps its answers', () => {
    const rules = composeStateRules({
      state: 'WA',
      holidays: (year) => waRules.holidays(year),
      base: waRules,
      parts: [],
    });
    expect(rules.state).toBe('WA');
    expect(rules.schedules).toEqual(waRules.schedules);
    expect(rules.trackSets).toEqual(waRules.trackSets);
    expect(rules.holidays(2027)).toEqual(waRules.holidays(2027));
    let contests = 0;
    let cases = 0;
    for (const fixture of WA_FIXTURES) {
      for (const contest of fixture.contests) {
        const at = fixtureOffice('WA', contest.office, contest.id);
        const input = { office: at, year: contest.year };
        expect(rules.contests(input), contest.id).toEqual(waRules.contests(input));
        contests += 1;
      }
      for (const fixtureCase of fixture.cases) {
        const at = fixtureOffice('WA', fixtureCase.office, fixtureCase.id);
        const input = { office: at, contest: fixtureCase.contest };
        expect(rules.filingTracks(input), fixtureCase.id).toEqual(waRules.filingTracks(input));
        expect(rules.certificationDate(input), fixtureCase.id).toEqual(
          waRules.certificationDate(input),
        );
        expect(
          rules.runPlan(fixtureCase.office.officeTypeId, null, fixtureCase.contest.date),
        ).toEqual(waRules.runPlan(fixtureCase.office.officeTypeId, null, fixtureCase.contest.date));
        cases += 1;
      }
    }
    expect(contests).toBeGreaterThan(0);
    expect(cases).toBeGreaterThan(0);
  });

  it('a base of another state is refused', () => {
    expect(() =>
      composeStateRules({ state: 'ZZ', holidays: federal('ZZ'), base: waRules, parts: [] }),
    ).toThrow("the base rules are WA's, not ZZ's");
  });
});
