// Nebraska's composed module (D-950, D-951): every family's fixtures through the shared checker
// with the state's own holidays (Neb. Rev. Stat. 25-2221), the cases the family tests leave to the
// state test included. Every expected date is written by hand from the cited sections and the
// published calendars, never read from the module.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { NE_FIXTURES, NE_STATE_TEST_CASES } from '../__fixtures__/ne/index.ts';
import { BUTLER_COUNTY_CLERK, BUTLER_OFFICES } from '../__fixtures__/ne/counties/offices.ts';
import { DISTRICT_COURT_JUDGE, SUPREME_COURT_JUDGE } from '../__fixtures__/ne/courts/offices.ts';
import { FRIDAY } from '../dates.ts';
import { fixtureOffice, runStateRulesSuite } from '../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../testing/check-fixtures.ts';
import { partRulesForTest } from '../testing/part.ts';
import type { ContestRef, IsoDate, OfficeRef, TrackKind } from '../types.ts';
import { neRules } from './ne.ts';
import { neCountiesPart } from './ne/counties.ts';
import { NE_COURT_RETENTION, neCourtsPart } from './ne/courts.ts';
import { neHolidays } from './ne/holidays.ts';
import { neMunicipalPart } from './ne/municipal.ts';
import { nePartyPart } from './ne/party.ts';
import { neSchoolsPart } from './ne/schools.ts';
import { neSpecialDistrictsPart } from './ne/special-districts.ts';
import { neStatewidePart } from './ne/statewide.ts';
import { assertRunPlanTemplate } from './run-plan-table.ts';
import {
  PROBE_CYCLES,
  contestsByYear,
  fixtureDerivedCycle,
  fixtureRef,
  generalYears,
  withDerivedCycle,
} from '../testing/derived-cycle.ts';

const PARTS = [
  neStatewidePart,
  neCountiesPart,
  neMunicipalPart,
  neSchoolsPart,
  neSpecialDistrictsPart,
  neCourtsPart,
  nePartyPart,
] as const;

/** A published roll under 32-206(3): the unrolled date was a Saturday, a Sunday or a holiday. */
function rolled(trackSet: string, track: TrackKind, caseId: string, unrolled: IsoDate) {
  return {
    id: `ne.${trackSet}.${track}`,
    trackSet,
    track,
    rolled: { caseId, field: 'closesOn', unrolled, direction: 'next_business_day' },
  } as const satisfies RuleDeclaration;
}

/**
 * Incumbents file by July 15 (32-606(2)), a day whose weekday varies and that is no holiday of
 * 25-2221; it was a Friday, a Monday and a Wednesday in 2022, 2024 and 2026, and first falls on a
 * weekend in an election year after 2028 on Saturday 15 July 2034, moved by 32-206(3) to Monday 17
 * July.
 */
function generalOnlyIncumbent(trackSet: string): RuleDeclaration {
  return {
    id: `ne.${trackSet}.incumbent`,
    trackSet,
    track: 'incumbent',
    rolled: {
      published: false,
      fields: [{ field: 'closesOn', weekday: null }],
      direction: 'next_business_day',
      searchedYears: [2022, 2024, 2026],
      rollCase: { year: 2034, field: 'closesOn', unrolled: '2034-07-15', expected: '2034-07-17' },
      reason:
        'Incumbents file by July 15 (32-606(2)), a day whose weekday varies and that is no holiday; it was a Friday, a Monday and a Wednesday in 2022, 2024 and 2026, and first falls on a weekend in an election year after 2028 on Saturday 15 July 2034, moved by 32-206(3) to Monday 17 July',
    },
  };
}

/** The write-in affidavit before a general election only (32-615(1)). */
function generalWriteInNeverRolls(trackSet: string): RuleDeclaration {
  return {
    id: `ne.${trackSet}.write_in`,
    trackSet,
    track: 'write_in',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'The write-in affidavit is due the second Friday before the general election (32-615(1)), a Friday from 22 to 28 October, which no holiday of 25-2221 reaches',
    },
  };
}

/**
 * The union of the families' declarations, with the state's holidays: each write-in rule a family
 * test declared never to roll on the federal list is, where its cases reach the 2022 primary, the
 * published Arbor Day roll (29 April 2022, the last Friday in April, 25-2221; published Monday 2
 * May).
 */
