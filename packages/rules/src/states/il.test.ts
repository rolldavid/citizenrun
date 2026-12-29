import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { IL_COURTS_FIXTURES } from '../__fixtures__/il/courts/index.ts';
import {
  RETENTION_CIRCUIT_JUDGE,
  RETENTION_SUPREME_JUSTICE,
} from '../__fixtures__/il/courts/offices.ts';
import { IL_FAMILY_FIXTURES, IL_FIXTURES } from '../__fixtures__/il/index.ts';
import {
  JUDICIAL_OFFICES,
  MUNICIPAL_PARTISAN_OFFICES,
  PRECINCT_COMMITTEEPERSON,
  RETAINED_CIRCUIT_JUDGE,
} from '../__fixtures__/il/offices.ts';
import { THURSDAY, toDayNumber } from '../dates.ts';
import { fixtureOffice, runStateRulesSuite } from '../testing/check-fixtures.ts';
import type {
  FallsWhereItFalls,
  NotYetRolled,
  RuleDeclaration,
  StateSuiteInput,
} from '../testing/check-fixtures.ts';
import type { ContestRef, OfficeRef, TrackKind, TrackOut } from '../types.ts';
import { assertRunPlanTemplate } from './run-plan-table.ts';
import { ilRules } from './il.ts';
import { ilBaseRules } from './il/base.ts';
import { IL_MUNI_NONPARTISAN_PRIMARY } from './il/municipal.ts';
import { IL_SCHOOL_COLLEGE_NONPARTISAN } from './il/schools.ts';
import {
  PROBE_CYCLES,
  contestsByYear,
  fixtureDerivedCycle,
  fixtureRef,
  generalYears,
  withDerivedCycle,
} from '../testing/derived-cycle.ts';

const GENERAL_PRIMARY_NEVER_ROLLS =
  'P.A. 103-586 puts the general primary petitions 141 to 134 days before the third Tuesday in March: the Mondays 25 to 31 October and 1 to 7 November, which no State holiday of 10 ILCS 5/1-6(b) reaches (Columbus Day is 8 to 14 October, Veterans Day 11 November); the earlier 113 to 106 days gave Mondays 22 November to 5 December; the 2022 close was fixed on Monday 14 March';

/**
 * The consolidated primary write-in declaration is due 61 days before the last Tuesday in February
 * (10 ILCS 5/7-59(b)): always a Thursday, 23 to 29 December, which Christmas Day reaches when the
 * primary falls on 24 February. Worked by hand: the consolidated primaries after 2027 fall on 27
 * February 2029, 25 February 2031, 22 February 2033, 27 February 2035 and 24 February 2037, so
 * the first roll is 2037: 61 days before 24 February 2037 is Thursday 25 December 2036, and 10
 * ILCS 5/1-6(a) moves it to Friday 26 December 2036. The calendars of 2023, 2025 and 2027 show the
 * Thursday unmoved. Limited to the primary: the same track's consolidated election declaration
 * (61 days before the first Tuesday in April) falls on another day.
 */
const CONSOLIDATED_PRIMARY_WRITE_IN_NOT_YET_ROLLED: NotYetRolled = {
  published: false,
  contestKinds: ['primary'],
  fields: [{ field: 'closesOn', weekday: THURSDAY }],
  direction: 'next_business_day',
  searchedYears: [2023, 2025, 2027],
  rollCase: { year: 2037, field: 'closesOn', unrolled: '2036-12-25', expected: '2036-12-26' },
  reason:
    'The consolidated primary write-in is due on a Thursday from 23 to 29 December; Christmas Day first meets it in 2037, and the 2023, 2025 and 2027 calendars show it unmoved',
};

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'il.il_established_party.party_primary',
    trackSet: 'il_established_party',
    track: 'party_primary',
    rolled: { never: true, fields: ['closesOn'], reason: GENERAL_PRIMARY_NEVER_ROLLS },
  },
  {
    id: 'il.il_judicial.party_primary',
    trackSet: 'il_judicial',
    track: 'party_primary',
    rolled: { never: true, fields: ['closesOn'], reason: GENERAL_PRIMARY_NEVER_ROLLS },
  },
  {
    id: 'il.il_established_party.independent',
    trackSet: 'il_established_party',
    track: 'independent',
    rolled: {
      caseId: 'il-2026-general-usSenate',
      field: 'closesOn',
      unrolled: '2026-05-25',
      direction: 'next_business_day',
    },
  },
  {
    id: 'il.il_judicial.independent',
    trackSet: 'il_judicial',
    track: 'independent',
    rolled: {
      caseId: 'il-2026-general-circuitJudge',
      field: 'closesOn',
      unrolled: '2026-05-25',
      direction: 'next_business_day',
    },
  },
  {
    id: 'il.il_established_party.write_in',
    trackSet: 'il_established_party',
    track: 'write_in',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'The primary write-in declaration is due 61 days before the third Tuesday in March, a Thursday from 13 to 19 January that no State holiday of 10 ILCS 5/1-6(b) reaches; in 2022 it was fixed on Thursday 28 April',
    },
  },
  {
    id: 'il.il_judicial.write_in',
    trackSet: 'il_judicial',
    track: 'write_in',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'The primary write-in declaration is due 61 days before the third Tuesday in March, a Thursday from 13 to 19 January that no State holiday of 10 ILCS 5/1-6(b) reaches; in 2022 it was fixed on Thursday 28 April',
    },
  },
  {
    id: 'il.il_consolidated_partisan.party_primary',
    trackSet: 'il_consolidated_partisan',
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'Municipal petitions are filed 127 to 120 days (before P.A. 103-586, 99 to 92) before the last Tuesday in February: the Mondays 18 to 31 October (15 to 28 November), which no State holiday of 10 ILCS 5/1-6(b) reaches',
    },
  },
  {
    id: 'il.il_consolidated_partisan.independent',
    trackSet: 'il_consolidated_partisan',
    track: 'independent',
    rolled: {
      caseId: 'il-2025-consolidated-mayor',
      field: 'opensOn',
      unrolled: '2024-11-11',
      direction: 'next_business_day',
    },
  },
  {
    id: 'il.il_consolidated_nonpartisan.nonpartisan',
    trackSet: 'il_consolidated_nonpartisan',
    track: 'nonpartisan',
    rolled: {
      caseId: 'il-2025-consolidated-parkCommissioner',
      field: 'opensOn',
      unrolled: '2024-11-11',
      direction: 'next_business_day',
    },
  },
  {
    id: 'il.il_precinct_committee.party_primary',
    trackSet: 'il_precinct_committee',
    track: 'party_primary',
    rolled: { never: true, fields: ['closesOn'], reason: GENERAL_PRIMARY_NEVER_ROLLS },
  },
  {
    id: 'il.il_consolidated_partisan.write_in',
    trackSet: 'il_consolidated_partisan',
    track: 'write_in',
    rolled: CONSOLIDATED_PRIMARY_WRITE_IN_NOT_YET_ROLLED,
  },
  {
    id: 'il.il_consolidated_nonpartisan.write_in',
    trackSet: 'il_consolidated_nonpartisan',
    track: 'write_in',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'The consolidated election write-in declaration is due 61 days before the first Tuesday in April, a Thursday from 30 January to 5 February that no State holiday of 10 ILCS 5/1-6(b) reaches',
    },
  },
];

