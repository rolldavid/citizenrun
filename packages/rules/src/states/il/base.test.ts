// Illinois's judicial retention and judicial contests, as the base module gives them: a retention
// question is a `retention` contest at the general election with the declaration of candidacy of
// Ill. Const. art. VI, sec. 12(d) as its incumbent track (D-942 O-E), and the courts family's
// fixtures reproduce the three published calendars.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { IL_COURTS_FIXTURES } from '../../__fixtures__/il/courts/index.ts';
import {
  RETENTION_CIRCUIT_JUDGE,
  RETENTION_SUPREME_JUSTICE,
} from '../../__fixtures__/il/courts/offices.ts';
import { JUDICIAL_OFFICES } from '../../__fixtures__/il/offices.ts';
import {
  checkCitesStatute,
  checkFallsWhereItFalls,
  checkMatchesCalendar,
  checkOfficialSource,
  checkThreeYearsAndRoll,
  checkValidFrom,
  checkZoneProof,
  fixtureOffice,
} from '../../testing/check-fixtures.ts';
import type {
  FallsWhereItFalls,
  RuleDeclaration,
  StateSuiteInput,
} from '../../testing/check-fixtures.ts';
import type { ContestRef } from '../../types.ts';
import { ilBaseRules } from './base.ts';

const DECLARATION_STATUTE = {
  citation: 'Ill. Const. art. VI, sec. 12(d)',
  sourceUrl: 'https://ilga.gov/commission/lrb/con6.htm',
  quote:
    '(d) Not less than six months before the general election preceding the expiration of his term of office, a Supreme, Appellate or Circuit Judge who has been elected to that office may file in the office of the Secretary of State a declaration of candidacy to succeed himself.',
  validFrom: '1971-07-01',
  validTo: null,
} as const;

const RETENTION_DECLARATION: FallsWhereItFalls = {
  fallsWhereItFalls: true,
  fields: ['closesOn'],
  on: { daysBeforeContest: 184 },
  statute: DECLARATION_STATUTE,
  reason:
    'Six months before the general election (the Tuesday from 2 to 8 November) is the same day of May, 184 days earlier and always a Sunday; the Constitution fixes it and the 2022, 2024 and 2026 calendars give it on that Sunday, unmoved',
};

const DECLARED = {
  id: 'il.il_court_retention.incumbent',
  trackSet: 'il_court_retention',
  track: 'incumbent',
  rolled: RETENTION_DECLARATION,
} as const satisfies RuleDeclaration;

const declaredRules: readonly RuleDeclaration[] = [DECLARED];

