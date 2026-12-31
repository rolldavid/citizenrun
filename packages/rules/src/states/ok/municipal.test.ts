import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  OK_MUNICIPAL_EARLIER_FIXTURES,
  OK_MUNICIPAL_FIXTURES,
} from '../../__fixtures__/ok/municipal/index.ts';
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
import { fixtureDerivedCycle, withDerivedCycle } from '../../testing/derived-cycle.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  OK_MUNI_CYCLE,
  OK_MUNI_FLOOR,
  OK_MUNI_GENERAL,
  OK_MUNI_LOCAL,
  OK_MUNI_LOCAL_FILING,
  OK_MUNI_MEETING,
  OK_MUNI_MEETING_CYCLE,
  OK_MUNI_NONPARTISAN,
  deriveOkAlternatingOfficerCycle,
  okMunicipalPart,
} from './municipal.ts';

const rules = partRulesForTest('OK', okMunicipalPart);

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'ok.ok_muni_nonpartisan.nonpartisan',
    trackSet: OK_MUNI_NONPARTISAN,
    track: 'nonpartisan',
    // The window opens on the first Monday in February (February 1 to 7) and closes on the
    // Wednesday after (February 3 to 9); a candidate may withdraw until the Friday after (February 5
    // to 11). 25 O.S. § 82.1 puts Presidents' Day on the third Monday in February (February 15 to
    // 21) and no other holiday in those weeks; the federal list's is the same day.
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn'],
      reason:
        '11 O.S. 16-110 opens the window on the first Monday in February and closes it on the Wednesday after: February 1 to 9, days no Oklahoma or federal holiday can take',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'OK',
  rules,
  fixtures: OK_MUNICIPAL_FIXTURES,
  declaredRules,
  officialHosts: ['oklahoma.gov', 'oklegislature.gov'],
  // Municipal elections are nonpartisan unless an ordinance provides a partisan primary
  // (16-105.1), a local exception the part does not give.
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

function office(overrides: Partial<OfficeRef>): OfficeRef {
  return {
    state: 'OK',
    templateKey: 'ok-muni-town-trustees',
    officeTypeId: 'city-council',
    jurisdictionKind: 'city',
    countyGeoid: null,
    partisan: false,
    schedule: OK_MUNI_GENERAL,
    trackSet: OK_MUNI_NONPARTISAN,
    staggerGroup: null,
    termYears: 4,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
    ...overrides,
  };
}

const TRUSTEES = office({});
const CLERK = office({
  templateKey: 'ok-muni-town-clerk',
  officeTypeId: 'city-officer',
  schedule: OK_MUNI_CYCLE,
});
const MEETING_TRUSTEES = office({
  templateKey: 'ok-muni-meeting-trustees',
  schedule: OK_MUNI_MEETING,
  trackSet: OK_MUNI_FLOOR,
});
const MEETING_TREASURER = office({
  templateKey: 'ok-muni-meeting-treasurer',
  officeTypeId: 'city-officer',
  schedule: OK_MUNI_MEETING_CYCLE,
  trackSet: OK_MUNI_FLOOR,
});
const OKC_COUNCIL = office({
  templateKey: 'okc-council',
  schedule: OK_MUNI_LOCAL,
  trackSet: OK_MUNI_LOCAL_FILING,
  partisan: null,
});

function general(date: string): ContestRef {
  return { date, kind: 'general', party: null };
}

function contestsOf(target: OfficeRef, year: number) {
  return rules.contests({ office: target, year }).map((c) => [c.date, c.kind, c.party]);
}

const EVERY_FIXTURE = [...OK_MUNICIPAL_EARLIER_FIXTURES, ...OK_MUNICIPAL_FIXTURES];

