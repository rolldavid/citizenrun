import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { AZ_MUNICIPAL_FIXTURES } from '../../__fixtures__/az/municipal/index.ts';
import {
  checkCitesStatute,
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
  AZ_MUNI_CHARTER,
  AZ_MUNI_EVEN,
  AZ_MUNI_EVEN_MAJORITY,
  AZ_MUNI_LOCAL,
  AZ_MUNI_NONPARTISAN,
  AZ_MUNI_PRESIDENTIAL_MAJORITY,
  AZ_MUNI_UNANCHORED,
  azMunicipalPart,
} from './municipal.ts';

const rules = partRulesForTest('AZ', azMunicipalPart);

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'az.az_muni_nonpartisan.nonpartisan',
    trackSet: AZ_MUNI_NONPARTISAN,
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'A.R.S. 16-311(B): the last day is the 120th day before the Tuesday first election, always a Monday; the first election is the first Tuesday in August (2020 to 2025), July 30 (2024) or the second to last Tuesday in July (from 2026), so the Monday falls from March 20 to April 9, where no Arizona holiday (1-301) and no federal holiday falls',
    },
  },
  {
    id: 'az.az_muni_nonpartisan.write_in',
    trackSet: AZ_MUNI_NONPARTISAN,
    track: 'write_in',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'A.R.S. 16-312(B): the 40th day before a Tuesday election is a Thursday (to 25 September 2025) and the 60th a Friday (from 26 September 2025); for a July or August first election they fall from May 19 to June 28, for a November general from September 3 to 29, and no Arizona holiday (1-301) or federal holiday falls on a Thursday or Friday there',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'AZ',
  rules,
  fixtures: AZ_MUNICIPAL_FIXTURES,
  declaredRules,
  officialHosts: ['azleg.gov', 'greenlee.az.gov', 'maranaaz.gov', 'scottsdaleaz.gov'],
  // A.R.S. 9-821.01(B) keeps the source of a candidacy off every city and town ballot; Tucson's
  // charter elections are a local exception with no contest here (D-330).
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

function office(overrides: Partial<OfficeRef>): OfficeRef {
  return {
    state: 'AZ',
    templateKey: 'town-council-seven',
    officeTypeId: 'city-council',
    jurisdictionKind: 'city',
    countyGeoid: null,
    partisan: false,
    schedule: AZ_MUNI_EVEN,
    trackSet: AZ_MUNI_NONPARTISAN,
    staggerGroup: null,
    termYears: 2,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
    ...overrides,
  };
}

const TOWN_COUNCIL = office({});
const SCOTTSDALE_COUNCIL = office({
  templateKey: 'scottsdale-council',
  schedule: AZ_MUNI_EVEN_MAJORITY,
  termYears: 4,
});
const SCOTTSDALE_MAYOR = office({
  templateKey: 'scottsdale-mayor',
  officeTypeId: 'mayor',
  schedule: AZ_MUNI_PRESIDENTIAL_MAJORITY,
  termYears: 4,
});
const MESA_MAYOR = office({
  templateKey: 'mesa-mayor',
  officeTypeId: 'mayor',
  schedule: AZ_MUNI_UNANCHORED,
  termYears: null,
});
const PHOENIX_MAYOR = office({
  templateKey: 'phoenix-mayor',
  officeTypeId: 'mayor',
  schedule: AZ_MUNI_LOCAL,
  trackSet: AZ_MUNI_CHARTER,
  termYears: 4,
});

function contestsOf(target: OfficeRef, year: number) {
  return rules.contests({ office: target, year }).map((c) => [c.date, c.kind, c.party]);
}

function primary(date: string): ContestRef {
  return { date, kind: 'primary', party: null };
}

function general(date: string): ContestRef {
  return { date, kind: 'general', party: null };
}

function trackOf(target: OfficeRef, contest: ContestRef, kind: TrackKind) {
  const found = rules.filingTracks({ office: target, contest }).find((t) => t.track === kind);
  if (found === undefined) {
    throw new Error(`no ${kind} track for ${contest.date}`);
  }
  return found;
}

describe('Arizona municipal family', () => {
  const checks: readonly [string, (input: StateSuiteInput) => readonly SuiteProblem[]][] = [
    ['matches the official calendar', checkMatchesCalendar],
    ['cites its statute', checkCitesStatute],
    ['respects valid_from', checkValidFrom],
    ['three years per rule, one with a roll', checkThreeYearsAndRoll],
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
    const ids = [...azMunicipalPart.schedules, ...azMunicipalPart.trackSets];
    expect(ids).toEqual([
      'az_muni_even',
      'az_muni_even_majority',
      'az_muni_presidential_majority',
      'az_muni_unanchored',
      'az_muni_local',
      'az_muni_nonpartisan',
      'az_muni_charter',
    ]);
    for (const id of ids) {
      expect(id.startsWith('az_muni_'), id).toBe(true);
    }
    expect(azMunicipalPart.family).toBe('municipal');
  });

  it('one track of each kind', () => {
    for (const fixture of AZ_MUNICIPAL_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const kinds = rules
          .filingTracks({ office: office(fixtureCase.office), contest: fixtureCase.contest })
          .map((t) => t.track);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
      }
    }
    // The nomination paper and the write-in paper belong to the first election; the general takes
    // write-in papers only.
    const kinds = (contest: ContestRef) =>
      rules.filingTracks({ office: TOWN_COUNCIL, contest }).map((t) => t.track);
    expect(kinds(primary('2028-07-18'))).toEqual(['nonpartisan', 'write_in']);
    expect(kinds(general('2028-11-07'))).toEqual(['write_in']);
    expect(rules.filingTracks({ office: PHOENIX_MAYOR, contest: general('2028-11-07') })).toEqual(
      [],
    );
  });

  it('one-time primary dates are versions', () => {
    // 2022: the first Tuesday in August (16-204(E)(1), Laws 2019, ch. 246); 2024: July 30 (Laws
    // 2024, ch. 1, § 20); 2026 on: the second to last Tuesday in July (Laws 2026, ch. 1).
    expect(contestsOf(TOWN_COUNCIL, 2022)).toEqual([
      ['2022-08-02', 'primary', null],
      ['2022-11-08', 'general', null],
    ]);
    expect(contestsOf(TOWN_COUNCIL, 2024)).toEqual([
      ['2024-07-30', 'primary', null],
      ['2024-11-05', 'general', null],
    ]);
    expect(contestsOf(TOWN_COUNCIL, 2026)).toEqual([
      ['2026-07-21', 'primary', null],
      ['2026-11-03', 'general', null],
    ]);
    // 2028: July's last Tuesday is the 25th, so the 18th; 2030: the last is the 30th, so the 23rd.
    expect(contestsOf(TOWN_COUNCIL, 2028)[0]).toEqual(['2028-07-18', 'primary', null]);
    expect(contestsOf(TOWN_COUNCIL, 2030)[0]).toEqual(['2030-07-23', 'primary', null]);
    const cited = (year: number) =>
      rules.contests({ office: TOWN_COUNCIL, year }).map((c) => c.dateCitation.citation);
    expect(cited(2022)).toEqual([
      'A.R.S. § 16-204(E)(1) (Laws 2019, ch. 246)',
      'A.R.S. § 16-204(E)(2)',
    ]);
    expect(cited(2024)).toEqual(['Laws 2024, ch. 1, § 20', 'A.R.S. § 16-204(E)(2)']);
    expect(cited(2026)).toEqual(['A.R.S. § 16-204(E)(1)', 'A.R.S. § 16-204(E)(2)']);
    // Candidate elections are held only in even years (16-204(E)); no version before 2020 was read.
    expect(contestsOf(TOWN_COUNCIL, 2027)).toEqual([]);
    expect(contestsOf(TOWN_COUNCIL, 2018)).toEqual([]);
  });

  it('the window is 150 to 120 days before the first election', () => {
    // 2024 (primary July 30): 30 days before is June 30, 60 May 31, 90 May 1, 120 Monday April 1
    // and 150 Saturday March 2. 2026 (July 21): June 21, May 22, April 22, Monday March 23 and
    // Saturday February 21.
    const window = (date: string) => {
      const track = trackOf(TOWN_COUNCIL, primary(date), 'nonpartisan');
      return [track.opensOn?.value, track.closesOn.value, track.closesTime?.value];
    };
    expect(window('2024-07-30')).toEqual(['2024-03-02', '2024-04-01', '17:00']);
    expect(window('2026-07-21')).toEqual(['2026-02-21', '2026-03-23', '17:00']);
    const track = trackOf(TOWN_COUNCIL, primary('2026-07-21'), 'nonpartisan');
    expect(track.closesOn.citation.citation).toBe('A.R.S. § 16-311(B)');
    expect(track.petitionDue?.value).toBe('2026-03-23');
    expect(track.petitionDue?.citation.citation).toBe('A.R.S. § 16-314(A)');
    expect(track.whereToFile?.value).toBe('the city or town clerk');
    expect(track.fee?.value).toEqual({ kind: 'none' });
    expect(track.fee?.citation.citation).toBe('Ariz. Const. art. VII, § 14');
    expect(track.signatures).toBeNull();
  });

  it('the write-in nomination paper', () => {
    const writeIn = (contest: ContestRef) => {
      const track = trackOf(TOWN_COUNCIL, contest, 'write_in');
      return [track.opensOn?.value ?? null, track.closesOn.value, track.closesTime?.value];
    };
    // To 25 September 2025: the 40th day before (2024: June 20, September 26), no first day.
    expect(writeIn(primary('2024-07-30'))).toEqual([null, '2024-06-20', '17:00']);
    expect(writeIn(general('2024-11-05'))).toEqual([null, '2024-09-26', '17:00']);
    // From 26 September 2025 (Laws 2025, ch. 18): the 150th to the 60th day before (2026: Saturday
    // February 21 to Friday May 22; Saturday June 6 to Friday September 4).
    expect(writeIn(primary('2026-07-21'))).toEqual(['2026-02-21', '2026-05-22', '17:00']);
    expect(writeIn(general('2026-11-03'))).toEqual(['2026-06-06', '2026-09-04', '17:00']);
    expect(
      trackOf(TOWN_COUNCIL, general('2026-11-03'), 'write_in').closesOn.citation.citation,
    ).toBe('A.R.S. § 16-312(B)');
  });

  it('a majority at the primary elects only where the unit says so', () => {
    const outright = (target: OfficeRef, year: number) =>
      rules.contests({ office: target, year }).map((c) => [c.kind, c.electsOutright]);
    expect(outright(TOWN_COUNCIL, 2026)).toEqual([
      ['primary', false],
      ['general', false],
    ]);
    expect(outright(SCOTTSDALE_COUNCIL, 2026)).toEqual([
      ['primary', true],
      ['general', false],
    ]);
  });

  it("Scottsdale's mayor is elected in the years divisible by four", () => {
    // The handbook: the Mayor is up in 2028; four-year terms.
    expect(contestsOf(SCOTTSDALE_MAYOR, 2026)).toEqual([]);
    expect(contestsOf(SCOTTSDALE_MAYOR, 2028)).toEqual([
      ['2028-07-18', 'primary', null],
      ['2028-11-07', 'general', null],
    ]);
  });

  it('an office with no cited cycle has no contest', () => {
    for (const year of [2024, 2026, 2028]) {
      expect(contestsOf(MESA_MAYOR, year)).toEqual([]);
      expect(contestsOf(PHOENIX_MAYOR, year)).toEqual([]);
    }
    // A derived cycle (D-942) gives an unanchored office its even years only.
    const derived = office({
      ...MESA_MAYOR,
      derivedCycle: {
        first: 2024,
        every: 4,
        citation: {
          citation: 'result',
          sourceUrl: 'https://example.org/result',
          quote: 'result',
          validFrom: '2024-01-01',
          validTo: null,
        },
      },
    });
    expect(contestsOf(derived, 2026)).toEqual([]);
    expect(contestsOf(derived, 2028)).toEqual([
      ['2028-07-18', 'primary', null],
      ['2028-11-07', 'general', null],
    ]);
  });

  it('the governing body canvasses within twenty days', () => {
    const at = (target: OfficeRef, contest: ContestRef) =>
      rules.certificationDate({ office: target, contest })?.value ?? null;
    expect(at(TOWN_COUNCIL, primary('2026-07-21'))).toBe('2026-08-10');
    expect(at(TOWN_COUNCIL, general('2026-11-03'))).toBe('2026-11-23');
    expect(at(TOWN_COUNCIL, primary('2022-08-02'))).toBe('2022-08-22');
    expect(at(PHOENIX_MAYOR, general('2026-11-03'))).toBe('2026-11-23');
    expect(at(PHOENIX_MAYOR, general('2024-11-05'))).toBe('2024-11-25');
  });

  it('no closing hour without a source', () => {
    for (const contest of [primary('2026-07-21'), general('2026-11-03')]) {
      for (const track of rules.filingTracks({ office: TOWN_COUNCIL, contest })) {
        expect(track.closesTime?.citation.quote, track.track).toContain('5:00 p.m.');
      }
    }
  });

  it('run plans pass the shared check', () => {
    expect(azMunicipalPart.runPlanOfficeTypes).toEqual(['mayor', 'city-council']);
    const tracks: readonly (TrackKind | null)[] = ['nonpartisan', 'write_in', null];
    for (const type of azMunicipalPart.runPlanOfficeTypes) {
      for (const track of tracks) {
        const plan = azMunicipalPart.runPlan(type, track, '2026-02-21');
        if (track !== 'nonpartisan') {
          expect(plan).toBeNull();
          continue;
        }
        expect(plan).not.toBeNull();
        if (plan === null) continue;
        assertRunPlanTemplate(plan, 'AZ');
        expect(plan.steps.map((s) => [s.id, s.anchor])).toEqual([
          ['check_eligibility', null],
          ['choose_ballot_line', null],
          ['collect_signatures', 'petition_due'],
          ['prepare_declaration', 'closes_on'],
          ['pay_filing_fee', 'closes_on'],
          ['file_paperwork', 'closes_on'],
          ['confirm_on_ballot', null],
        ]);
        expect(plan.steps[3]?.note?.ruleCitation).toBe('A.R.S. § 16-311(F)');
      }
    }
    expect(azMunicipalPart.runPlan('school-board', 'nonpartisan', '2026-02-21')).toBeNull();
  });
});
