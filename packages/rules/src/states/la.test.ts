import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { LA_FIXTURES } from '../__fixtures__/la/index.ts';
import { addDays, isBusinessDay, roll, weekdayOf, SATURDAY, SUNDAY, TUESDAY } from '../dates.ts';
import {
  checkPartyAndIndependent,
  checkThreeYearsAndRoll,
  runStateRulesSuite,
} from '../testing/check-fixtures.ts';
import type { FilerDeclaration, NewRegime, RuleDeclaration } from '../testing/check-fixtures.ts';
import { classifyTurnout } from '../turnout.ts';
import type { IsoDate, OfficeRef } from '../types.ts';
import { deriveLaElectionFromTermEnd, laRules } from './la.ts';
import { LA_MUNICIPAL_REGISTER_CYCLES } from './la.municipal-cycles.ts';
import {
  PROBE_CYCLES,
  contestsByYear,
  fixtureDerivedCycle,
  fixtureRef,
  generalYears,
  withDerivedCycle,
} from '../testing/derived-cycle.ts';

const NEVER_REASON =
  'R.S. 18:468 closes qualifying at 4:30 p.m. on the Thursday or Friday after the opening day R.S. 18:467 fixes; no Louisiana legal holiday falls on those days';

/** Acts 2024, 1st Ex. Sess., No. 1 enacted the closed party primaries (R.S. 18:410.1 to 410.10). */
const CLOSED_PRIMARIES: NewRegime = {
  newRegime: true,
  since: '2026-01-01',
  statute: {
    citation: 'Acts 2024, 1st Ex. Sess., No. 1, Section 2 (R.S. 18:410.1 to 410.10)',
    sourceUrl: 'https://legis.la.gov/legis/ViewDocument.aspx?d=1341043',
    quote: 'Section 2. This Act shall become effective on January 1, 2026.',
    validFrom: '2026-01-01',
    validTo: null,
  },
  fields: ['closesOn'],
  reason:
    'The closed party primaries of R.S. 18:410.1 to 410.10 first apply to the elections of 2026, so no earlier year publishes their qualifying',
};

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'la.la_qualifying.nonpartisan',
    trackSet: 'la_qualifying',
    track: 'nonpartisan',
    rolled: { never: true, fields: ['closesOn'], reason: NEVER_REASON },
  },
  {
    id: 'la.la_party_primary.nonpartisan',
    trackSet: 'la_party_primary',
    track: 'nonpartisan',
    rolled: { never: true, fields: ['closesOn'], reason: NEVER_REASON },
  },
  {
    id: 'la.la_party_primary.party_primary',
    trackSet: 'la_party_primary',
    track: 'party_primary',
    rolled: { never: true, fields: ['closesOn'], reason: NEVER_REASON },
    years: CLOSED_PRIMARIES,
  },
  {
    id: 'la.la_party_primary.independent',
    trackSet: 'la_party_primary',
    track: 'independent',
    rolled: { never: true, fields: ['closesOn'], reason: NEVER_REASON },
    years: CLOSED_PRIMARIES,
  },
];

/** The closed party primary offices (R.S. 18:2(9)); the open-primary office types are left out (D-329). */
const PARTISAN_OFFICE_TYPES = [
  'us-senate',
  'us-house',
  'state-appellate-judge',
  'state-education-board',
  'utility-commission',
] as const;

/**
 * The filer cases the closed primaries cannot have yet: Acts 2026, No. 7 held the 2026 U.S. House
 * contests as an open primary, and the first party primary for the Board of Elementary and
 * Secondary Education is in 2027 (D-888).
 */
const newRegimeFilers: readonly FilerDeclaration[] = (
  ['us-house', 'state-education-board'] as const
).flatMap((officeTypeId) =>
  (['party_primary', 'independent'] as const).map((track): FilerDeclaration => ({
    officeTypeId,
    track,
    years: CLOSED_PRIMARIES,
  })),
);

runStateRulesSuite({
  state: 'LA',
  rules: laRules,
  fixtures: LA_FIXTURES,
  declaredRules,
  officialHosts: ['sos.la.gov', 'legis.la.gov', 'ethics.la.gov', 'calcasieuclerk.gov'],
  partisanOfficeTypes: PARTISAN_OFFICE_TYPES,
  partyPrimaryExempt: false,
  newRegimeFilers,
});

function office(
  officeTypeId: string,
  schedule: string,
  trackSet: string,
  extra: Partial<OfficeRef> = {},
): OfficeRef {
  return {
    state: 'LA',
    templateKey: `fixture-${officeTypeId}`,
    officeTypeId,
    jurisdictionKind: 'state',
    countyGeoid: null,
    partisan: null,
    schedule,
    trackSet,
    staggerGroup: null,
    termYears: null,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
    ...extra,
  };
}