const declaredRules: readonly RuleDeclaration[] = [
  // Statewide (32-606(1), 32-615(1), 32-617(1), 32-206(3)).
  rolled('ne_partisan', 'incumbent', 'ne-2026-primary-governor-incumbent', '2026-02-15'),
  rolled('ne_partisan', 'party_primary', 'ne-2026-primary-governor-others', '2026-03-01'),
  rolled('ne_partisan', 'write_in', 'ne-2022-primary-governor-write-in', '2022-04-29'),
  rolled('ne_partisan', 'independent', 'ne-2024-general-commissioner-petition', '2024-09-01'),
  rolled('ne_nonpartisan', 'incumbent', 'ne-2026-primary-legislature-incumbent', '2026-02-15'),
  rolled('ne_nonpartisan', 'nonpartisan', 'ne-2026-primary-legislature-others', '2026-03-01'),
  rolled('ne_nonpartisan', 'write_in', 'ne-2022-primary-legislature-write-in', '2022-04-29'),
  rolled('ne_nonpartisan', 'independent', 'ne-2024-general-legislature-petition', '2024-09-01'),
  // Counties.
  rolled('ne_county_partisan', 'incumbent', 'ne-2026-primary-county-clerk', '2026-02-15'),
  rolled('ne_county_partisan', 'party_primary', 'ne-2026-primary-county-clerk', '2026-03-01'),
  rolled('ne_county_partisan', 'independent', 'ne-2024-general-county-clerk', '2024-09-01'),
  rolled('ne_county_partisan', 'write_in', 'ne-2022-primary-write-in', '2022-04-29'),
  generalOnlyIncumbent('ne_county_nonpartisan'),
  rolled('ne_county_nonpartisan', 'nonpartisan', 'ne-2026-general-county-weed-board', '2026-08-01'),
  generalWriteInNeverRolls('ne_county_nonpartisan'),
  // Municipal.
  rolled('ne_muni_city_filing', 'incumbent', 'ne-2026-city-incumbent-mayor', '2026-02-15'),
  rolled('ne_muni_city_filing', 'nonpartisan', 'ne-2026-city-nonpartisan-mayor', '2026-03-01'),
  {
    id: 'ne.ne_muni_city_filing.write_in',
    trackSet: 'ne_muni_city_filing',
    track: 'write_in',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'Before the general the write-in affidavit is due the second Friday before the election (32-615(1)), a Friday from 22 to 28 October, which no holiday of 25-2221 reaches',
    },
  },
  {
    // The 2032 primary is the first Tuesday after the second Monday in May (32-401): May 11. The
    // second Friday before it is April 30, 2032, the last Friday in April, Arbor Day (25-2221), and
    // 32-206(3) moves it to Monday May 3. In 2030 the primary is May 14 and the day May 3, a
    // business day. The 2022 calendar was searched; its primary row came before Laws 2022, LB843,
    // so the rule's primaries are 2024 and 2026 only (D-888).
    id: 'ne.ne_muni_city_filing.write_in.primary',
    trackSet: 'ne_muni_city_filing',
    track: 'write_in',
    years: {
      newRegime: true,
      since: '2022-07-21',
      statute: {
        citation: 'Neb. Rev. Stat. 32-615(1)',
        sourceUrl: 'https://nebraskalegislature.gov/laws/statutes.php?statute=32-615',
        quote:
          'any candidate engaged in or pursuing a write-in campaign shall file a notarized affidavit of his or her intent together with the receipt for any filing fee with the filing officer as provided in section 32-608 no earlier than January 5 and no later than the second Friday prior to the election.',
        validFrom: '2022-07-21',
        validTo: null,
      },
      fields: ['closesOn'],
      reason:
        'The write-in affidavit section as Laws 2022, LB843 left it first served the 2024 primary; the 2022 primary came before it took effect',
    },
    rolled: {
      published: false,
      contestKinds: ['primary'],
      fields: [{ field: 'closesOn', weekday: FRIDAY }],
      direction: 'next_business_day',
      searchedYears: [2022, 2024, 2026],
      rollCase: { year: 2032, field: 'closesOn', unrolled: '2032-04-30', expected: '2032-05-03' },
      reason:
        'The primary write-in affidavit is due the second Friday before the primary (32-615(1)), a Friday from 28 April to 4 May that Arbor Day, the last Friday in April (25-2221), first reaches after 2028 on 30 April 2032; the 2022, 2024 and 2026 calendars show it unmoved',
    },
  },
  generalOnlyIncumbent('ne_muni_general_filing'),
  rolled(
    'ne_muni_general_filing',
    'nonpartisan',
    'ne-2026-general-nonpartisan-village',
    '2026-08-01',
  ),
  generalWriteInNeverRolls('ne_muni_general_filing'),
  // Schools.
  rolled('ne_school_nonpartisan', 'incumbent', 'ne-2026-primary-schoolBoard', '2026-02-15'),
  rolled('ne_school_nonpartisan', 'nonpartisan', 'ne-2026-primary-schoolBoard', '2026-03-01'),
  rolled('ne_school_nonpartisan', 'independent', 'ne-2024-general-schoolBoard', '2024-09-01'),
  rolled('ne_school_nonpartisan', 'write_in', 'ne-2022-primary-schoolBoard-write-in', '2022-04-29'),
  rolled('ne_school_state_nonpartisan', 'incumbent', 'ne-2026-primary-regent', '2026-02-15'),
  rolled('ne_school_state_nonpartisan', 'nonpartisan', 'ne-2026-primary-regent', '2026-03-01'),
  rolled('ne_school_state_nonpartisan', 'independent', 'ne-2024-general-stateBoard', '2024-09-01'),
  rolled(
    'ne_school_state_nonpartisan',
    'write_in',
    'ne-2022-primary-stateBoard-write-in',
    '2022-04-29',
  ),
  generalOnlyIncumbent('ne_school_general_filing'),
  rolled('ne_school_general_filing', 'nonpartisan', 'ne-2026-general-esuBoard', '2026-08-01'),
  generalWriteInNeverRolls('ne_school_general_filing'),
  // Special districts.
  rolled(
    'ne_district_nonpartisan',
    'incumbent',
    'ne-2026-primary-hospitalDistrictDirectors',
    '2026-02-15',
  ),
  rolled(
    'ne_district_nonpartisan',
    'nonpartisan',
    'ne-2026-primary-hospitalDistrictDirectors',
    '2026-03-01',
  ),
  rolled(
    'ne_district_nonpartisan',
    'write_in',
    'ne-2022-primary-write-in-hospitalDistrictDirectors',
    '2022-04-29',
  ),
  // Courts: 24-814's August 1 was a Saturday in 2026.
  rolled(
    'ne_court_retention',
    'incumbent',
    'ne-2026-supreme-court-retention-request',
    '2026-08-01',
  ),
];