/** Office types Illinois nominates at party primaries or elects as partisans at the consolidated election. */
const partisanOfficeTypes = [
  'us-senate',
  'us-house',
  'governor',
  'statewide-executive-other',
  'attorney-general',
  'secretary-of-state',
  'state-treasurer',
  'state-senate',
  'state-house',
  'county-commission',
  'sheriff',
  'county-clerk',
  'county-treasurer',
  'district-attorney',
  'county-row-other',
  'trial-judge',
  'state-appellate-judge',
  'mayor',
  'city-council',
  'city-officer',
];

/**
 * The judicial retention declaration of Ill. Const. art. VI, sec. 12(d): six months before the
 * general election, the same day of May 184 days earlier, always a Sunday and never moved (D-969).
 */
const RETENTION_DECLARATION: FallsWhereItFalls = {
  fallsWhereItFalls: true,
  fields: ['closesOn'],
  on: { daysBeforeContest: 184 },
  statute: {
    citation: 'Ill. Const. art. VI, sec. 12(d)',
    sourceUrl: 'https://ilga.gov/commission/lrb/con6.htm',
    quote:
      '(d) Not less than six months before the general election preceding the expiration of his term of office, a Supreme, Appellate or Circuit Judge who has been elected to that office may file in the office of the Secretary of State a declaration of candidacy to succeed himself.',
    validFrom: '1971-07-01',
    validTo: null,
  },
  reason:
    'Six months before the general election (the Tuesday from 2 to 8 November) is the same day of May, 184 days earlier and always a Sunday; the Constitution fixes it and the 2022, 2024 and 2026 calendars give it on that Sunday, unmoved',
};

/**
 * The rules the family parts add (D-950), declared as each family's own test declares them: the
 * municipal family's nonpartisan consolidated-primary papers, the schools family's community
 * college trustees' papers and the courts family's retention declaration (in the base). The party
 * family's cases run on the base's `il_precinct_committee`, declared above; the counties family's
 * fixtures hold contests only.
 */
const familyDeclaredRules: readonly RuleDeclaration[] = [
  {
    id: 'il.il_muni_nonpartisan_primary.nonpartisan',
    trackSet: IL_MUNI_NONPARTISAN_PRIMARY,
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        'Nonpartisan municipal papers are filed 127 to 120 days (before P.A. 103-600, 99 to 92) before the last Tuesday in February: the Mondays 18 October to 1 November (15 to 29 November), which no State holiday of 10 ILCS 5/1-6(b) reaches',
    },
  },
  {
    id: 'il.il_muni_nonpartisan_primary.write_in',
    trackSet: IL_MUNI_NONPARTISAN_PRIMARY,
    track: 'write_in',
    rolled: {
      published: false,
      contestKinds: ['primary'],
      fields: [{ field: 'closesOn', weekday: THURSDAY }],
      direction: 'next_business_day',
      searchedYears: [2023, 2025, 2027],
      rollCase: { year: 2043, field: 'closesOn', unrolled: '2042-12-25', expected: '2042-12-26' },
      reason:
        "The write-in declaration is due 61 days before the last Tuesday in February, a Thursday from 23 to 29 December; of Chicago's election years Christmas Day first meets it in 2043, and the 2023, 2025 and 2027 calendars show it unmoved",
    },
  },
  {
    id: 'il.il_school_college_nonpartisan.nonpartisan',
    trackSet: IL_SCHOOL_COLLEGE_NONPARTISAN,
    track: 'nonpartisan',
    rolled: {
      caseId: 'il-2025-consolidated-communityCollegeTrustee',
      field: 'opensOn',
      unrolled: '2024-11-11',
      direction: 'next_business_day',
    },
  },
  {
    id: 'il.il_school_college_nonpartisan.write_in',
    trackSet: IL_SCHOOL_COLLEGE_NONPARTISAN,
    track: 'write_in',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'The consolidated election write-in declaration is due 61 days before the first Tuesday in April, a Thursday from 30 January to 5 February that no State holiday of 10 ILCS 5/1-6(b) reaches',
    },
  },
  {
    id: 'il.il_court_retention.incumbent',
    trackSet: 'il_court_retention',
    track: 'incumbent',
    rolled: RETENTION_DECLARATION,
  },
];

const suite: StateSuiteInput = {
  state: 'IL',
  rules: ilRules,
  fixtures: IL_FIXTURES,
  declaredRules,
  officialHosts: [
    'cookcountyclerkil.gov',
    'dekalbcountyclerkil.gov',
    'kankakeecountyclerk.gov',
    'menardcountyil.gov',
    'peoriaelections.gov',
    'ilga.gov',
  ],
  partisanOfficeTypes,
  partyPrimaryExempt: false,
};

describe("every family's fixtures reproduce the published calendars", () => {
  // Every fixture, the families' included, through the composed module under each zone.
  runStateRulesSuite({
    ...suite,
    fixtures: [...IL_FIXTURES, ...IL_FAMILY_FIXTURES, ...IL_COURTS_FIXTURES],
    declaredRules: [...declaredRules, ...familyDeclaredRules],
  });
});

describe('the base answers as before', () => {
  // The fixtures the module had before the families, through the base alone: the moved body
  // answers exactly as the single module did.
  runStateRulesSuite({ ...suite, rules: ilBaseRules });
});

function office(
  overrides: Partial<OfficeRef> & Pick<OfficeRef, 'schedule' | 'trackSet'>,
): OfficeRef {
  return {
    state: 'IL',
    templateKey: 'fixture-office',
    officeTypeId: 'city-council',
    jurisdictionKind: 'city',
    countyGeoid: null,
    partisan: true,
    staggerGroup: null,
    termYears: 4,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
    ...overrides,
  };
}

function only<T>(items: readonly T[]): T {
  const [item] = items;
  if (item === undefined || items.length !== 1) {
    throw new Error(`expected one item, got ${String(items.length)}`);
  }
  return item;
}

function trackOf(tracks: readonly TrackOut[], kind: TrackKind): TrackOut {
  return only(tracks.filter((t) => t.track === kind));
}