const GOVERNOR = office('governor', 'la_gubernatorial', 'la_qualifying');
const US_SENATE = office('us-senate', 'la_party_primary_congressional', 'la_party_primary');
const BESE = office('state-education-board', 'la_party_primary_gubernatorial', 'la_party_primary');

/** One office of each schedule, with the track set the rules interface pairs with it. */
const OFFICES_BY_SCHEDULE: Readonly<Record<string, OfficeRef>> = {
  la_gubernatorial: GOVERNOR,
  la_congressional: office('trial-judge', 'la_congressional', 'la_qualifying', {
    jurisdictionKind: 'county',
  }),
  la_six_year_congressional: office(
    'justice-of-the-peace',
    'la_six_year_congressional',
    'la_qualifying',
    {
      jurisdictionKind: 'county',
    },
  ),
  la_school_board_congressional: office(
    'school-board',
    'la_school_board_congressional',
    'la_qualifying',
    {
      jurisdictionKind: 'school_district',
    },
  ),
  la_municipal_spring: office('city-council', 'la_municipal_spring', 'la_qualifying', {
    jurisdictionKind: 'city',
    population: 12_000,
  }),
  la_municipal_register: office('mayor', 'la_municipal_register', 'la_qualifying', {
    jurisdictionKind: 'city',
    jurisdictionKey: 'tiger:place:2218125',
    population: 11_564,
  }),
  la_orleans_odd_year: office('city-council', 'la_orleans_odd_year', 'la_qualifying', {
    jurisdictionKind: 'city',
    population: 380_000,
  }),
  la_party_primary_congressional: US_SENATE,
  la_party_primary_gubernatorial: BESE,
  la_party_committee: office('party-committee', 'la_party_committee', 'la_party_committee', {
    jurisdictionKind: 'party',
  }),
  la_trial_court: office('trial-judge', 'la_trial_court', 'la_qualifying', {
    templateKey: 'district-court-21',
  }),
  la_greater_lafourche_port: office(
    'special-district-other',
    'la_greater_lafourche_port',
    'la_qualifying',
    {
      templateKey: 'greater-lafourche-port-commission-member',
      jurisdictionKind: 'special_district',
    },
  ),
  la_no_public_election: office('pension-board', 'la_no_public_election', 'la_qualifying'),
};

function nextBusinessDay(d: IsoDate, year: number): IsoDate {
  const calendar = laRules.holidays(year);
  let date = addDays(d, 1);
  while (!isBusinessDay(date, calendar)) {
    date = addDays(date, 1);
  }
  return date;
}