const suite: StateSuiteInput = {
  state: 'IL',
  rules: ilBaseRules,
  fixtures: IL_COURTS_FIXTURES,
  declaredRules,
  officialHosts: [
    'dekalbcountyclerkil.gov',
    'menardcountyil.gov',
    'peoriaelections.gov',
    'ilga.gov',
  ],
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

function refs(contests: readonly ContestRef[]): ContestRef[] {
  return contests.map(({ date, kind, party }) => ({ date, kind, party }));
}

describe('Illinois judicial retention and judicial contests', () => {
  it('the courts fixtures reproduce the published calendars', async () => {
    await eachZone(() => {
      expect(checkMatchesCalendar(suite)).toEqual([]);
      expect(checkCitesStatute(suite)).toEqual([]);
      expect(checkValidFrom(suite)).toEqual([]);
      expect(checkOfficialSource(suite)).toEqual([]);
      expect(checkThreeYearsAndRoll(suite)).toEqual([]);
      expect(checkFallsWhereItFalls(suite, DECLARED)).toEqual([]);
    });
    expect(await checkZoneProof(suite)).toEqual([]);
  });

  it('retention contests are retention', async () => {
    await eachZone(() => {
      for (const fixture of [RETENTION_CIRCUIT_JUDGE, RETENTION_SUPREME_JUSTICE]) {
        const judge = fixtureOffice('IL', fixture, fixture.templateKey);
        const contests = ilBaseRules.contests({ office: judge, year: 2026 });
        // The question is put at the general election of 3 November 2026, without party.
        expect(refs(contests)).toEqual([{ date: '2026-11-03', kind: 'retention', party: null }]);
        expect(contests[0]?.electsOutright).toBe(false);
        expect(contests[0]?.dateCitation.citation).toBe('10 ILCS 5/2A-1.1');
        const tracks = ilBaseRules.filingTracks({
          office: judge,
          contest: { date: '2026-11-03', kind: 'retention', party: null },
        });
        // The 2026 calendar's declaration: Sunday, 3 May 2026, with the Secretary of State.
        expect(tracks.map((t) => [t.track, t.opensOn, t.closesOn.value])).toEqual([
          ['incumbent', null, '2026-05-03'],
        ]);
        expect(tracks[0]?.whereToFile?.value).toBe('the Secretary of State');
        expect(tracks[0]?.closesOn.citation.citation).toBe('Ill. Const. art. VI, sec. 12(d)');
        // The canvass of the general election certifies the question.
        const certified = ilBaseRules.certificationDate({
          office: judge,
          contest: { date: '2026-11-03', kind: 'retention', party: null },
        });
        expect(certified).not.toBeNull();
      }
    });
  });

  it('no retention without an anchored year', async () => {
    await eachZone(() => {
      const judge = fixtureOffice('IL', RETENTION_CIRCUIT_JUDGE, 'retention');
      // No general election in an odd year, so no question.
      expect(ilBaseRules.contests({ office: judge, year: 2027 })).toEqual([]);
      // A judge with no stated term and no derived cycle has no year any source gives (D-923).
      const unanchored = { ...judge, termYears: null, derivedCycle: null };
      expect(ilBaseRules.contests({ office: unanchored, year: 2026 })).toEqual([]);
      expect(ilBaseRules.contests({ office: unanchored, year: 2028 })).toEqual([]);
    });
  });

  it('judicial contests follow their cycle', async () => {
    await eachZone(() => {
      const circuit = fixtureOffice('IL', JUDICIAL_OFFICES.circuitJudge, 'circuit');
      // A contested judgeship: the general primary and the general election of an even year.
      expect(refs(ilBaseRules.contests({ office: circuit, year: 2026 }))).toEqual([
        { date: '2026-03-17', kind: 'primary', party: 'democratic' },
        { date: '2026-03-17', kind: 'primary', party: 'republican' },
        { date: '2026-11-03', kind: 'general', party: null },
      ]);
      expect(ilBaseRules.contests({ office: circuit, year: 2027 })).toEqual([]);
      // With no stated term and no derived cycle, no year is anchored (D-923).
      const unanchored = { ...circuit, termYears: null, derivedCycle: null };
      expect(ilBaseRules.contests({ office: unanchored, year: 2026 })).toEqual([]);
      // A contested judgeship's general contest has no incumbent track.
      expect(
        ilBaseRules
          .filingTracks({
            office: circuit,
            contest: { date: '2026-11-03', kind: 'general', party: null },
          })
          .map((t) => t.track),
      ).not.toContain('incumbent');
    });
  });

  it('verified elected clerks and treasurers inherit the mayor or president cycle while doubtful and Cicero entries stay closed', () => {
    const baseMuni = {
      state: 'IL' as const,
      jurisdictionKind: 'city' as const,
      officeTypeId: 'city-officer',
      schedule: 'il_consolidated',
      trackSet: 'il_consolidated_nonpartisan',
      seats: 1,
      termYears: null,
      partisan: false,
      staggerGroup: null,
      population: 30_000,
      derivedCycle: null,
      countyGeoid: null,
      payAnnualCents: null,
    };

    // Danville city clerk (census:102859): mayor is 2027 in IL_MUNI_FIRST_YEAR -> clerk inherits 2027.
    const danvilleClerk = {
      ...baseMuni,
      jurisdictionKey: 'census:102859',
      templateKey: 'city-clerk',
    };
    expect(ilBaseRules.contests({ office: danvilleClerk, year: 2027 }).map((c) => c.date)).toEqual([
      '2027-04-06',
    ]);
    expect(ilBaseRules.contests({ office: danvilleClerk, year: 2029 })).toEqual([]);

    // Small-city treasurer (population <= 10,000) stays held under 65 ILCS 5/3.1-15-5 even when listed.
    const smallTreasurer = {
      ...baseMuni,
      jurisdictionKey: 'census:162667',
      templateKey: 'city-treasurer',
      population: 8_639,
    };
    expect(ilBaseRules.contests({ office: smallTreasurer, year: 2029 })).toEqual([]);

    // Appointed / unproven clerk (e.g. Rockford census:102882) does not inherit a cycle.
    const rockfordClerk = {
      ...baseMuni,
      jurisdictionKey: 'census:102882',
      templateKey: 'city-clerk',
      population: 147_486,
    };
    expect(ilBaseRules.contests({ office: rockfordClerk, year: 2027 })).toEqual([]);
    expect(ilBaseRules.contests({ office: rockfordClerk, year: 2029 })).toEqual([]);

    // Town of Cicero (census:162237) votes on the February primary day and must not get April dates.
    const ciceroClerk = {
      ...baseMuni,
      jurisdictionKey: 'census:162237',
      templateKey: 'town-clerk',
      population: 82_090,
    };
    expect(ilBaseRules.contests({ office: ciceroClerk, year: 2027 })).toEqual([]);
    expect(ilBaseRules.contests({ office: ciceroClerk, year: 2029 })).toEqual([]);

    // Dropped doubtful entries (Sterling clerk/treasurer, Roscoe village clerk) emit no contests.
    const sterlingClerk = {
      ...baseMuni,
      jurisdictionKey: 'census:125084',
      templateKey: 'city-clerk',
      population: 14_535,
    };
    expect(ilBaseRules.contests({ office: sterlingClerk, year: 2027 })).toEqual([]);
    expect(ilBaseRules.contests({ office: sterlingClerk, year: 2029 })).toEqual([]);
  });
});