const STATE_HOUSE = office({
  templateKey: 'state-house',
  officeTypeId: 'state-house',
  jurisdictionKind: 'state',
  termYears: 2,
  schedule: 'il_general',
  trackSet: 'il_established_party',
});
const ALDERPERSON = office({
  schedule: 'il_consolidated_primary',
  trackSet: 'il_consolidated_partisan',
});
const PARK_COMMISSIONER = office({
  officeTypeId: 'special-district-other',
  jurisdictionKind: 'special_district',
  partisan: false,
  schedule: 'il_consolidated',
  trackSet: 'il_consolidated_nonpartisan',
});
const TOWNSHIP_SUPERVISOR = office({
  templateKey: 'township-supervisor',
  countyGeoid: '17037',
  population: 5000,
  officeTypeId: 'township-board',
  jurisdictionKind: 'township',
  schedule: 'il_township',
  trackSet: 'il_township_caucus',
});

function days(from: string, to: string): number {
  return toDayNumber(to) - toDayNumber(from);
}

function fixtureCase(id: string) {
  const found = IL_FIXTURES.flatMap((f) => f.cases).find((c) => c.id === id);
  if (found === undefined) {
    throw new Error(`no fixture case ${id}`);
  }
  return found;
}

describe('IL deadline rules: the cases of the state', () => {
  it('the 2024 acts move the general primary window', async () => {
    await eachZone(() => {
      const before = fixtureCase('il-2024-primary-stateHouse');
      const after = fixtureCase('il-2026-primary-stateHouse');
      const windowOf = (c: typeof before) => {
        const t = trackOf(
          ilRules.filingTracks({ office: fixtureOffice('IL', c.office, c.id), contest: c.contest }),
          'party_primary',
        );
        const expected = only(c.expect.filter((e) => e.track === 'party_primary'));
        expect(t.opensOn?.value).toBe(expected.opensOn);
        expect(t.closesOn.value).toBe(expected.closesOn);
        return {
          opens: t.opensOn?.value ?? '',
          closes: t.closesOn.value,
          election: c.contest.date,
        };
      };
      const old = windowOf(before);
      const moved = windowOf(after);
      // 2024: 27 November 2023 to 19 March 2024 is 113 days; 2026: 27 October 2025 to 17 March 2026 is 141.
      expect(days(old.opens, old.election)).toBe(113);
      expect(days(moved.opens, moved.election)).toBe(141);
      expect(days(moved.opens, moved.election) - days(old.opens, old.election)).toBe(28);
      expect(days(moved.closes, moved.election) - days(old.closes, old.election)).toBe(28);
    });
  });

  it('the consolidated primary keeps its own window', async () => {
    await eachZone(() => {
      const contest: ContestRef = { date: '2027-02-23', kind: 'primary', party: 'democratic' };
      const t = trackOf(ilRules.filingTracks({ office: ALDERPERSON, contest }), 'party_primary');
      expect(t.opensOn?.value).toBe('2026-10-19');
      expect(t.closesOn.value).toBe('2026-10-26');
      expect(t.closesOn.citation.quote).toContain('not more than 127 nor less than 120 days');
    });
  });

  it('the consolidated election window', async () => {
    await eachZone(() => {
      const contest: ContestRef = { date: '2027-04-06', kind: 'general', party: null };
      const t = trackOf(
        ilRules.filingTracks({ office: PARK_COMMISSIONER, contest }),
        'nonpartisan',
      );
      expect(t.opensOn?.value).toBe('2026-11-16');
      expect(t.closesOn.value).toBe('2026-11-23');
    });
  });

  it('a township office has a caucus track', async () => {
    await eachZone(() => {
      // The township office has no primary: its contests are the consolidated election alone.
      const contests = ilRules.contests({ office: TOWNSHIP_SUPERVISOR, year: 2025 });
      expect(contests.map(({ date, kind, party }) => ({ date, kind, party }))).toEqual([
        { date: '2025-04-01', kind: 'general', party: null },
      ]);
      const tracks = ilRules.filingTracks({
        office: TOWNSHIP_SUPERVISOR,
        contest: { date: '2025-04-01', kind: 'general', party: null },
      });
      const caucus = trackOf(tracks, 'party_primary');
      expect(caucus.closesOn.citation.citation).toBe('60 ILCS 1/45-20(b)');
      // 113 and 106 days before 1 April 2025: Monday 9 December and Monday 16 December 2024.
      expect(caucus.opensOn?.value).toBe('2024-12-09');
      expect(caucus.closesOn.value).toBe('2024-12-16');
      expect(caucus.whereToFile?.value).toContain('committee chair files with the township clerk');
      expect(caucus.whereToFile?.value).toContain('board of election commissioners');
      expect(caucus.whereToFile?.citation.quote).toContain('instead of the township clerk');
      expect(trackOf(tracks, 'independent').closesOn.value).toBe('2024-11-18');
      expect(trackOf(tracks, 'write_in').closesOn.value).toBe('2025-01-30');
    });
  });

  it('dates only the named township offices on the four-year consolidated cycle', () => {
    for (const [templateKey, officeTypeId] of [
      ['township-supervisor', 'township-board'],
      ['township-trustees', 'township-board'],
      ['township-clerk', 'township-officer'],
      ['township-assessor-small', 'county-assessor'],
    ] as const) {
      const ref = { ...TOWNSHIP_SUPERVISOR, templateKey, officeTypeId };
      const years = [2023, 2025, 2027, 2028, 2029, 2031, 2033, 2037, 2041, 2045];
      const contests = contestsByYear(ilRules, ref, years);
      expect(generalYears(ilRules, ref, years)).toEqual([2025, 2029, 2033, 2037, 2041]);
      expect(
        contestsByYear(ilRules, withDerivedCycle(ref, fixtureDerivedCycle(2027, 4)), years),
      ).toEqual(contests);
      expect(ilRules.contests({ office: ref, year: 2029 })).toMatchObject([
        {
          date: '2029-04-03',
          kind: 'general',
          party: null,
          dateCitation: { citation: '10 ILCS 5/2A-33' },
        },
      ]);
      expect(ilRules.contests({ office: ref, year: 2037 })).toMatchObject([
        { date: '2037-04-14', dateCitation: { citation: '10 ILCS 5/2A-1.1a' } },
      ]);
    }
    for (const [templateKey, officeTypeId] of [
      ['highway-commissioner', 'township-officer'],
      ['township-assessor', 'county-assessor'],
      ['township-clerk', 'township-board'],
    ] as const) {
      const ref = { ...TOWNSHIP_SUPERVISOR, templateKey, officeTypeId };
      expect(only(ilRules.contests({ office: ref, year: 2029 })).dateCitation.citation).toBe(
        '10 ILCS 5/2A-1.1',
      );
    }
  });

  it('requires local selection proof for smaller city treasurers even if an old result supplies a cycle', () => {
    const treasurer = office({
      templateKey: 'city-treasurer',
      officeTypeId: 'city-officer',
      partisan: false,
      schedule: 'il_consolidated',
      trackSet: 'il_consolidated_nonpartisan',
      population: 10_001,
    });
    const contest = only(ilRules.contests({ office: treasurer, year: 2027 }));
    expect(ilRules.filingTracks({ office: treasurer, contest }).map((t) => t.track)).toEqual([
      'nonpartisan',
      'write_in',
    ]);
    for (const population of [10_000, 1, null]) {
      const current = { ...treasurer, population };
      for (const ref of [
        current,
        withDerivedCycle({ ...current, termYears: null }, fixtureDerivedCycle(2023, 4)),
      ]) {
        expect(ilRules.contests({ office: ref, year: 2027 })).toEqual([]);
        expect(ilRules.filingTracks({ office: ref, contest })).toEqual([]);
      }
      const clerk = { ...current, templateKey: 'city-clerk' };
      expect(ilRules.contests({ office: clerk, year: 2027 })).toHaveLength(1);
      expect(ilRules.filingTracks({ office: clerk, contest })).toHaveLength(2);
    }
  });

  it('keeps independent and write-in filings separate from conditional caucus certificates', () => {
    const contest = only(ilRules.contests({ office: TOWNSHIP_SUPERVISOR, year: 2029 }));
    const routes = (change: Partial<OfficeRef>) =>
      ilRules.filingTracks({ office: { ...TOWNSHIP_SUPERVISOR, ...change }, contest });
    const all = routes({});
    expect(all.map((t) => [t.track, t.opensOn?.value, t.closesOn.value])).toEqual([
      ['party_primary', '2028-12-11', '2028-12-18'],
      ['independent', '2028-11-13', '2028-11-20'],
      ['write_in', undefined, '2029-02-01'],
    ]);
    const independent = trackOf(all, 'independent');
    expect(independent.closesOn.citation.quote).toContain('filed with the local election official');
    expect(independent.whereToFile?.value).toContain('municipal board of election commissioners');
    expect(independent.whereToFile?.citation.quote).toContain('co-extensive');
    for (const change of [
      { population: 5001 },
      { population: 15001 },
      { population: null },
      { population: 0 },
      { countyGeoid: '17031' },
      { countyGeoid: null },
      { countyGeoid: '18001' },
      { partisan: null },
    ]) {
      expect(routes(change)).toEqual(all.slice(1));
    }
    for (const wrong of [
      { ...contest, date: '2027-04-06' },
      { ...contest, date: '2029-04-10' },
      { ...contest, party: 'democratic' },
      { ...contest, kind: 'primary' as const },
    ])
      expect(ilRules.filingTracks({ office: TOWNSHIP_SUPERVISOR, contest: wrong })).toEqual([]);
  });

  it('write-in declarations are a track', async () => {
    await eachZone(() => {
      for (const contest of [
        { date: '2026-03-17', kind: 'primary', party: 'republican' },
        { date: '2026-11-03', kind: 'general', party: null },
      ] as const) {
        const t = trackOf(ilRules.filingTracks({ office: STATE_HOUSE, contest }), 'write_in');
        expect(t.closesOn.citation.citation).toMatch(/^10 ILCS 5\/(7-59|17-16\.1)$/);
        expect(t.closesOn.citation.quote).toContain('not later than 61 days prior to the');
        expect(days(t.closesOn.value, contest.date)).toBe(61);
        expect(t.whereToFile?.citation.sourceUrl).toBe(t.closesOn.citation.sourceUrl);
        expect(t.whereToFile?.citation.quote).toBe(
          'with the proper election authority or authorities',
        );
      }
    });
  });

  it('senate contests follow the rotation', async () => {
    await eachZone(() => {
      // 10 ILCS 5/29C-10: First group 2022, 2026, 2030; Second 2022, 2026, 2028; Third 2022, 2024, 2028.
      const expected: Record<string, number[]> = {
        A: [2022, 2026, 2030],
        B: [2022, 2026, 2028],
        C: [2022, 2024, 2028],
      };
      for (const [group, years] of Object.entries(expected)) {
        const senator = office({
          officeTypeId: 'state-senate',
          jurisdictionKind: 'state',
          termYears: null,
          staggerGroup: group,
          schedule: 'il_senate',
          trackSet: 'il_established_party',
        });
        const elected = [];
        for (let year = 2022; year <= 2031; year++) {
          const general = ilRules
            .contests({ office: senator, year })
            .filter((c) => c.kind === 'general');
          if (general.length > 0) {
            elected.push(year);
            expect(general[0]?.dateCitation.citation).toBe('10 ILCS 5/29C-10');
          }
        }
        expect(elected).toEqual(years);
      }
    });
  });

  it('pension trustees have no contest', async () => {
    await eachZone(() => {
      const trustee = office({
        officeTypeId: 'pension-board',
        jurisdictionKind: 'state',
        partisan: false,
        schedule: 'il_pension_board',
        trackSet: 'il_no_filing',
      });
      for (let year = 2022; year <= 2030; year++) {
        expect(ilRules.contests({ office: trustee, year })).toEqual([]);
      }
    });
  });

  it('holidays carry citations', async () => {
    await eachZone(() => {
      const cal = ilRules.holidays(2026);
      expect(cal.holidays.map((h) => h.date)).toEqual([
        '2026-01-01',
        '2026-01-19',
        '2026-02-12',
        '2026-02-16',
        '2026-03-02',
        '2026-04-03',
        '2026-05-25',
        '2026-06-19',
        '2026-07-04',
        '2026-09-07',
        '2026-10-12',
        '2026-11-11',
        '2026-11-26',
        '2026-12-25',
      ]);
      for (const holiday of cal.holidays) {
        expect(holiday.citation.citation).toBe('10 ILCS 5/1-6');
        expect(holiday.citation.quote.trim()).not.toBe('');
        expect(new URL(holiday.citation.sourceUrl).protocol).toBe('https:');
      }
    });
  });

  it('closes petition tracks at 5:00 p.m. under 10 ILCS 5/1-4(a) and leaves non-petition tracks null', async () => {
    await eachZone(() => {
      for (const fixture of IL_FIXTURES) {
        for (const c of fixture.cases) {
          const tracks = ilRules.filingTracks({
            office: fixtureOffice('IL', c.office, c.id),
            contest: c.contest,
          });
          for (const t of tracks) {
            const isCaucus =
              c.office.trackSet === 'il_township_caucus' && t.track === 'party_primary';
            if (t.track === 'write_in' || t.track === 'incumbent' || isCaucus) {
              expect(t.closesTime).toBeNull();
            } else {
              expect(t.closesTime?.value).toBe('17:00');
              expect(t.closesTime?.citation.citation).toBe('10 ILCS 5/1-4(a)');
            }
          }
        }
      }
    });
  });

  const PETITION_ANCHORS = [
    ['check_eligibility', null],
    ['choose_ballot_line', null],
    ['collect_signatures', 'closes_on'],
    ['prepare_declaration', 'closes_on'],
    ['register_committee', null],
    ['pay_filing_fee', 'closes_on'],
    ['file_paperwork', 'closes_on'],
    ['confirm_on_ballot', null],
  ];

  it('run plan for an established-party filer', async () => {
    await eachZone(() => {
      const t = ilRules.runPlan('state-house', 'party_primary', '2025-10-27');
      expect(t).not.toBeNull();
      if (t === null) {
        return;
      }
      expect(() => {
        assertRunPlanTemplate(t, 'IL');
      }).not.toThrow();
      expect(t.steps.map((s) => [s.id, s.anchor])).toEqual(PETITION_ANCHORS);
      const signatures = t.steps.find((s) => s.id === 'collect_signatures');
      expect(signatures?.note?.ruleCitation).toBe('10 ILCS 5/7-10');
      expect(t.steps.find((s) => s.id === 'register_committee')?.note?.ruleCitation).toBe(
        '10 ILCS 5/9-3',
      );
    });
  });

  it('limits the state guide’s P-1F note to covered municipal write-in plans this cycle', () => {
    for (const type of ['mayor', 'city-officer', 'city-council']) {
      for (const day of ['2026-12-20', '2026-12-24', '2027-04-06']) {
        const plan = ilRules.runPlan(type, 'write_in', day);
        if (plan === null) throw Error('Missing municipal write-in template');
        assertRunPlanTemplate(plan, 'IL');
        expect(plan.steps.find((step) => step.id === 'prepare_declaration')).toMatchObject({
          anchor: 'closes_on',
          formKinds: ['declaration'],
          note: {
            sourceUrl: expect.stringContaining('2027%20Candidates%20Guide.pdf'),
            quote: expect.stringContaining('notarized Declaration of Intent'),
            ruleCitation: expect.stringContaining('18-9.1'),
          },
        });
        expect(plan.steps.find((step) => step.id === 'prepare_declaration')?.note?.quote).toContain(
          'P-1F',
        );
        expect(plan.steps.some((step) => step.id === 'register_committee')).toBe(false);
      }
      for (const day of ['2026-12-19', '2027-04-07']) {
        expect(ilRules.runPlan(type, 'write_in', day)).toBeNull();
      }
      expect(
        ilRules
          .runPlan(type, 'nonpartisan', '2026-12-24')
          ?.steps.find((step) => step.id === 'prepare_declaration')?.note?.ruleCitation,
      ).toBe('10 ILCS 5/10-5; 10 ILCS 5/10-5.1');
    }
    for (const type of [
      'school-board',
      'special-district-other',
      'party-committee',
      'state-house',
    ]) {
      expect(ilRules.runPlan(type, 'write_in', '2026-12-24')).toBeNull();
    }
  });

  it('uses primary declarations for precinct write-ins without importing petitions or local forms', () => {
    const type = 'party-precinct-committee';
    const plan = ilRules.runPlan(type, 'write_in', '2028-01-20');
    if (plan === null) throw Error('Missing precinct write-in template');
    assertRunPlanTemplate(plan, 'IL');
    const steps = plan.steps.filter((step) => step.note);
    expect(steps.map((step) => step.id)).toEqual(['prepare_declaration', 'file_paperwork']);
    expect(steps.map((step) => step.note?.ruleCitation)).toEqual([
      '10 ILCS 5/7-59',
      '10 ILCS 5/7-59',
    ]);
    expect(steps[0]?.note?.quote).toContain('supplied by the election authorities');
    expect(steps[1]?.note?.quote).toContain('notarized declarations');
    expect(plan.steps.some((step) => step.note?.quote.includes('P-1F'))).toBe(false);
    expect(plan.steps.find((step) => step.id === 'collect_signatures')?.when).toBe('signatures');
    expect(ilRules.runPlan(type, 'write_in', '2026-12-19')).toBeNull();
    expect(ilRules.runPlan(type, null, '2028-01-20')).toBeNull();
    expect(
      ilRules
        .runPlan(type, 'party_primary', '2027-11-01')
        ?.steps.find((step) => step.id === 'prepare_declaration')?.note?.ruleCitation,
    ).toBe('10 ILCS 5/7-10; 10 ILCS 5/7-10.2');
  });

  it('run plan for an independent filer', async () => {
    await eachZone(() => {
      const t = ilRules.runPlan('state-house', 'independent', '2026-05-18');
      expect(t).not.toBeNull();
      if (t === null) {
        return;
      }
      expect(() => {
        assertRunPlanTemplate(t, 'IL');
      }).not.toThrow();
      expect(t.steps.map((s) => [s.id, s.anchor])).toEqual(PETITION_ANCHORS);
      expect(t.steps.find((s) => s.id === 'collect_signatures')?.note?.ruleCitation).toBe(
        '10 ILCS 5/10-5',
      );
    });
  });

  it('run plan for a township caucus nominee and a nonpartisan filer', async () => {
    await eachZone(() => {
      const caucus = ilRules.runPlan('township-board', 'party_primary', '2024-12-09');
      const nonpartisan = ilRules.runPlan('school-board', 'nonpartisan', '2026-11-16');
      for (const t of [caucus, nonpartisan]) {
        expect(t).not.toBeNull();
        if (t !== null) {
          expect(() => {
            assertRunPlanTemplate(t, 'IL');
          }).not.toThrow();
        }
      }
      expect(caucus?.steps.find((s) => s.id === 'choose_ballot_line')?.note?.ruleCitation).toBe(
        '60 ILCS 1/45-20',
      );
      expect(ilRules.runPlan('state-house', 'write_in', '2026-01-01')).toBeNull();
      expect(ilRules.runPlan('state-house', 'party_primary', '2023-08-03')).toBeNull();
    });
  });

  it('a township highway commissioner nominated by caucus gets the caucus plan', async () => {
    await eachZone(() => {
      const officer = ilRules.runPlan('township-officer', 'party_primary', '2024-12-09');
      const board = ilRules.runPlan('township-board', 'party_primary', '2024-12-09');
      expect(officer).not.toBeNull();
      if (officer !== null) {
        expect(() => {
          assertRunPlanTemplate(officer, 'IL');
        }).not.toThrow();
      }
      expect(officer?.steps.find((s) => s.id === 'choose_ballot_line')?.note?.ruleCitation).toBe(
        '60 ILCS 1/45-20',
      );
      expect(officer).toEqual(board);
    });
  });

  it('precinct committeepersons file with the county clerk at the general primary', async () => {
    await eachZone(() => {
      const committeeperson = fixtureOffice('IL', PRECINCT_COMMITTEEPERSON, 'committeeperson');
      // The 2026 calendar: elected at the March 17, 2026 primary, filing 27 October to 3 November 2025.
      expect(
        ilRules
          .contests({ office: committeeperson, year: 2026 })
          .map(({ date, kind, party }) => ({ date, kind, party })),
      ).toEqual([
        { date: '2026-03-17', kind: 'primary', party: 'democratic' },
        { date: '2026-03-17', kind: 'primary', party: 'republican' },
      ]);
      const t = trackOf(
        ilRules.filingTracks({
          office: committeeperson,
          contest: { date: '2026-03-17', kind: 'primary', party: 'democratic' },
        }),
        'party_primary',
      );
      expect(t.opensOn?.value).toBe('2025-10-27');
      expect(t.closesOn.value).toBe('2025-11-03');
      expect(t.closesOn.citation.citation).toBe('10 ILCS 5/7-12');
      expect(t.closesOn.citation.quote).toContain('(5) Petitions of candidates for precinct');
      expect(t.whereToFile?.value).toBe('the county clerk');
      // No general primary in an odd year: no contest.
      expect(ilRules.contests({ office: committeeperson, year: 2027 })).toEqual([]);
    });
  });

  it('grounds the precinct petition separately from the write-in declaration and the Cook thresholds', () => {
    const precinct = {
      ...fixtureOffice('IL', PRECINCT_COMMITTEEPERSON, 'committeeperson'),
      countyGeoid: '17037',
    };
    const tracks = (office: OfficeRef, date: string, party: string | null) =>
      ilRules.filingTracks({ office, contest: { kind: 'primary', date, party } });
    for (const [date, first, due] of [
      ['2024-03-19', '2023-09-05', '2023-12-04'],
      ['2026-03-17', '2025-08-05', '2025-11-03'],
      ['2028-03-21', '2027-08-10', '2027-11-08'],
    ] as const) {
      for (const party of ['democratic', 'republican']) {
        const lines = tracks(precinct, date, party);
        const primary = trackOf(lines, 'party_primary');
        expect(primary.signatures?.value).toEqual({ kind: 'fixed', count: 10 });
        expect(primary.signatures?.citation.citation).toBe('10 ILCS 5/7-10(i)');
        expect(primary.signatures?.citation.quote).toContain(
          'primary electors of his or her party for the precinct',
        );
        expect(primary.petitionOpens?.value).toBe(first);
        expect(primary.petitionOpens?.citation.quote).toContain('more than 90 days');
        expect(primary.petitionDue?.value).toBe(due);
        expect(primary.petitionDue).toEqual(primary.closesOn);
        expect(primary.fee?.value).toEqual({ kind: 'none' });
        expect(trackOf(lines, 'write_in')).toMatchObject({
          whereToFile: {
            value: 'the proper election authority or authorities',
            citation: { citation: '10 ILCS 5/7-59' },
          },
          signatures: {
            value: { kind: 'none' },
            citation: { citation: '10 ILCS 5/7-59' },
          },
          petitionDue: null,
          petitionOpens: null,
          fee: { value: { kind: 'none' } },
        });
      }
    }
    for (const [override, date, party] of [
      [{ countyGeoid: '17031' }, '2028-03-21', 'republican'],
      [{ countyGeoid: '39049' }, '2028-03-21', 'democratic'],
      [{ countyGeoid: null }, '2028-03-21', 'democratic'],
      [
        {
          officeTypeId: 'party-committee',
          templateKey: 'ward-or-township-committeeperson',
          schedule: 'il_party_ward_township',
        },
        '2028-03-21',
        'democratic',
      ],
      [{}, '2022-06-28', 'republican'],
      [{}, '2028-03-28', 'democratic'],
      [{}, '2027-03-16', 'democratic'],
      [{}, '2028-03-21', 'libertarian'],
      [{}, '2028-03-21', null],
    ] as const) {
      expect(
        trackOf(tracks({ ...precinct, ...override }, date, party), 'party_primary'),
      ).toMatchObject({
        signatures: null,
        petitionDue: null,
        petitionOpens: null,
        fee: { value: { kind: 'none' } },
      });
    }
  });

  it('the general primary elects the precinct committeepersons outright', async () => {
    // 10 ILCS 5/7-8(b): "The one having the highest number of votes shall be such precinct
    // committeeperson of such party for such precinct."
    await eachZone(() => {
      const committeeperson = fixtureOffice('IL', PRECINCT_COMMITTEEPERSON, 'committeeperson');
      for (const year of [2026, 2028]) {
        const contests = ilRules.contests({ office: committeeperson, year });
        expect(contests.map((c) => [c.kind, c.party, c.electsOutright])).toEqual([
          ['primary', 'democratic', true],
          ['primary', 'republican', true],
        ]);
      }
      // A partisan county office's general primary only nominates.
      const countyOffice = fixtureOffice(
        'IL',
        { ...PRECINCT_COMMITTEEPERSON, schedule: 'il_general', jurisdictionKind: 'county' },
        'county',
      );
      expect(
        ilRules
          .contests({ office: countyOffice, year: 2026 })
          .map((c) => [c.kind, c.electsOutright]),
      ).toEqual([
        ['primary', false],
        ['primary', false],
        ['general', false],
      ]);
    });
  });

  it('judicial retention is on the general election ballot alone', async () => {
    await eachZone(() => {
      const judge = fixtureOffice('IL', RETAINED_CIRCUIT_JUDGE, 'retention');
      // The 2026 calendar lists judicial retention at the November 3, 2026 general election: a
      // yes-or-no question without party (D-942 O-E).
      expect(
        ilRules
          .contests({ office: judge, year: 2026 })
          .map(({ date, kind, party }) => ({ date, kind, party })),
      ).toEqual([{ date: '2026-11-03', kind: 'retention', party: null }]);
      expect(ilRules.contests({ office: judge, year: 2027 })).toEqual([]);
      expect(
        ilRules.contests({ office: judge, year: 2028 }).filter((c) => c.kind === 'primary'),
      ).toEqual([]);
      // No nomination is filed for a retention contest under this track set.
      expect(
        ilRules.filingTracks({
          office: judge,
          contest: { date: '2026-11-03', kind: 'retention', party: null },
        }),
      ).toEqual([]);
    });
  });

  it('the consolidated primary write-in first rolls in 2037', async () => {
    await eachZone(() => {
      const alderperson = fixtureOffice('IL', MUNICIPAL_PARTISAN_OFFICES.alderperson, 'alder');
      const writeIn = (date: string) =>
        trackOf(
          ilRules.filingTracks({
            office: alderperson,
            contest: { date, kind: 'primary', party: 'democratic' },
          }),
          'write_in',
        ).closesOn;
      // The 2027 calendar: Thursday 24 December 2026, 61 days before 23 February 2027.
      expect(writeIn('2027-02-23').value).toBe('2026-12-24');
      expect(writeIn('2027-02-23').citation.citation).toBe('10 ILCS 5/7-59');
      // 61 days before 24 February 2037 is Christmas Day, Thursday 25 December 2036: Friday 26.
      expect(writeIn('2037-02-24').value).toBe('2036-12-26');
      // The consolidated election's write-in that year, 61 days before 7 April 2037, is unmoved.
      const election = trackOf(
        ilRules.filingTracks({
          office: alderperson,
          contest: { date: '2037-04-07', kind: 'general', party: null },
        }),
        'write_in',
      ).closesOn;
      expect(election.value).toBe('2037-02-05');
      // No consolidated primary in an even year.
      expect(ilRules.contests({ office: alderperson, year: 2028 })).toEqual([]);
    });
  });

  it("no State's Attorney pay without the Compensation Review Board's figure", async () => {
    await eachZone(() => {
      const statesAttorney = office({
        officeTypeId: 'district-attorney',
        jurisdictionKind: 'county',
        population: 40000,
        schedule: 'il_general',
        trackSet: 'il_established_party',
      });
      for (const year of [2024, 2026, 2028]) {
        expect(ilRules.countyPay({ office: statesAttorney, year })).toBeNull();
      }
    });
  });

  it('no computed 2028 date in a fixture', () => {
    // Every date and quote of every fixture, as the files hold them.
    const text = JSON.stringify(IL_FIXTURES);
    expect(text).toContain('2026-11-16');
    expect(text).not.toContain('2027-11-01');
    expect(text).not.toContain('2027-11-08');
  });
});