describe('LA rules cases', () => {
  it('holidays are cited', async () => {
    await eachZone(() => {
      for (let year = 2024; year <= 2028; year += 1) {
        const calendar = laRules.holidays(year);
        expect(calendar.holidays.length).toBeGreaterThan(0);
        for (const holiday of calendar.holidays) {
          expect(new URL(holiday.citation.sourceUrl).protocol).toBe('https:');
          expect(holiday.citation.quote.trim()).not.toBe('');
          expect(holiday.date.startsWith(String(year))).toBe(true);
        }
      }
    });
  });

  it('the holidays struck in 2022 are holidays until July 31, 2022 only', async () => {
    await eachZone(() => {
      const struck = (year: number): string[] =>
        laRules
          .holidays(year)
          .holidays.filter(
            (holiday) =>
              holiday.name === 'Robert E. Lee Day' || holiday.name === 'Confederate Memorial Day',
          )
          .map((holiday) => holiday.date);
      expect(struck(2021)).toEqual(['2021-01-19', '2021-06-03']);
      expect(struck(2022)).toEqual(['2022-01-19', '2022-06-03']);
      for (const year of [2023, 2024, 2025, 2026]) {
        expect(struck(year)).toEqual([]);
      }
      const lee = laRules.holidays(2022).holidays.find((holiday) => holiday.date === '2022-01-19');
      expect(lee?.citation.validTo).toBe('2022-07-31');
    });
  });

  it('each holiday the rules can meet rolls', async () => {
    await eachZone(() => {
      for (let year = 2026; year <= 2028; year += 1) {
        const calendar = laRules.holidays(year);
        const names = calendar.holidays.map((holiday) => holiday.name);
        expect(names).toEqual(
          expect.arrayContaining([
            'Mardi Gras',
            'Good Friday',
            'Huey P. Long Day',
            'Juneteenth Day',
          ]),
        );
        for (const holiday of calendar.holidays) {
          const weekday = weekdayOf(holiday.date);
          if (weekday === SATURDAY || weekday === SUNDAY) {
            continue;
          }
          expect(roll(holiday.date, 'next_business_day', calendar)).toBe(
            nextBusinessDay(holiday.date, year),
          );
          const saturdayBefore = addDays(holiday.date, -((weekday - SATURDAY + 7) % 7 || 7));
          const rolledBack = roll(saturdayBefore, 'previous_business_day', calendar);
          expect(isBusinessDay(rolledBack, calendar)).toBe(true);
          expect(rolledBack < saturdayBefore).toBe(true);
        }
      }
      // Mardi Gras 2027 (9 February) and Good Friday 2027 (26 March) move a deadline to the next business day.
      const cal2027 = laRules.holidays(2027);
      expect(roll('2027-02-09', 'next_business_day', cal2027)).toBe('2027-02-10');
      expect(roll('2027-03-26', 'next_business_day', cal2027)).toBe('2027-03-29');
    });
  });

  it('every schedule and track set answers', async () => {
    await eachZone(() => {
      expect([...laRules.schedules].sort()).toEqual(Object.keys(OFFICES_BY_SCHEDULE).sort());
      const trackSetsUsed = new Set<string>();
      for (const year of [2026, 2027]) {
        for (const schedule of laRules.schedules) {
          const fixtureOffice = OFFICES_BY_SCHEDULE[schedule];
          expect(fixtureOffice).toBeDefined();
          if (fixtureOffice === undefined) {
            continue;
          }
          trackSetsUsed.add(fixtureOffice.trackSet);
          for (const contest of laRules.contests({ office: fixtureOffice, year })) {
            expect(() => laRules.filingTracks({ office: fixtureOffice, contest })).not.toThrow();
            expect(laRules.certificationDate({ office: fixtureOffice, contest })).not.toBeNull();
          }
        }
      }
      expect([...trackSetsUsed].sort()).toEqual([...laRules.trackSets].sort());
    });
  });

  it('an unknown schedule throws', async () => {
    await eachZone(() => {
      expect(() =>
        laRules.contests({ office: office('governor', 'la_nope', 'la_qualifying'), year: 2027 }),
      ).toThrow(new RangeError('la: unknown schedule la_nope'));
    });
  });

  it('offices with no public election have no contests', async () => {
    await eachZone(() => {
      const noElection = OFFICES_BY_SCHEDULE.la_no_public_election;
      expect(noElection).toBeDefined();
      if (noElection === undefined) {
        return;
      }
      for (let year = 2024; year <= 2030; year += 1) {
        expect(laRules.contests({ office: noElection, year })).toEqual([]);
      }
    });
  });

  it('Greater Lafourche Port Commission elects every six years on the congressional fall schedule (R.S. 34:1651)', async () => {
    await eachZone(() => {
      const port = OFFICES_BY_SCHEDULE.la_greater_lafourche_port;
      expect(port).toBeDefined();
      if (port === undefined) return;
      expect(laRules.contests({ office: port, year: 2024 }).map((c) => c.date)).toEqual([
        '2024-11-05',
        '2024-12-07',
      ]);
      for (const offYear of [2025, 2026, 2027, 2028, 2029]) {
        expect(laRules.contests({ office: port, year: offYear })).toEqual([]);
      }
      const in2030 = laRules.contests({ office: port, year: 2030 });
      expect(in2030.map((c) => c.kind)).toEqual(['primary', 'general']);
      expect(in2030[0]?.date).toBe('2030-11-05');
    });
  });

  it('the 2027 primary elects outright', async () => {
    await eachZone(() => {
      const contests = laRules.contests({ office: GOVERNOR, year: 2027 });
      expect(
        contests.map(({ date, kind, party, electsOutright }) => ({
          date,
          kind,
          party,
          electsOutright,
        })),
      ).toEqual([
        { date: '2027-10-09', kind: 'primary', party: null, electsOutright: true },
        { date: '2027-11-20', kind: 'general', party: null, electsOutright: false },
      ]);
    });
  });

  it('Louisiana primaries classify as the general of their year', async () => {
    await eachZone(() => {
      expect(
        classifyTurnout({
          date: '2027-10-09',
          state: 'LA',
          kind: 'primary',
          party: null,
          concurrentTopOffice: 'governor',
        }),
      ).toBe('odd_year_statewide');
    });
  });

  it('elections fall on Saturdays', async () => {
    await eachZone(() => {
      // R.S. 18:402(C)(2)(a) holds the congressional fall primary, which is also the general of a
      // congressional-year party primary office, on the first Tuesday after the first Monday in November.
      const tuesdayCitations = new Set(['R.S. 18:402(C)(2)(a)', 'Acts 2026, No. 7, Section 7(B)']);
      for (let year = 2026; year <= 2028; year += 1) {
        for (const fixtureOffice of Object.values(OFFICES_BY_SCHEDULE)) {
          for (const contest of laRules.contests({ office: fixtureOffice, year })) {
            if (tuesdayCitations.has(contest.dateCitation.citation)) {
              expect(weekdayOf(contest.date)).toBe(TUESDAY);
            } else {
              expect(weekdayOf(contest.date)).toBe(SATURDAY);
            }
          }
        }
      }
    });
  });

  it('the 2027 elections calendar fixture covers BESE qualifying and non-party petition dates', async () => {
    await eachZone(() => {
      const cases = LA_FIXTURES.flatMap((fixture) => fixture.cases);
      const bese2027 = cases.filter(
        (fixtureCase) =>
          fixtureCase.office.officeTypeId === 'state-education-board' &&
          fixtureCase.contest.date.startsWith('2027'),
      );
      expect(bese2027.map((c) => c.id)).toEqual([
        'la-2027-bese-democratic-qualifying',
        'la-2027-bese-republican-qualifying',
        'la-2027-bese-independent-qualifying',
      ]);
      const independent = bese2027.find((c) => c.id === 'la-2027-bese-independent-qualifying');
      expect(independent?.expect[0]).toMatchObject({
        track: 'independent',
        opensOn: '2027-01-13',
        closesOn: '2027-01-15',
        petitionOpens: '2026-09-15',
        petitionDue: '2026-12-16',
      });
    });
  });

  it('the open primary has no runoff', async () => {
    await eachZone(() => {
      const kinds = laRules.contests({ office: GOVERNOR, year: 2027 }).map((c) => c.kind);
      expect(kinds).not.toContain('primary_runoff');
      expect(kinds).not.toContain('general_runoff');
      expect(kinds).toEqual(['primary', 'general']);
    });
  });

  it('open-primary offices qualify on one nonpartisan track', async () => {
    await eachZone(() => {
      expect(PARTISAN_OFFICE_TYPES).not.toContain('governor');
      const [primary] = laRules.contests({ office: GOVERNOR, year: 2027 });
      expect(primary).toBeDefined();
      if (primary === undefined) {
        return;
      }
      const tracks = laRules.filingTracks({ office: GOVERNOR, contest: primary });
      expect(tracks.map((t) => t.track)).toEqual(['nonpartisan']);
    });
  });

  it('a runoff follows the primary', async () => {
    await eachZone(() => {
      const sections: Readonly<Record<number, string>> = {
        2026: 'R.S. 18:419.2(A)(2)',
        2028: 'R.S. 18:402(C)(1)(d)',
      };
      for (const year of [2026, 2028]) {
        const contests = laRules.contests({ office: US_SENATE, year });
        const runoffs = contests.filter((c) => c.kind === 'primary_runoff');
        expect(runoffs.map((r) => r.party)).toEqual(['democratic', 'republican']);
        for (const runoff of runoffs) {
          const primary = contests.find((c) => c.kind === 'primary' && c.party === runoff.party);
          expect(primary).toBeDefined();
          expect(primary !== undefined && primary.date < runoff.date).toBe(true);
          expect(runoff.electsOutright).toBe(false);
          expect(runoff.dateCitation.citation).toBe(sections[year]);
        }
        expect(contests.some((c) => c.kind === 'general_runoff')).toBe(false);
      }
    });
  });

  it('runoffs have no filing tracks', async () => {
    await eachZone(() => {
      for (let year = 2024; year <= 2028; year += 1) {
        for (const fixtureOffice of [US_SENATE, BESE]) {
          for (const contest of laRules.contests({ office: fixtureOffice, year })) {
            if (contest.kind === 'primary_runoff' || contest.kind === 'general_runoff') {
              expect(laRules.filingTracks({ office: fixtureOffice, contest })).toEqual([]);
            }
          }
        }
      }
    });
  });

  it('no party primary is held before 2026', async () => {
    await eachZone(() => {
      for (const year of [2023, 2024]) {
        for (const fixtureOffice of [
          US_SENATE,
          BESE,
          office('us-house', 'la_party_primary_congressional', 'la_party_primary'),
        ]) {
          const contests = laRules.contests({ office: fixtureOffice, year });
          expect(contests.every((c) => c.party === null && c.kind !== 'primary_runoff')).toBe(true);
        }
      }
    });
  });

  it('null where no amount is stated', async () => {
    // Every county pay entry of the template: R.S. 13:5521 states no sheriff's amount, R.S.
    // 47:1907(A)(1)'s assessor schedule is a ceiling in each of its three population bands
    // ($88,290, $98,290, $108,290), and a coroner is paid fees (R.S. 13:5706).
    const entries: readonly (readonly [templateKey: string, officeTypeId: string])[] = [
      ['sheriff', 'sheriff'],
      ['assessor', 'county-assessor'],
      ['coroner', 'county-row-other'],
      ['ebr-sheriff', 'sheriff'],
      ['ebr-assessor', 'county-assessor'],
      ['ebr-coroner', 'county-row-other'],
      ['lafayette-sheriff', 'sheriff'],
      ['lafayette-assessor', 'county-assessor'],
      ['lafayette-coroner', 'county-row-other'],
    ];
    await eachZone(() => {
      for (const [templateKey, officeTypeId] of entries) {
        for (const population of [null, 30_000, 100_000, 300_000]) {
          for (const year of [2025, 2026, 2027]) {
            const parish = office(officeTypeId, 'la_gubernatorial', 'la_qualifying', {
              templateKey,
              jurisdictionKind: 'county',
              countyGeoid: '22033',
              population,
            });
            expect(laRules.countyPay({ office: parish, year })).toBeNull();
          }
        }
      }
    });
  });
});