/** The partisan office types: the statewide executive offices and the county offices. */
const PARTISAN_TYPES = [
  ...new Set([
    'governor',
    'secretary-of-state',
    'attorney-general',
    'state-treasurer',
    'statewide-executive-other',
    'utility-commission',
    ...BUTLER_OFFICES.map((office) => office.officeTypeId),
  ]),
];

runStateRulesSuite({
  state: 'NE',
  rules: neRules,
  fixtures: NE_FIXTURES,
  declaredRules,
  officialHosts: ['sos.nebraska.gov', 'nebraskalegislature.gov'],
  partisanOfficeTypes: PARTISAN_TYPES,
  partyPrimaryExempt: false,
});

function caseById(id: string) {
  const found = NE_FIXTURES.flatMap((fixture) => fixture.cases).find((c) => c.id === id);
  if (found === undefined) {
    throw new Error(`no fixture case ${id}`);
  }
  return found;
}

const clerk: OfficeRef = fixtureOffice('NE', BUTLER_COUNTY_CLERK, 'butler clerk');
const PRIMARY_2026: ContestRef = { date: '2026-05-12', kind: 'primary', party: 'republican' };

describe('Nebraska composed rules', () => {
  it('the module composes every family part with the state holidays', () => {
    expect(neRules.state).toBe('NE');
    expect(neRules.schedules).toEqual(PARTS.flatMap((part) => part.schedules));
    expect(neRules.trackSets).toEqual(PARTS.flatMap((part) => part.trackSets));
    expect(neRules.holidays(2026)).toEqual(neHolidays(2026));
  });

  it("the state's holidays move the cases the families left", async () => {
    // 32-615(1): the second Friday before the 10 May 2022 primary was Friday 29 April, Arbor Day
    // (25-2221); the 2022 calendar publishes Monday 2 May for every write-in affidavit.
    expect([...NE_STATE_TEST_CASES].sort()).toEqual([
      'ne-2022-primary-schoolBoard-write-in',
      'ne-2022-primary-stateBoard-write-in',
      'ne-2022-primary-write-in',
      'ne-2022-primary-write-in-hospitalDistrictDirectors',
    ]);
    await eachZone(() => {
      for (const id of NE_STATE_TEST_CASES) {
        const fixtureCase = caseById(id);
        const office = fixtureOffice('NE', fixtureCase.office, id);
        const writeIn = (rules: typeof neRules) =>
          rules
            .filingTracks({ office, contest: fixtureCase.contest })
            .find((track) => track.track === 'write_in')?.closesOn.value;
        expect(writeIn(neRules), id).toBe('2022-05-02');
        const part = PARTS.find((p) => p.trackSets.includes(fixtureCase.office.trackSet));
        if (part === undefined) {
          throw new Error(`no part answers ${fixtureCase.office.trackSet}`);
        }
        // The same part on the federal list leaves the day where it falls.
        expect(writeIn(partRulesForTest('NE', part)), id).toBe('2022-04-29');
      }
    });
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      let checked = 0;
      for (const fixture of NE_FIXTURES) {
        for (const fixtureCase of fixture.cases) {
          const kinds = neRules
            .filingTracks({
              office: fixtureOffice('NE', fixtureCase.office, fixtureCase.id),
              contest: fixtureCase.contest,
            })
            .map((track) => track.track);
          expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
          checked += 1;
        }
        for (const contest of fixture.contests) {
          const office = fixtureOffice('NE', contest.office, contest.id);
          const year = Number(contest.expect[0]?.date.slice(0, 4) ?? '2026');
          for (const out of neRules.contests({ office, year })) {
            const kinds = neRules
              .filingTracks({
                office,
                contest: { date: out.date, kind: out.kind, party: out.party },
              })
              .map((track) => track.track);
            expect(new Set(kinds).size, contest.id).toBe(kinds.length);
          }
        }
      }
      expect(checked).toBeGreaterThan(100);
    });
  });

  it('incumbents and others have separate deadlines', async () => {
    await eachZone(() => {
      // 32-606(1): incumbents by February 15 and others by March 1; 15 February 2026 was a Sunday
      // and the 16th President's Day, 1 March a Sunday (32-206(3)). The 2026 calendar: filing
      // opened January 5, incumbents by February 17, others by March 2.
      // The write-in affidavit closes the second Friday before May 12 (32-615(1)): May 1.
      const tracks = neRules.filingTracks({ office: clerk, contest: PRIMARY_2026 });
      expect(tracks.map((t) => [t.track, t.closesOn.value])).toEqual([
        ['incumbent', '2026-02-17'],
        ['party_primary', '2026-03-02'],
        ['write_in', '2026-05-01'],
      ]);
      expect(tracks.slice(0, 2).map((t) => t.opensOn?.value)).toEqual(['2026-01-05', '2026-01-05']);
      expect(neRules.holidays(2026).holidays.map((h) => h.date)).toContain('2026-02-16');
      const primary2024: ContestRef = { date: '2024-05-14', kind: 'primary', party: 'democratic' };
      const closing2024 = neRules
        .filingTracks({ office: clerk, contest: primary2024 })
        .map((t) => [t.track, t.closesOn.value]);
      expect(closing2024.slice(0, 2)).toEqual([
        ['incumbent', '2024-02-15'],
        ['party_primary', '2024-03-01'],
      ]);
    });
  });

  it('retention has no candidate paper but the request', async () => {
    await eachZone(() => {
      // 24-814: a judge who wishes to be retained files by August 1; 2026's fell on a Saturday.
      // The question is a retention contest (O-E).
      const judge = fixtureOffice('NE', SUPREME_COURT_JUDGE, 'judge');
      const retention: ContestRef = { date: '2026-11-03', kind: 'retention', party: null };
      expect(
        neRules
          .filingTracks({ office: judge, contest: retention })
          .map((t) => [t.track, t.closesOn.value]),
      ).toEqual([['incumbent', '2026-08-03']]);
    });
  });

  it('holidays carry citations', async () => {
    await eachZone(() => {
      const holidays = neRules.holidays(2026).holidays;
      expect(holidays.length).toBeGreaterThan(0);
      for (const holiday of holidays) {
        expect(holiday.citation.citation.length, holiday.name).toBeGreaterThan(0);
        expect(holiday.citation.quote.length, holiday.name).toBeGreaterThan(0);
      }
      // 25-2221: Arbor Day, the last Friday in April.
      expect(neRules.holidays(2022).holidays.map((h) => h.date)).toContain('2022-04-29');
      // A roll early in 2022 reads 2021's list, which had no Juneteenth (Laws 2022, LB29): June 19,
      // 2021 was a Saturday, so it would have been observed Friday June 18.
      const list2021 = neRules.holidays(2021).holidays;
      expect(list2021.map((h) => h.date)).toContain('2021-12-24');
      expect(list2021.map((h) => h.date)).not.toContain('2021-06-18');
      expect(neRules.holidays(2022).holidays.map((h) => h.date)).toContain('2022-06-20');
    });
  });

  it('every run plan passes the shared check', async () => {
    await eachZone(() => {
      const tracks: readonly (TrackKind | null)[] = [
        'party_primary',
        'incumbent',
        'independent',
        'nonpartisan',
        'write_in',
        null,
      ];
      let templates = 0;
      for (const part of PARTS) {
        const alone = partRulesForTest('NE', part, neHolidays);
        for (const officeTypeId of part.runPlanOfficeTypes) {
          for (const track of tracks) {
            const template = neRules.runPlan(officeTypeId, track, '2026-02-01');
            expect(template, `${officeTypeId} ${String(track)}`).toEqual(
              alone.runPlan(officeTypeId, track, '2026-02-01'),
            );
            if (template !== null) {
              assertRunPlanTemplate(template, 'NE');
              templates += 1;
            }
          }
        }
      }
      expect(templates).toBeGreaterThan(0);
      expect(neRules.runPlan('mayor', 'party_primary', '2026-02-01')).toBeNull();
    });
  });

  it('run plan for an incumbent filer and for a non-incumbent filer', async () => {
    await eachZone(() => {
      for (const track of ['incumbent', 'party_primary'] as const) {
        const template = neRules.runPlan('county-clerk', track, '2026-02-01');
        if (template === null) {
          throw new Error(`no ${track} run plan for county-clerk`);
        }
        assertRunPlanTemplate(template, 'NE');
        expect(template.steps.map((s) => [s.id, s.anchor])).toEqual([
          ['check_eligibility', null],
          ['choose_ballot_line', null],
          ['collect_signatures', 'petition_due'],
          ['prepare_declaration', 'closes_on'],
          ['register_committee', null],
          ['pay_filing_fee', 'closes_on'],
          ['file_paperwork', 'closes_on'],
          ['confirm_on_ballot', null],
        ]);
      }
    });
  });

  it('no computed 2028 date in a fixture', () => {
    for (const fixture of NE_FIXTURES) {
      expect(JSON.stringify(fixture)).not.toMatch(/2027-12-|2028-0[1-3]-/);
    }
  });
});

