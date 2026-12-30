import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { SD_MUNICIPAL_FIXTURES } from '../../__fixtures__/sd/municipal/index.ts';
import {
  checkCitesStatute,
  checkCyclesPresent,
  checkMatchesCalendar,
  checkOfficialSource,
  checkPartyAndIndependent,
  checkThreeYearsAndRoll,
  checkValidFrom,
  checkZoneProof,
} from '../../testing/check-fixtures.ts';
import type {
  RuleDeclaration,
  StateSuiteInput,
  SuiteProblem,
} from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  SD_EVEN_YEAR_ORDINANCE_CITATION,
  SD_MUNI_MEETING,
  SD_MUNI_MUNICIPAL,
  SD_MUNI_NONPARTISAN,
  SD_MUNI_SIOUX_FALLS,
  SD_MUNI_TOWNSHIP_MEETING,
  municipalElectionOptions,
  sdMunicipalPart,
} from './municipal.ts';

const rules = partRulesForTest('SD', sdMunicipalPart);

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'sd.sd_muni_nonpartisan.nonpartisan',
    trackSet: SD_MUNI_NONPARTISAN,
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'Petitions close on the last Friday of February or the last Tuesday of March (to 2025), the Tuesday seventy days before a Tuesday election (first half of 2026), or the third Tuesday of March or August (from July 2026); no South Dakota or federal holiday falls on a Friday in late February or on a Tuesday in March or August',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'SD',
  rules,
  fixtures: SD_MUNICIPAL_FIXTURES,
  declaredRules,
  officialHosts: ['sdsos.gov', 'sdlegislature.gov', 'siouxfalls.gov', 'www.scstatehouse.gov'],
  // Municipal ballots carry no party designation (SDCL 9-13-21).
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

function office(overrides: Partial<OfficeRef>): OfficeRef {
  return {
    state: 'SD',
    templateKey: 'governing-body',
    officeTypeId: 'city-council',
    jurisdictionKind: 'city',
    countyGeoid: null,
    partisan: false,
    schedule: SD_MUNI_MUNICIPAL,
    trackSet: SD_MUNI_NONPARTISAN,
    staggerGroup: null,
    termYears: null,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
    ...overrides,
  };
}

const BODY = office({});
const SF_MAYOR = office({
  templateKey: 'sioux-falls-mayor',
  officeTypeId: 'mayor',
  schedule: SD_MUNI_SIOUX_FALLS,
  countyGeoid: '46099',
  termYears: 4,
  staggerGroup: 'A',
});
const SF_DISTRICT = office({
  templateKey: 'sioux-falls-council-districts',
  schedule: SD_MUNI_SIOUX_FALLS,
});
const TOWNSHIP_CLERK = office({
  templateKey: 'township-clerk',
  officeTypeId: 'township-officer',
  jurisdictionKind: 'township',
  schedule: SD_MUNI_TOWNSHIP_MEETING,
  trackSet: SD_MUNI_MEETING,
  partisan: null,
  termYears: 1,
});

function general(date: string): ContestRef {
  return { date, kind: 'general', party: null };
}

function papers(target: OfficeRef, date: string) {
  const [track] = rules.filingTracks({ office: target, contest: general(date) });
  return track === undefined
    ? null
    : {
        petitionOpens: track.petitionOpens?.value ?? null,
        closesOn: track.closesOn.value,
        closesTime: track.closesTime?.value ?? null,
        withdrawal: track.withdrawalDeadline?.value ?? null,
        citation: track.closesOn.citation.citation,
      };
}