describe('LA trial courts by template key (D-923)', () => {
  const trialCourt = (templateKey: string): OfficeRef =>
    office('trial-judge', 'la_trial_court', 'la_qualifying', { templateKey });
  const TWENTY_FIRST = trialCourt('district-court-21');
  const MAGISTRATE = trialCourt('district-court-14-magistrate');
  const contestYears = (judge: OfficeRef): number[] => {
    const years: number[] = [];
    for (let year = 2022; year <= 2040; year += 1) {
      if (laRules.contests({ office: judge, year }).length > 0) {
        years.push(year);
      }
    }
    return years;
  };

  it('the Twenty-First and the Fourteenth magistrate are elected every sixth congressional year', async () => {
    // R.S. 13:621.21(E) from 2014 and R.S. 13:589(A) from 2020; 2020 is before the cited dates.
    await eachZone(() => {
      expect(contestYears(TWENTY_FIRST)).toEqual([2026, 2032, 2038]);
      expect(contestYears(MAGISTRATE)).toEqual([2026, 2032, 2038]);
      for (const judge of [TWENTY_FIRST, MAGISTRATE]) {
        expect(
          laRules
            .contests({ office: judge, year: 2026 })
            .map((c) => [c.date, c.kind, c.party, c.electsOutright]),
          judge.templateKey,
        ).toEqual([
          ['2026-11-03', 'primary', null, true],
          ['2026-12-12', 'general', null, false],
        ]);
      }
      expect(
        laRules.contests({ office: TWENTY_FIRST, year: 2032 }).map((c) => [c.date, c.kind]),
      ).toEqual([
        ['2032-11-02', 'primary'],
        ['2032-12-11', 'general'],
      ]);
    });
  });

  it('a trial court with no cited year has no contest', async () => {
    await eachZone(() => {
      for (const templateKey of [
        'district-court-2',
        'district-court-18',
        'district-court-22',
        'district-court-42',
        'district-court-19-division-b',
      ]) {
        expect(contestYears(trialCourt(templateKey)), templateKey).toEqual([]);
      }
    });
  });

  it('a district judge qualifies with the parish clerk in the fall week, for the district judge fee', async () => {
    await eachZone(() => {
      const primary = laRules
        .contests({ office: TWENTY_FIRST, year: 2026 })
        .find((c) => c.kind === 'primary');
      expect(primary).toBeDefined();
      if (primary === undefined) {
        return;
      }
      const tracks = laRules.filingTracks({ office: TWENTY_FIRST, contest: primary });
      expect(tracks).toHaveLength(1);
      const track = tracks[0];
      if (track === undefined) {
        return;
      }
      expect([
        track.track,
        track.opensOn?.value,
        track.closesOn.value,
        track.closesTime?.value,
      ]).toEqual(['nonpartisan', '2026-08-05', '2026-08-07', '16:30']);
      // R.S. 18:464(B)(2) and (5): three hundred dollars for district judge and twenty-five more.
      expect(track.fee?.value).toEqual({ kind: 'fixed', cents: 32_500 });
      expect(track.fee?.citation.quote).toContain(
        'three hundred dollars for state senator and district judge',
      );
      // R.S. 18:465(C)(3)(e): five hundred from within the district, in lieu of the fee.
      expect(track.alternatives).toEqual([
        {
          kind: 'petition_in_lieu_of_fee',
          signatures: expect.objectContaining({ value: { kind: 'fixed', count: 500 } }),
        },
      ]);
      expect(track.whereToFile?.value).toBe(
        'the clerk of court for the parish in which the candidate is registered to vote',
      );
      const general = laRules
        .contests({ office: TWENTY_FIRST, year: 2026 })
        .find((c) => c.kind === 'general');
      expect(general).toBeDefined();
      if (general === undefined) {
        return;
      }
      expect(laRules.filingTracks({ office: TWENTY_FIRST, contest: general })).toEqual([]);
    });
  });
});