describe('result-derived cycles (D-942)', () => {
  it('a derived cycle gives contests when no cited cycle does, and a cited cycle wins', async () => {
    await eachZone(() => {
      const uncited = fixtureRef('IL', {
        templateKey: 'state-house',
        officeTypeId: 'state-house',
        jurisdictionKind: 'state',
        partisan: true,
        schedule: 'il_general',
        trackSet: 'il_established_party',
      });
      const derived = withDerivedCycle(uncited, fixtureDerivedCycle(2024, 4));
      expect(generalYears(ilRules, uncited, [2026, 2028])).toEqual([]);
      expect(generalYears(ilRules, derived, [2026, 2028])).toEqual([2028]);
      // The general's date cites the schedule's own day, never the result.
      for (const contest of ilRules.contests({ office: derived, year: 2028 })) {
        expect(contest.dateCitation.sourceUrl).not.toBe(derived.derivedCycle?.citation.sourceUrl);
      }
      const cited = fixtureRef('IL', {
        templateKey: 'cook-county-board',
        officeTypeId: 'county-commission',
        jurisdictionKind: 'county',
        countyGeoid: '17031',
        partisan: true,
        schedule: 'il_county_cook_general',
        trackSet: 'il_established_party',
        termYears: 4,
      });
      const years = [2024, 2026, 2028, 2030];
      expect(generalYears(ilRules, cited, years).length).toBeGreaterThan(0);
      for (const cycle of PROBE_CYCLES) {
        expect(contestsByYear(ilRules, withDerivedCycle(cited, cycle), years)).toEqual(
          contestsByYear(ilRules, cited, years),
        );
      }
      const cookUncited = fixtureRef('IL', {
        templateKey: 'fixture-cook-board',
        officeTypeId: 'county-commission',
        jurisdictionKind: 'county',
        countyGeoid: '17031',
        partisan: true,
        schedule: 'il_county_cook_general',
        trackSet: 'il_established_party',
        termYears: 4,
      });
      expect(generalYears(ilRules, cookUncited, [2026, 2028])).toEqual([]);
      expect(
        generalYears(
          ilRules,
          withDerivedCycle(cookUncited, fixtureDerivedCycle(2024, 4)),
          [2026, 2028],
        ),
      ).toEqual([2028]);
    });
  });
});