describe('Oklahoma municipal family', () => {
  // Statutory municipal elections are held only in odd-numbered years (16-103): the 2024 and 2026
  // cycles are the even-year elections of other families, so the cycles check is the state test's.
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
    it('the 2021 packet matches', async () => {
      // Its roll walk would read the 2020 holiday list, which the federal list lacks; the dates
      // themselves need no holiday (the declared never-roll arithmetic covers them).
      const earlier: StateSuiteInput = { ...suite, fixtures: OK_MUNICIPAL_EARLIER_FIXTURES };
      await eachZone(() => {
        for (const check of [
          checkMatchesCalendar,
          checkCitesStatute,
          checkValidFrom,
          checkOfficialSource,
        ]) {
          expect(check(earlier)).toEqual([]);
        }
      });
      expect(
        OK_MUNICIPAL_EARLIER_FIXTURES.flatMap((f) => f.cases.map((c) => c.contest.date)),
      ).toEqual(['2021-04-06', '2021-04-06']);
    });
  });

  it('ids carry the family prefix', () => {
    const ids = [...okMunicipalPart.schedules, ...okMunicipalPart.trackSets];
    expect(ids).toEqual([
      'ok_muni_general',
      'ok_muni_cycle',
      'ok_muni_meeting',
      'ok_muni_meeting_cycle',
      'ok_muni_local',
      'ok_muni_nonpartisan',
      'ok_muni_floor',
      'ok_muni_local_filing',
    ]);
    // Each is named by an entry of data/templates/ok/municipal.yaml: the family's expansion test
    // (pipeline/stages/pilots/ok.municipal.test.ts) checks it, as this package reads no file.
    for (const id of ids) {
      expect(id.startsWith('ok_muni_'), id).toBe(true);
    }
    expect(okMunicipalPart.family).toBe('municipal');
  });

  it('one track of each kind', () => {
    for (const fixture of EVERY_FIXTURE) {
      for (const fixtureCase of fixture.cases) {
        const kinds = rules
          .filingTracks({ office: office(fixtureCase.office), contest: fixtureCase.contest })
          .map((t) => t.track);
        expect(kinds, fixtureCase.id).toEqual(['nonpartisan']);
      }
    }
    for (const target of [TRUSTEES, CLERK, MEETING_TRUSTEES, OKC_COUNCIL]) {
      for (const year of [2025, 2027, 2029]) {
        const kinds = rules
          .filingTracks({ office: target, contest: general(`${String(year)}-04-01`) })
          .map((t) => t.track);
        expect(new Set(kinds).size, `${target.templateKey} ${String(year)}`).toBe(kinds.length);
      }
    }
  });

  it('no party-primary, independent or write-in track', () => {
    // 16-105.1: candidates file as independents on a ballot without party designation; the
    // declaration is the nonpartisan track, and no section provides a write-in filing.
    const seen = new Set<TrackKind>();
    for (const year of [2021, 2023, 2025, 2027, 2029]) {
      for (const contest of rules.contests({ office: TRUSTEES, year })) {
        for (const t of rules.filingTracks({ office: TRUSTEES, contest })) {
          seen.add(t.track);
        }
      }
    }
    expect([...seen]).toEqual(['nonpartisan']);
  });

  it('run plans pass the shared check', () => {
    expect(okMunicipalPart.runPlanOfficeTypes).toEqual(['city-council', 'city-officer']);
    for (const type of okMunicipalPart.runPlanOfficeTypes) {
      const t = okMunicipalPart.runPlan(type, 'nonpartisan', '2026-12-01');
      expect(t, type).not.toBeNull();
      if (t === null) {
        continue;
      }
      assertRunPlanTemplate(t, 'OK');
      expect(t.steps.map((s) => [s.id, s.anchor])).toEqual([
        ['check_eligibility', null],
        ['choose_ballot_line', null],
        ['collect_signatures', 'petition_due'],
        ['prepare_declaration', 'closes_on'],
        ['pay_filing_fee', 'closes_on'],
        ['file_paperwork', 'closes_on'],
        ['confirm_on_ballot', null],
      ]);
      const file = t.steps.find((s) => s.id === 'file_paperwork');
      expect(file?.note?.ruleCitation).toBe('11 O.S. § 16-110');
      for (const kind of ['party_primary', 'independent', 'write_in'] as const) {
        expect(okMunicipalPart.runPlan(type, kind, '2026-12-01'), `${type} ${kind}`).toBeNull();
      }
      expect(okMunicipalPart.runPlan(type, null, '2026-12-01')).toBeNull();
      expect(okMunicipalPart.runPlan(type, 'nonpartisan', '2005-06-30')).toBeNull();
    }
    expect(okMunicipalPart.runPlan('mayor', 'nonpartisan', '2026-12-01')).toBeNull();
  });

  it('the trustees are elected at every odd-year general municipal election', () => {
    // 16-103: the first Tuesday in April of each odd-numbered year; 16-205 elects half the board
    // at each.
    expect(contestsOf(TRUSTEES, 2025)).toEqual([['2025-04-01', 'general', null]]);
    expect(contestsOf(TRUSTEES, 2026)).toEqual([]);
    expect(contestsOf(TRUSTEES, 2027)).toEqual([['2027-04-06', 'general', null]]);
    expect(contestsOf(TRUSTEES, 2028)).toEqual([]);
    expect(contestsOf(TRUSTEES, 2029)).toEqual([['2029-04-03', 'general', null]]);
  });

  it("a clerk or treasurer is elected only in its derived cycle's years", () => {
    // D-923: no contest without a cycle; D-942: a result-derived cycle gives its odd years only.
    for (const year of [2025, 2027, 2029]) {
      expect(contestsOf(CLERK, year), String(year)).toEqual([]);
      expect(contestsOf(MEETING_TREASURER, year), String(year)).toEqual([]);
    }
    const clerk = withDerivedCycle(CLERK, fixtureDerivedCycle(2025, 4));
    expect(contestsOf(clerk, 2025)).toEqual([['2025-04-01', 'general', null]]);
    expect(contestsOf(clerk, 2027)).toEqual([]);
    expect(contestsOf(clerk, 2029)).toEqual([['2029-04-03', 'general', null]]);
    const treasurer = withDerivedCycle(MEETING_TREASURER, fixtureDerivedCycle(2027, 4));
    expect(contestsOf(treasurer, 2027)).toEqual([['2027-04-06', 'general', null]]);
    expect(contestsOf(treasurer, 2029)).toEqual([]);
    // An even-year derived cycle never lands on the odd-year election.
    const even = withDerivedCycle(CLERK, fixtureDerivedCycle(2026, 4));
    expect([2026, 2027, 2030, 2031].flatMap((y) => contestsOf(even, y))).toEqual([]);
  });

  it('derives the alternating four-year odd-year cycle between statutory town clerk and treasurer (11 O.S. § 16-205)', () => {
    expect(deriveOkAlternatingOfficerCycle({ knownRole: 'clerk', knownOddYear: 2027 })).toEqual({
      pairedRole: 'treasurer',
      first: 2029,
      every: 4,
      electionDate: '2029-04-03',
    });
    expect(deriveOkAlternatingOfficerCycle({ knownRole: 'treasurer', knownOddYear: 2025 })).toEqual(
      {
        pairedRole: 'clerk',
        first: 2027,
        every: 4,
        electionDate: '2027-04-06',
      },
    );
    expect(() =>
      deriveOkAlternatingOfficerCycle({ knownRole: 'clerk', knownOddYear: 2026 }),
    ).toThrow(RangeError);
  });

  it('the town meeting is held on the same day, and takes no papers', () => {
    // 16-303: the biennial town meeting, the first Tuesday in April of each odd-numbered year;
    // 16-306(C): nominations are taken from the floor.
    const [meeting] = rules.contests({ office: MEETING_TRUSTEES, year: 2027 });
    expect([meeting?.date, meeting?.kind, meeting?.dateCitation.citation]).toEqual([
      '2027-04-06',
      'general',
      '11 O.S. § 16-303',
    ]);
    expect(contestsOf(MEETING_TRUSTEES, 2026)).toEqual([]);
    expect(
      rules.filingTracks({ office: MEETING_TRUSTEES, contest: general('2027-04-06') }),
    ).toEqual([]);
  });

  it('a city on its own dates takes no contest and no track', () => {
    // A charter city's elections and filing are its charter's and resolution's (13-109, 16-102).
    for (const year of [2025, 2026, 2027, 2028]) {
      expect(contestsOf(OKC_COUNCIL, year), String(year)).toEqual([]);
    }
    expect(rules.filingTracks({ office: OKC_COUNCIL, contest: general('2027-04-06') })).toEqual([]);
  });

  it('the declaration window, its hour, its fee and where to file', () => {
    const [t] = rules.filingTracks({ office: TRUSTEES, contest: general('2029-04-03') });
    // The first Monday in February 2029 is February 5; the Wednesday after is February 7; the
    // Friday after is February 9.
    expect([
      t?.opensOn?.value,
      t?.closesOn.value,
      t?.closesTime?.value,
      t?.withdrawalDeadline?.value,
      t?.fee?.value,
      t?.signatures?.value,
      t?.whereToFile?.value,
    ]).toEqual([
      '2029-02-05',
      '2029-02-07',
      '17:00',
      '2029-02-09',
      { kind: 'none' },
      { kind: 'none' },
      "the county election board of the county where the municipality's central offices are",
    ]);
    expect(t?.closesOn.citation.citation).toBe('11 O.S. § 16-110');
    expect(t?.fee?.citation.citation).toBe('26 O.S. § 13-104');
  });

  it('no closing hour without a source', () => {
    for (const fixture of EVERY_FIXTURE) {
      for (const fixtureCase of fixture.cases) {
        for (const t of rules.filingTracks({
          office: office(fixtureCase.office),
          contest: fixtureCase.contest,
        })) {
          expect(t.closesTime?.citation.quote, fixtureCase.id).toContain('5:00 p.m.');
        }
      }
    }
  });

  it('a contest other than the general takes no papers', () => {
    expect(
      rules.filingTracks({
        office: TRUSTEES,
        contest: { date: '2027-02-09', kind: 'primary', party: null },
      }),
    ).toEqual([]);
  });

  it('unknown ids throw', () => {
    // The part alone: the composed rules route an id to the part that declares it.
    expect(() =>
      okMunicipalPart.contests(
        { office: office({ schedule: 'ok_muni_nope' }), year: 2027 },
        (year) => rules.holidays(year),
      ),
    ).toThrow(RangeError);
    expect(() =>
      okMunicipalPart.filingTracks(
        {
          office: office({ trackSet: 'ok_muni_nope' }),
          contest: general('2027-04-06'),
        },
        (year) => rules.holidays(year),
      ),
    ).toThrow(RangeError);
  });

  it('no certification date is given', () => {
    expect(
      rules.certificationDate({ office: TRUSTEES, contest: general('2027-04-06') }),
    ).not.toBeNull();
  });
});