describe('result-derived cycles (D-942)', () => {
  it('a derived cycle gives contests when no cited cycle does, and a cited cycle wins', async () => {
    await eachZone(() => {
      const uncited = fixtureRef('LA', {
        templateKey: 'fixture-district-court',
        officeTypeId: 'trial-judge',
        jurisdictionKind: 'state',
        schedule: 'la_trial_court',
        trackSet: 'la_qualifying',
        termYears: 6,
      });
      const derived = withDerivedCycle(uncited, fixtureDerivedCycle(2024, 4));
      expect(generalYears(laRules, uncited, [2026, 2028])).toEqual([]);
      expect(generalYears(laRules, derived, [2026, 2028])).toEqual([2028]);
      // The general's date cites the schedule's own day, never the result.
      for (const contest of laRules.contests({ office: derived, year: 2028 })) {
        expect(contest.dateCitation.sourceUrl).not.toBe(derived.derivedCycle?.citation.sourceUrl);
      }
      const cited = fixtureRef('LA', {
        templateKey: 'district-court-21',
        officeTypeId: 'trial-judge',
        jurisdictionKind: 'state',
        schedule: 'la_trial_court',
        trackSet: 'la_qualifying',
        termYears: 6,
      });
      const years = [2024, 2026, 2028, 2032];
      expect(generalYears(laRules, cited, years).length).toBeGreaterThan(0);
      for (const cycle of PROBE_CYCLES) {
        expect(contestsByYear(laRules, withDerivedCycle(cited, cycle), years)).toEqual(
          contestsByYear(laRules, cited, years),
        );
      }
    });
  });
});