describe('South Dakota municipal family', () => {
  const checks: readonly [string, (input: StateSuiteInput) => readonly SuiteProblem[]][] = [
    ['matches the official calendar', checkMatchesCalendar],
    ['cites its statute', checkCitesStatute],
    ['respects valid_from', checkValidFrom],
    ['three years per rule, one with a roll', checkThreeYearsAndRoll],
    ['the published 2024 and 2026 calendars are present', checkCyclesPresent],
    ['the source is official', checkOfficialSource],
    ['a party-primary and an independent filer per partisan office type', checkPartyAndIndependent],
  ];
  describe('fixtures reproduce the published calendars', () => {
    for (const [name, check] of checks) {
      it(name, async () => {
        await eachZone(() => {
          expect(check(suite)).toEqual([]);
        });
      });
    }
    it('zone-proof', async () => {
      expect(await checkZoneProof(suite)).toEqual([]);
    });
  });

  it('ids carry the family prefix', () => {
    const ids = [...sdMunicipalPart.schedules, ...sdMunicipalPart.trackSets];
    expect(ids).toEqual([
      'sd_muni_municipal',
      'sd_muni_sioux_falls',
      'sd_muni_township_meeting',
      'sd_muni_nonpartisan',
      'sd_muni_meeting',
    ]);
    // Each is named by an entry of data/templates/sd/municipal.yaml: the family's expansion test
    // (pipeline/stages/pilots/sd.municipal.test.ts) checks it, as this package reads no file.
    for (const id of ids) {
      expect(id.startsWith('sd_muni_'), id).toBe(true);
    }
    expect(sdMunicipalPart.family).toBe('municipal');
  });

  it('one track of each kind', () => {
    for (const fixture of SD_MUNICIPAL_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const target = office(fixtureCase.office);
        const kinds = rules
          .filingTracks({ office: target, contest: fixtureCase.contest })
          .map((t) => t.track);
        expect(kinds, fixtureCase.id).toEqual(['nonpartisan']);
      }
    }
  });

  it('no write-in, party-primary or independent track', () => {
    // SDCL 9-13-21: names appear with no designation but the office; no section provides a
    // write-in line for a municipal ballot.
    const seen = new Set<TrackKind>();
    for (const fixture of SD_MUNICIPAL_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        for (const t of rules.filingTracks({
          office: office(fixtureCase.office),
          contest: fixtureCase.contest,
        })) {
          seen.add(t.track);
        }
      }
    }
    expect([...seen]).toEqual(['nonpartisan']);
  });

  it('run plans pass the shared check', () => {
    expect(sdMunicipalPart.runPlanOfficeTypes).toEqual(['mayor', 'city-council']);
    for (const type of sdMunicipalPart.runPlanOfficeTypes) {
      const t = sdMunicipalPart.runPlan(type, 'nonpartisan', '2026-12-01');
      expect(t, type).not.toBeNull();
      if (t === null) {
        continue;
      }
      assertRunPlanTemplate(t, 'SD');
      expect(t.steps.map((s) => [s.id, s.anchor])).toEqual([
        ['check_eligibility', null],
        ['choose_ballot_line', null],
        ['collect_signatures', 'closes_on'],
        ['prepare_declaration', 'closes_on'],
        ['pay_filing_fee', 'closes_on'],
        ['file_paperwork', 'closes_on'],
        ['confirm_on_ballot', null],
      ]);
      expect(t.steps[2]?.note?.quote).toBe(
        'Upon verification, the filing of a nominating petition constitutes nomination.',
      );
      // No other track, and nothing before the text the note quotes.
      expect(sdMunicipalPart.runPlan(type, 'party_primary', '2026-12-01')).toBeNull();
      expect(sdMunicipalPart.runPlan(type, 'nonpartisan', '2025-12-31')).toBeNull();
    }
    expect(sdMunicipalPart.runPlan('township-officer', 'nonpartisan', '2026-12-01')).toBeNull();
  });

  it('the three texts of the filing deadline', () => {
    // Before 2026: 5 p.m. on the last Friday in February for the April election; the last Tuesday
    // in March, with no hour named, for the June election (SDCL 9-13-7 and 9-13-40 as they read).
    expect(papers(BODY, '2023-04-11')).toEqual({
      petitionOpens: '2023-01-27',
      closesOn: '2023-02-24',
      closesTime: '17:00',
      withdrawal: '2023-02-24',
      citation: 'SDCL 9-13-7',
    });
    expect(papers(BODY, '2023-06-06')).toEqual({
      petitionOpens: '2023-03-01',
      closesOn: '2023-03-28',
      closesTime: null,
      withdrawal: '2023-03-28',
      citation: 'SDCL 9-13-40',
    });
    // January to June 2026 (even year): the Tuesday seventy days before; SDCL 9-13-37 opens
    // petitions on January 1 for a June election in even-numbered years.
    expect(papers(BODY, '2026-06-02')).toEqual({
      petitionOpens: '2026-01-01',
      closesOn: '2026-03-24',
      closesTime: '17:00',
      withdrawal: '2026-03-24',
      citation: 'SDCL 9-13-7',
    });
    // From July 2026 (even year): the third Tuesday of August, withdrawal by the Thursday after
    // it (9-13-7.1); SDCL 9-13-37 opens petitions on June 1 for a November election in even years.
    expect(papers(BODY, '2026-11-03')).toEqual({
      petitionOpens: '2026-06-01',
      closesOn: '2026-08-18',
      closesTime: '17:00',
      withdrawal: '2026-08-20',
      citation: 'SDCL 9-13-7',
    });
    // 2028 (even year) options open on January 1 and June 1 (SDCL 9-13-37).
    expect(
      municipalElectionOptions(BODY, 2028).map((o) => [
        o.season,
        o.petitionOpens.value,
        o.petitionOpens.citation.citation,
      ]),
    ).toEqual([
      ['june', '2028-01-01', 'SDCL 9-13-37'],
      ['november', '2028-06-01', 'SDCL 9-13-37'],
    ]);
    // 2030's June election (even year): opens January 1, closes third Tuesday of March (19 March).
    expect(papers(BODY, '2030-06-04')?.petitionOpens).toBe('2030-01-01');
    expect(papers(BODY, '2030-06-04')?.closesOn).toBe('2030-03-19');
    expect(
      rules.filingTracks({ office: BODY, contest: general('2030-06-04') })[0]?.petitionDue?.value,
    ).toBe('2030-03-19');
  });

  it('a day no text names takes no papers', () => {
    // The third Tuesday of June 2025 (a joint school election under the old 9-13-1.2) and a
    // Tuesday in September 2027 are not dates of the texts this part reads.
    expect(papers(BODY, '2025-06-17')).toBeNull();
    expect(papers(BODY, '2027-09-14')).toBeNull();
    // A runoff takes no papers.
    expect(
      rules.filingTracks({
        office: SF_MAYOR,
        contest: { date: '2026-06-23', kind: 'general_runoff', party: null },
      }),
    ).toEqual([]);
  });

  it('Sioux Falls petitions name their signatures and the City Clerk', () => {
    const at = (target: OfficeRef, date: string) => {
      const [t] = rules.filingTracks({ office: target, contest: general(date) });
      return [t?.signatures?.value ?? null, t?.whereToFile?.value ?? null];
    };
    // Sioux Falls City Charter 6.01(c), as the 2026 handbook quotes it.
    expect(at(SF_MAYOR, '2026-06-02')).toEqual([
      { kind: 'fixed', count: 200 },
      'the Sioux Falls City Clerk',
    ]);
    expect(at(SF_DISTRICT, '2026-06-02')).toEqual([
      { kind: 'fixed', count: 50 },
      'the Sioux Falls City Clerk',
    ]);
    // Another municipality with unknown population: count turns on class and voter roll.
    expect(at(BODY, '2026-06-02')).toEqual([null, 'the municipal finance officer']);
    // Third-class municipalities (population <= 500 under SDCL 9-2-1) require 3 signatures (SDCL 9-13-9).
    expect(at(office({ population: 240 }), '2026-06-02')).toEqual([
      { kind: 'fixed', count: 3 },
      'the municipal finance officer',
    ]);
    expect(at(office({ population: 500 }), '2027-06-08')).toEqual([
      { kind: 'fixed', count: 3 },
      'the municipal finance officer',
    ]);
    // Second- and first-class municipalities (> 500) depend on voter roll counts.
    expect(at(office({ population: 501 }), '2027-06-08')).toEqual([
      null,
      'the municipal finance officer',
    ]);
    // Before the handbook's text, Sioux Falls files as any municipality does.
    expect(at(SF_MAYOR, '2025-04-08')).toEqual([null, 'the municipal finance officer']);
  });

  it("Sioux Falls's 2026 election and runoff", () => {
    const contestsOf = (year: number) =>
      rules.contests({ office: SF_MAYOR, year }).map((c) => [c.date, c.kind, c.party]);
    expect(contestsOf(2026)).toEqual([
      ['2026-06-02', 'general', null],
      ['2026-06-23', 'general_runoff', null],
    ]);
    // The handbook names no later year's month.
    expect(contestsOf(2028)).toEqual([]);
    expect(contestsOf(2025)).toEqual([]);
  });

  it('a municipality with no sourced election month has no contest', () => {
    for (const year of [2026, 2027, 2028]) {
      expect(rules.contests({ office: BODY, year })).toEqual([]);
    }
  });

  it('one-of-two-days municipal election options for 2027 exclude Sioux Falls', () => {
    const options = municipalElectionOptions(BODY, 2027);
    expect(
      options.map((o) => [
        o.season,
        o.electionDate,
        o.petitionOpens.value,
        o.closesOn.value,
        o.closesTime?.value ?? null,
        o.withdrawalDeadline.value,
        o.unopposedNoElection,
      ]),
    ).toEqual([
      ['june', '2027-06-08', '2027-02-08', '2027-03-16', '17:00', '2027-03-18', true],
      ['november', '2027-11-02', '2027-07-02', '2027-08-17', '17:00', '2027-08-19', true],
    ]);
    expect(options[0]?.choiceDeadlineNote).toContain('January 14');
    expect(options[0]?.choiceDeadlineNote).toContain('SDCL 9-13-1.3');
    expect(options[0]?.evenYearOptOutCitation).toEqual(SD_EVEN_YEAR_ORDINANCE_CITATION);
    // Municipalities that adopted an even-year-only ordinance under SDCL 9-13-1.3 have no 2027 vote.
    expect(municipalElectionOptions(BODY, 2027, { evenYearsOnly: true })).toEqual([]);
    // Even-year options (e.g. 2028) remain available even under an even-year-only ordinance.
    expect(
      municipalElectionOptions(BODY, 2028, { evenYearsOnly: true }).map((o) => o.electionDate),
    ).toEqual(['2028-06-06', '2028-11-07']);
    // Sioux Falls has its own schedule and is excluded from the general two-day option list.
    expect(municipalElectionOptions(SF_MAYOR, 2027)).toEqual([]);
    expect(municipalElectionOptions(TOWNSHIP_CLERK, 2027)).toEqual([]);
  });

  it('township officers are chosen at the meeting', () => {
    // SDCL 8-3-1 fixes the first Tuesday of March; no dated notice of a meeting is fixtured, so
    // no contest is given, and the officers file no papers.
    for (const year of [2025, 2026, 2027, 2028]) {
      expect(rules.contests({ office: TOWNSHIP_CLERK, year })).toEqual([]);
    }
    expect(rules.filingTracks({ office: TOWNSHIP_CLERK, contest: general('2027-03-02') })).toEqual(
      [],
    );
    expect(
      rules.certificationDate({ office: TOWNSHIP_CLERK, contest: general('2027-03-02') }),
    ).toBeNull();
  });

  it('the governing body canvasses within seven days', () => {
    const at = (kind: ContestRef['kind'], date: string) =>
      rules.certificationDate({ office: SF_MAYOR, contest: { date, kind, party: null } })?.value ??
      null;
    expect(at('general', '2026-06-02')).toBe('2026-06-09');
    expect(at('general_runoff', '2026-06-23')).toBe('2026-06-30');
    expect(at('primary', '2026-06-02')).toBeNull();
  });

  it('holidays come from the federal list in the family test', () => {
    const names = rules.holidays(2026).holidays.map((h) => h.date);
    expect(names).toContain('2026-02-16');
  });
});