describe('Illinois judicial retention through the composed module', () => {
  function refs(contests: readonly ContestRef[]): ContestRef[] {
    return contests.map(({ date, kind, party }) => ({ date, kind, party }));
  }

  it('retention contests are retention', async () => {
    await eachZone(() => {
      for (const fixture of [RETENTION_CIRCUIT_JUDGE, RETENTION_SUPREME_JUSTICE]) {
        const judge = fixtureOffice('IL', fixture, fixture.templateKey);
        const contests = ilRules.contests({ office: judge, year: 2026 });
        // Ill. Const. art. VI, sec. 12(d): the question at the general election, without party.
        expect(refs(contests)).toEqual([{ date: '2026-11-03', kind: 'retention', party: null }]);
        expect(contests[0]?.electsOutright).toBe(false);
        // The 2026 calendar's declaration: Sunday, 3 May 2026, with the Secretary of State.
        const tracks = ilRules.filingTracks({
          office: judge,
          contest: { date: '2026-11-03', kind: 'retention', party: null },
        });
        expect(tracks.map((t) => [t.track, t.opensOn, t.closesOn.value])).toEqual([
          ['incumbent', null, '2026-05-03'],
        ]);
        expect(tracks[0]?.whereToFile?.value).toBe('the Secretary of State');
        const fixed = IL_COURTS_FIXTURES.flatMap((f) => f.cases).find(
          (c) => c.office.templateKey === fixture.templateKey && c.contest.date === '2026-11-03',
        );
        expect(fixed?.expect).toEqual([
          { track: 'incumbent', opensOn: null, closesOn: '2026-05-03' },
        ]);
      }
    });
  });

  it('no retention without an anchored year', async () => {
    await eachZone(() => {
      const judge = fixtureOffice('IL', RETENTION_CIRCUIT_JUDGE, 'retention');
      // No general election in an odd year, and no year without a stated term (D-923).
      expect(ilRules.contests({ office: judge, year: 2027 })).toEqual([]);
      const unanchored = { ...judge, termYears: null, derivedCycle: null };
      expect(ilRules.contests({ office: unanchored, year: 2026 })).toEqual([]);
      expect(ilRules.contests({ office: unanchored, year: 2028 })).toEqual([]);
    });
  });

  it('judicial contests follow their cycle', async () => {
    await eachZone(() => {
      const circuit = fixtureOffice('IL', JUDICIAL_OFFICES.circuitJudge, 'circuit');
      expect(refs(ilRules.contests({ office: circuit, year: 2026 }))).toEqual([
        { date: '2026-03-17', kind: 'primary', party: 'democratic' },
        { date: '2026-03-17', kind: 'primary', party: 'republican' },
        { date: '2026-11-03', kind: 'general', party: null },
      ]);
      expect(ilRules.contests({ office: circuit, year: 2027 })).toEqual([]);
      const unanchored = { ...circuit, termYears: null, derivedCycle: null };
      expect(ilRules.contests({ office: unanchored, year: 2026 })).toEqual([]);
    });
  });
});