describe('Louisiana statutory qualifying fee evidence', () => {
  it('uses the 2027 revised calendar and the fall holiday adjustment text', () => {
    const rows = laRules.contests({ office: GOVERNOR, year: 2027 });
    const primaryDay = rows.find((c) => c.kind === 'primary');
    expect(primaryDay?.date).toBe('2027-10-09');
    expect(primaryDay?.dateCitation.quote).toContain('the same day of the preceding week');
    expect(primaryDay?.dateCitation.quote).toContain('Sukkot');
    expect(primaryDay?.dateCitation.quote.length).toBeLessThanOrEqual(2000);
  });

  function primary(ref: OfficeRef, year: number) {
    const contest = laRules.contests({ office: ref, year }).find((c) => c.kind === 'primary');
    if (!contest) throw new Error('primary fixture missing');
    return laRules.filingTracks({ office: ref, contest })[0];
  }
  it.each([
    ['county', 'coroner', '22001'],
    ['city', 'ebr-coroner', '22033'],
    ['city', 'lafayette-coroner', '22055'],
  ] as const)(
    'limits the parochial rate to %s %s',
    (jurisdictionKind, templateKey, countyGeoid) => {
      const ref = office('county-row-other', 'la_gubernatorial', 'la_qualifying', {
        templateKey,
        countyGeoid,
        jurisdictionKind,
      });
      const row = primary(ref, 2027);
      expect(row?.fee?.value).toEqual({ kind: 'fixed', cents: 25000 });
      expect(row?.alternatives[0]?.signatures.value).toEqual({ kind: 'fixed', count: 400 });
      expect(row?.signatures?.value).toEqual({ kind: 'none' });
      expect(row?.opensOn?.value).toBe('2027-08-03');
      expect(row?.closesOn.value).toBe('2027-08-05');
      expect(primary({ ...ref, templateKey: 'different' }, 2027)?.fee).toBeNull();
      expect(primary({ ...ref, countyGeoid: null }, 2027)?.alternatives).toEqual([]);
      expect(primary(ref, 2023)?.fee).toBeNull();
    },
  );

  it.each([
    [office('state-house', 'la_gubernatorial', 'la_qualifying'), 2027, 25000],
    [office('state-senate', 'la_gubernatorial', 'la_qualifying'), 2027, 32500],
    [US_SENATE, 2028, 352500],
    [BESE, 2027, 62500],
  ] as const)('keeps the intervening paragraphs with the sign fee', (ref, year, cents) => {
    const fee = primary(ref, year)?.fee;
    expect(fee?.value).toEqual({ kind: 'fixed', cents });
    expect(fee?.citation.quote).toContain('(3) For municipal candidates');
    expect(fee?.citation.quote).toContain('(4) For candidates for membership');
    expect(fee?.citation.quote).toContain('(5) All candidates other than');
    expect(fee?.citation.quote.length).toBeLessThanOrEqual(2000);
    expect(fee?.citation.citation).toContain('party charges');
  });

  it('petition-only unaffiliated filers pay no fee and party committees file with the parish clerk', () => {
    const general = laRules
      .contests({ office: US_SENATE, year: 2026 })
      .find((c) => c.kind === 'general');
    expect(general).toBeDefined();
    if (general !== undefined) {
      const [ind] = laRules.filingTracks({ office: US_SENATE, contest: general });
      expect(ind?.track).toBe('independent');
      expect(ind?.fee?.value).toEqual({ kind: 'none' });
      expect(ind?.fee?.citation.citation).toBe('R.S. 18:461(A)(1)');
    }
    const committeeOffice = office('party-committee', 'la_party_committee', 'la_party_committee', {
      jurisdictionKind: 'party',
      templateKey: 'parish-executive-committee',
    });
    const committeeContest = laRules.contests({ office: committeeOffice, year: 2028 })[0];
    expect(committeeContest).toBeDefined();
    if (committeeContest !== undefined) {
      const [track] = laRules.filingTracks({ office: committeeOffice, contest: committeeContest });
      expect(track?.whereToFile?.value).toBe(
        'the clerk of court for the parish in which the candidate is registered to vote',
      );
      expect(track?.whereToFile?.citation.citation).toBe('R.S. 18:446(A)');
    }
  });
});