describe('result-derived cycles (D-942)', () => {
  it('a derived cycle gives contests when no cited cycle does, and a cited cycle wins', async () => {
    await eachZone(() => {
      const uncited = fixtureRef('NE', {
        templateKey: 'public-service-commissioner-district-9',
        officeTypeId: 'utility-commission',
        jurisdictionKind: 'state',
        partisan: true,
        schedule: 'ne_public_service_commission',
        trackSet: 'ne_partisan',
        termYears: 6,
      });
      const derived = withDerivedCycle(uncited, fixtureDerivedCycle(2024, 4));
      expect(generalYears(neRules, uncited, [2026, 2028])).toEqual([]);
      expect(generalYears(neRules, derived, [2026, 2028])).toEqual([2028]);
      // The general's date cites the schedule's own day, never the result.
      for (const contest of neRules.contests({ office: derived, year: 2028 })) {
        expect(contest.dateCitation.sourceUrl).not.toBe(derived.derivedCycle?.citation.sourceUrl);
      }
      const cited = fixtureRef('NE', {
        templateKey: 'public-service-commissioner-district-1',
        officeTypeId: 'utility-commission',
        jurisdictionKind: 'state',
        partisan: true,
        schedule: 'ne_public_service_commission',
        trackSet: 'ne_partisan',
        termYears: 6,
      });
      const years = [2026, 2028, 2030];
      expect(generalYears(neRules, cited, years).length).toBeGreaterThan(0);
      for (const cycle of PROBE_CYCLES) {
        expect(contestsByYear(neRules, withDerivedCycle(cited, cycle), years)).toEqual(
          contestsByYear(neRules, cited, years),
        );
      }
    });
  });
});