describe('Illinois statutory petition windows and primary signature ranges', () => {
  it('applies 10 ILCS 5/7-10 signature ranges and 90-day circulation to statewide and legislative primaries', async () => {
    await eachZone(() => {
      const primary2028: ContestRef = { date: '2028-03-21', kind: 'primary', party: 'democratic' };
      const cases: readonly [string, { kind: 'range'; min: number; max: number }, string][] = [
        ['governor', { kind: 'range', min: 5000, max: 10000 }, '10 ILCS 5/7-10(a)'],
        ['us-senate', { kind: 'range', min: 5000, max: 10000 }, '10 ILCS 5/7-10(a)'],
        ['attorney-general', { kind: 'range', min: 5000, max: 10000 }, '10 ILCS 5/7-10(a)'],
        ['state-senate', { kind: 'range', min: 1000, max: 3000 }, '10 ILCS 5/7-10(c)'],
        ['state-house', { kind: 'range', min: 500, max: 1500 }, '10 ILCS 5/7-10(c)'],
      ];
      for (const [officeTypeId, expectedSig, expectedCitation] of cases) {
        const ref = office({
          templateKey: officeTypeId,
          officeTypeId,
          jurisdictionKind: 'state',
          schedule: officeTypeId === 'state-senate' ? 'il_senate' : 'il_general',
          trackSet: 'il_established_party',
        });
        const primary = trackOf(
          ilRules.filingTracks({ office: ref, contest: primary2028 }),
          'party_primary',
        );
        expect(primary.signatures?.value).toEqual(expectedSig);
        expect(primary.signatures?.citation.citation).toBe(expectedCitation);
        expect(primary.petitionDue?.value).toBe('2027-11-08');
        expect(primary.petitionOpens?.value).toBe('2027-08-10');
        expect(primary.petitionOpens?.citation.citation).toBe('10 ILCS 5/7-10');
      }
      // 2022 general primary used P.A. 102-15 one-time windows; keep post-2022 rules off 2022.
      const primary2022 = trackOf(
        ilRules.filingTracks({
          office: office({
            templateKey: 'state-house',
            officeTypeId: 'state-house',
            jurisdictionKind: 'state',
            schedule: 'il_general',
            trackSet: 'il_established_party',
          }),
          contest: { date: '2022-06-28', kind: 'primary', party: 'democratic' },
        }),
        'party_primary',
      );
      expect(primary2022.signatures).toBeNull();
      expect(primary2022.petitionOpens).toBeNull();
    });
  });

  it('applies 10 ILCS 5/10-4 90-day petition circulation to independent and consolidated local filings', async () => {
    await eachZone(() => {
      const indep = trackOf(
        ilRules.filingTracks({
          office: office({
            templateKey: 'state-house',
            officeTypeId: 'state-house',
            jurisdictionKind: 'state',
            schedule: 'il_general',
            trackSet: 'il_established_party',
          }),
          contest: { date: '2028-11-07', kind: 'general', party: null },
        }),
        'independent',
      );
      expect(indep.petitionDue?.value).toBe(indep.closesOn.value);
      expect(indep.petitionOpens?.value).toBe('2028-03-01');
      expect(indep.petitionOpens?.citation).toMatchObject({
        citation: '10 ILCS 5/10-4',
        sourceUrl: 'https://ilga.gov/Documents/legislation/ilcs/documents/001000050K10-4.htm',
      });

      const school = trackOf(
        ilRules.filingTracks({
          office: office({
            templateKey: 'school-board-member',
            officeTypeId: 'school-board',
            jurisdictionKind: 'school_district',
            schedule: 'il_consolidated',
            trackSet: 'il_consolidated_nonpartisan',
          }),
          contest: { date: '2027-04-06', kind: 'general', party: null },
        }),
        'nonpartisan',
      );
      expect(school.petitionDue?.value).toBe(school.closesOn.value);
      expect(school.petitionOpens?.value).toBe('2026-08-25');
      expect(school.petitionOpens?.citation.citation).toBe('10 ILCS 5/10-4');
    });
  });

  it('returns statutory Article 22 canvass dates across consolidated local, county, and State Board offices', async () => {
    await eachZone(() => {
      const consolidated2025: ContestRef = { date: '2025-04-01', kind: 'general', party: null };
      for (const localOffice of [
        office({
          officeTypeId: 'school-board',
          jurisdictionKind: 'school_district',
          schedule: 'il_consolidated',
          trackSet: 'il_consolidated_nonpartisan',
        }),
        office({
          officeTypeId: 'township-board',
          jurisdictionKind: 'township',
          schedule: 'il_township',
          trackSet: 'il_township_caucus',
        }),
        office({
          officeTypeId: 'special-district-board',
          jurisdictionKind: 'special_district',
          schedule: 'il_consolidated',
          trackSet: 'il_consolidated_nonpartisan',
        }),
        office({
          officeTypeId: 'city-council',
          jurisdictionKind: 'city',
          schedule: 'il_consolidated_primary',
          trackSet: 'il_consolidated_partisan',
        }),
      ]) {
        const certified = ilRules.certificationDate({
          office: localOffice,
          contest: consolidated2025,
        });
        expect(certified?.value, localOffice.officeTypeId).toBe('2025-04-22');
        expect(certified?.citation.citation, localOffice.officeTypeId).toBe('10 ILCS 5/22-17');
      }

      const general2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
      const countyCert = ilRules.certificationDate({
        office: office({
          officeTypeId: 'county-clerk',
          jurisdictionKind: 'county',
          schedule: 'il_general',
          trackSet: 'il_established_party',
        }),
        contest: general2026,
      });
      expect(countyCert?.value).toBe('2026-11-24');
      expect(countyCert?.citation.citation).toBe('10 ILCS 5/22-1');

      const stateCert = ilRules.certificationDate({
        office: office({
          officeTypeId: 'state-house',
          jurisdictionKind: 'state',
          schedule: 'il_general',
          trackSet: 'il_established_party',
        }),
        contest: general2026,
      });
      expect(stateCert?.value).toBe('2026-12-04');
      expect(stateCert?.citation.citation).toBe('10 ILCS 5/22-7');
    });
  });

  it('schedules Rockford alderpersons concurrently in April 2029 and Grayville commissioners on April 6, 2027', () => {
    const rockford = office({
      templateKey: 'rockford-alderpersons',
      officeTypeId: 'city-council',
      jurisdictionKind: 'city',
      jurisdictionKey: 'census:102882',
      population: 148_655,
      schedule: 'il_consolidated',
      trackSet: 'il_consolidated_nonpartisan',
      termYears: 4,
      partisan: null,
      seats: 1,
      bodySize: 14,
    });
    expect(ilRules.contests({ office: rockford, year: 2027 })).toEqual([]);
    expect(ilRules.contests({ office: rockford, year: 2029 }).map((c) => c.date)).toEqual([
      '2029-04-03',
    ]);

    const grayville = office({
      templateKey: 'grayville-commissioners',
      officeTypeId: 'city-council',
      jurisdictionKind: 'city',
      jurisdictionKey: 'census:162682',
      population: 1_550,
      schedule: 'il_consolidated',
      trackSet: 'il_consolidated_nonpartisan',
      termYears: 4,
      partisan: null,
      seats: 4,
      bodySize: 4,
    });
    expect(ilRules.contests({ office: grayville, year: 2027 }).map((c) => c.date)).toEqual([
      '2027-04-06',
    ]);
    expect(ilRules.contests({ office: grayville, year: 2029 })).toEqual([]);
  });
});