describe('Louisiana register-verified municipal and parish schedules', () => {
  it('derives election season and year from register term ends without assuming unverified 2030 dates', () => {
    expect(deriveLaElectionFromTermEnd('2027-06-30')).toEqual({ year: 2027, season: 'spring' });
    expect(deriveLaElectionFromTermEnd('2027-07-05')).toEqual({ year: 2027, season: 'spring' });
    expect(deriveLaElectionFromTermEnd('2028-01-09')).toEqual({ year: 2027, season: 'fall' });
    expect(deriveLaElectionFromTermEnd('2028-12-31')).toEqual({ year: 2028, season: 'fall' });
    // Expired 2026 terms (including Jan 2027 holdovers) are held instead of assuming 2030.
    expect(deriveLaElectionFromTermEnd('2026-12-31')).toBeNull();
    expect(deriveLaElectionFromTermEnd('2027-01-01')).toBeNull();
    expect(deriveLaElectionFromTermEnd('2027-01-10')).toBeNull();
  });

  it('schedules all 6 April 17, 2027 towns with January 13-15 qualifying and holds assumed 2030 towns', () => {
    expect(LA_MUNICIPAL_REGISTER_CYCLES.size).toBe(286);
    const april2027Towns = [
      'census:166125', // Covington
      'census:217916', // Creola
      'census:127833', // Jean Lafitte
      'census:105752', // Jeanerette
      'census:166069', // St. Gabriel
      'census:193428', // Sun
    ];
    for (const unitKey of april2027Towns) {
      const mayor = office('mayor', 'la_municipal_register', 'la_qualifying', {
        jurisdictionKind: 'city',
        jurisdictionKey: unitKey,
        templateKey: 'municipal-mayor',
      });
      const contests = laRules.contests({ office: mayor, year: 2027 });
      expect(
        contests.map((c) => [c.date, c.kind, c.electsOutright]),
        unitKey,
      ).toEqual([
        ['2027-04-17', 'primary', true],
        ['2027-05-29', 'general', false],
      ]);
      const primary = contests[0];
      if (!primary) throw new Error('missing primary');
      const [track] = laRules.filingTracks({ office: mayor, contest: primary });
      expect(
        [track?.opensOn?.value, track?.closesOn.value, track?.closesTime?.value],
        unitKey,
      ).toEqual(['2027-01-13', '2027-01-15', '16:30']);
      // Does not project unverified 2031 dates past the register term end.
      expect(laRules.contests({ office: mayor, year: 2031 }), unitKey).toEqual([]);
    }
    // Creola council has mixed term ends in the register and stays held.
    const creolaCouncil = office('city-council', 'la_municipal_register', 'la_qualifying', {
      jurisdictionKind: 'city',
      jurisdictionKey: 'census:217916',
      templateKey: 'municipal-governing-body',
    });
    expect(laRules.contests({ office: creolaCouncil, year: 2027 })).toEqual([]);
    // Zachary's term ended with the Nov 2026 vote and stays held (no assumed 2030).
    const zacharyMayor = office('mayor', 'la_municipal_register', 'la_qualifying', {
      jurisdictionKind: 'city',
      jurisdictionKey: 'census:166055',
      templateKey: 'municipal-mayor',
    });
    expect(laRules.contests({ office: zacharyMayor, year: 2030 })).toEqual([]);
  });

  it('dates elected Louisiana municipal police chiefs for Central, St. George, and Slidell via la_municipal_register', () => {
    const centralChief = office('city-officer', 'la_municipal_register', 'la_qualifying', {
      jurisdictionKind: 'city',
      jurisdictionKey: 'census:222209',
      templateKey: 'municipal-chief-of-police',
    });
    expect(laRules.contests({ office: centralChief, year: 2030 }).map((c) => c.date)).toEqual([
      '2030-11-05',
      '2030-12-14',
    ]);

    const stGeorgeChief = office('city-officer', 'la_municipal_register', 'la_qualifying', {
      jurisdictionKind: 'city',
      jurisdictionKey: 'census:252760',
      templateKey: 'municipal-chief-of-police',
    });
    expect(laRules.contests({ office: stGeorgeChief, year: 2029 }).map((c) => c.date)).toEqual([
      '2029-04-21',
      '2029-06-02',
    ]);

    const slidellChief = office('city-officer', 'la_municipal_register', 'la_qualifying', {
      jurisdictionKind: 'city',
      jurisdictionKey: 'census:105788',
      templateKey: 'municipal-chief-of-police',
    });
    expect(laRules.contests({ office: slidellChief, year: 2030 }).map((c) => c.date)).toEqual([
      '2030-04-13',
      '2030-06-01',
    ]);

    // Unregistered municipalities keep no scheduled police chief contests.
    const unregisteredChief = office('city-officer', 'la_municipal_register', 'la_qualifying', {
      jurisdictionKind: 'city',
      jurisdictionKey: 'census:166055',
      templateKey: 'municipal-chief-of-police',
    });
    expect(laRules.contests({ office: unregisteredChief, year: 2030 })).toEqual([]);
  });

  it('inherits mayor register cycle for elected police chiefs under R.S. 33:381(B) and excludes R.S. 33:381(C) appointive chiefs', () => {
    // Jeanerette (census:105752) votes in spring 2027 (primary April 17, general May 29).
    const jeaneretteChief = office('city-officer', 'la_municipal_register', 'la_qualifying', {
      jurisdictionKind: 'city',
      jurisdictionKey: 'census:105752',
      templateKey: 'municipal-chief-of-police',
    });
    expect(laRules.contests({ office: jeaneretteChief, year: 2027 }).map((c) => c.date)).toEqual([
      '2027-04-17',
      '2027-05-29',
    ]);

    // Jean Lafitte (census:127833) appoints its police chief under La. R.S. 33:381(C)(30) even
    // though its mayor votes in spring 2027.
    const jeanLafitteChief = office('city-officer', 'la_municipal_register', 'la_qualifying', {
      jurisdictionKind: 'city',
      jurisdictionKey: 'census:127833',
      templateKey: 'municipal-chief-of-police',
    });
    expect(laRules.contests({ office: jeanLafitteChief, year: 2027 })).toEqual([]);

    // St. Francisville (census:193431) appoints its police chief under La. R.S. 33:381(C)(7).
    const stFrancisvilleChief = office('city-officer', 'la_municipal_register', 'la_qualifying', {
      jurisdictionKind: 'city',
      jurisdictionKey: 'census:193431',
      templateKey: 'municipal-chief-of-police',
    });
    expect(laRules.contests({ office: stFrancisvilleChief, year: 2028 })).toEqual([]);
  });

  it('passes new-regime fixture coverage on and after the 2027 BESE qualifying close', () => {
    const suiteInput = {
      state: 'LA',
      rules: laRules,
      fixtures: LA_FIXTURES,
      declaredRules,
      officialHosts: ['sos.la.gov', 'legis.la.gov', 'ethics.la.gov', 'calcasieuclerk.gov'],
      partisanOfficeTypes: PARTISAN_OFFICE_TYPES,
      partyPrimaryExempt: false,
      newRegimeFilers,
    };
    expect(checkPartyAndIndependent(suiteInput, '2027-01-15')).toEqual([]);
    expect(checkThreeYearsAndRoll(suiteInput, '2027-01-15')).toEqual([]);
    expect(checkPartyAndIndependent(suiteInput, '2027-06-01')).toEqual([]);
    expect(checkThreeYearsAndRoll(suiteInput, '2027-06-01')).toEqual([]);
  });

  it('schedules six-year congressional justices/constables/marshals in 2026 and 2032 and school boards every 4 years from 1986', () => {
    const jp = office('justice-of-the-peace', 'la_six_year_congressional', 'la_qualifying', {
      jurisdictionKind: 'county',
      templateKey: 'acadia-justice-of-the-peace',
    });
    expect(
      laRules.contests({ office: jp, year: 2026 }).map((c) => [c.date, c.kind, c.electsOutright]),
    ).toEqual([
      ['2026-11-03', 'primary', true],
      ['2026-12-12', 'general', false],
    ]);
    expect(laRules.contests({ office: jp, year: 2028 })).toEqual([]);
    expect(laRules.contests({ office: jp, year: 2030 })).toEqual([]);
    expect(
      laRules.contests({ office: jp, year: 2032 }).map((c) => [c.date, c.kind, c.electsOutright]),
    ).toEqual([
      ['2032-11-02', 'primary', true],
      ['2032-12-11', 'general', false],
    ]);

    const school = office('school-board', 'la_school_board_congressional', 'la_qualifying', {
      jurisdictionKind: 'school_district',
      templateKey: 'school-board-placeholder',
    });
    expect(laRules.contests({ office: school, year: 2026 }).map((c) => [c.date, c.kind])).toEqual([
      ['2026-11-03', 'primary'],
      ['2026-12-12', 'general'],
    ]);
    expect(laRules.contests({ office: school, year: 2028 })).toEqual([]);
    expect(laRules.contests({ office: school, year: 2030 }).map((c) => [c.date, c.kind])).toEqual([
      ['2030-11-05', 'primary'],
      ['2030-12-14', 'general'],
    ]);
  });
});