describe('result-derived cycles in the other uncited branches (D-942)', () => {
  it('a regent district with no cited years is elected in its derived cycle', async () => {
    await eachZone(() => {
      const office = fixtureRef('NE', {
        templateKey: 'fixture-regent-district',
        officeTypeId: 'state-education-board',
        jurisdictionKind: 'state',
        schedule: 'ne_school_regent',
        trackSet: 'ne_school_state_nonpartisan',
        termYears: 6,
      });
      const derived = withDerivedCycle(office, fixtureDerivedCycle(2024, 4));
      expect(generalYears(neRules, office, [2026, 2028])).toEqual([]);
      expect(generalYears(neRules, derived, [2026, 2028])).toEqual([2028]);
    });
  });
});

// The courts part as the statute pass left it (D-942, D-950), through the registered composition:
// every judge is retained by a yes-or-no question on the general election of an even year (Neb.
// Const. art. V, sec. 21; Neb. Rev. Stat. 24-815, 32-403), whose one paper is the sitting judge's
// request by August 1 (24-814(1)), moved off a weekend or holiday (32-206(3)).
describe('Nebraska courts through the composed module, statute pass', () => {
  const judges = [
    fixtureOffice('NE', SUPREME_COURT_JUDGE, 'supreme court judge'),
    fixtureOffice('NE', DISTRICT_COURT_JUDGE, 'district court judge'),
  ];

  it("the composition exports the courts part's id", () => {
    expect(neRules.schedules).toContain(NE_COURT_RETENTION);
    expect(neRules.trackSets).toContain(NE_COURT_RETENTION);
  });

  it('retention contests are retention', async () => {
    await eachZone(() => {
      // The general elections of 8 November 2022, 5 November 2024 and 3 November 2026 (32-403); the
      // request was due Monday 1 August 2022, Thursday 1 August 2024 and, 1 August 2026 being a
      // Saturday, Monday 3 August 2026.
      const anchored: [number, string, string][] = [
        [2022, '2022-11-08', '2022-08-01'],
        [2024, '2024-11-05', '2024-08-01'],
        [2026, '2026-11-03', '2026-08-03'],
      ];
      for (const judge of judges) {
        for (const [year, date, due] of anchored) {
          const contests = neRules.contests({ office: judge, year });
          expect(
            contests.map((c) => [c.date, c.kind, c.party, c.electsOutright]),
            `${judge.templateKey} ${String(year)}`,
          ).toEqual([[date, 'retention', null, false]]);
          expect(
            neRules
              .filingTracks({ office: judge, contest: { date, kind: 'retention', party: null } })
              .map((t) => [t.track, t.closesOn.value, t.whereToFile?.value]),
          ).toEqual([['incumbent', due, 'the Secretary of State']]);
        }
      }
    });
  });

  it('no retention without an anchored year', () => {
    // No statewide general is held in an odd year (32-403), so no retention question.
    for (const judge of judges) {
      for (const year of [2023, 2025, 2027]) {
        expect(neRules.contests({ office: judge, year }), String(year)).toEqual([]);
      }
    }
  });

  it('a general contest of a judge takes no paper', () => {
    // A judge is never on a contested general (art. V, sec. 21): only the retention question files.
    const general: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
    for (const judge of judges) {
      expect(neRules.filingTracks({ office: judge, contest: general })).toEqual([]);
    }
  });
});
