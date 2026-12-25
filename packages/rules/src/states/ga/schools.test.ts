// Georgia's school and education part alone (D-951): its fixtures through the shared checker with
// the federal holiday list, and its own cases worked by hand from O.C.G.A. 21-2-9, 21-2-131,
// 21-2-132, 21-2-139, 21-2-150, 21-2-153 and 21-2-501.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  GA_SCHOOLS_DECLARED_RULES,
  GA_SCHOOLS_FIXTURES,
} from '../../__fixtures__/ga/schools/index.ts';
import { FULTON_BOARD, SUPERINTENDENT } from '../../__fixtures__/ga/schools/offices.ts';
import { FRIDAY, MONDAY, TUESDAY, weekdayOf } from '../../dates.ts';
import {
  checkCitesStatute,
  checkMatchesCalendar,
  checkOfficialSource,
  checkPartyAndIndependent,
  checkThreeYearsAndRoll,
  checkValidFrom,
  checkZoneProof,
  fixtureOffice,
} from '../../testing/check-fixtures.ts';
import type { StateSuiteInput } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackOut } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  GA_SCHOOL_NONPARTISAN,
  GA_SCHOOL_PARTISAN,
  GA_SCHOOL_PRIMARY_PARTIES,
  GA_SCHOOL_SUPERINTENDENT,
  gaSchoolsPart,
} from './schools.ts';

const rules = partRulesForTest('GA', gaSchoolsPart);

const suite: StateSuiteInput = {
  state: 'GA',
  rules,
  fixtures: GA_SCHOOLS_FIXTURES,
  declaredRules: GA_SCHOOLS_DECLARED_RULES,
  officialHosts: ['www.decaturcountyga.gov', 'www.legis.ga.gov'],
  partisanOfficeTypes: ['state-education-board'],
  partyPrimaryExempt: false,
};

const board = (id = 'b'): OfficeRef => fixtureOffice('GA', FULTON_BOARD, id);
const superintendent = (id = 's'): OfficeRef => fixtureOffice('GA', SUPERINTENDENT, id);
/** A board whose key no source cites and that has no result-derived cycle. */
const unanchoredBoard = (): OfficeRef => ({
  ...board('u'),
  templateKey: 'gwinnett-county-board-of-education',
  derivedCycle: null,
});

function tracks(office: OfficeRef, contest: ContestRef): readonly TrackOut[] {
  return rules.filingTracks({ office, contest });
}

describe('GA school and education rules', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(async () => {
      expect([
        ...checkMatchesCalendar(suite),
        ...checkCitesStatute(suite),
        ...checkValidFrom(suite),
        ...checkThreeYearsAndRoll(suite),
        ...checkOfficialSource(suite),
        ...checkPartyAndIndependent(suite),
        ...(await checkZoneProof(suite)),
      ]).toEqual([]);
    });
  });

  // That each id is named by an entry of data/templates/ga/schools.yaml is asserted in
  // pipeline/stages/pilots/ga.schools.test.ts, which reads the fragment.
  it('ids carry the family prefix', () => {
    expect(gaSchoolsPart.schedules).toEqual([GA_SCHOOL_NONPARTISAN, GA_SCHOOL_SUPERINTENDENT]);
    expect(gaSchoolsPart.trackSets).toEqual([GA_SCHOOL_NONPARTISAN, GA_SCHOOL_PARTISAN]);
    for (const id of [...gaSchoolsPart.schedules, ...gaSchoolsPart.trackSets]) {
      expect(id.startsWith('ga_school_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of GA_SCHOOLS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const office = fixtureOffice('GA', fixtureCase.office, fixtureCase.id);
        const kinds = tracks(office, fixtureCase.contest).map((t) => t.track);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
      }
    }
  });

  it('a nonpartisan office is elected on the primary date', () => {
    // 2026: the general primary is Tuesday 19 May, 168 days before Tuesday 3 November; the runoff is
    // the twenty-eighth day after, Tuesday 16 June (the 2026 calendar's dates).
    const contests = rules.contests({ office: board(), year: 2026 });
    expect(contests.map((c) => [c.date, c.kind, c.party, c.electsOutright])).toEqual([
      ['2026-05-19', 'general', null, false],
      ['2026-06-16', 'general_runoff', null, false],
    ]);
    expect(contests.map((c) => c.dateCitation.citation)).toEqual([
      'O.C.G.A. § 21-2-150',
      'O.C.G.A. § 21-2-501(a)(1)',
    ]);
  });

  it('a runoff takes no filing', () => {
    for (const office of [board(), superintendent()]) {
      for (const contest of rules.contests({ office, year: 2026 })) {
        if (contest.kind === 'primary_runoff' || contest.kind === 'general_runoff') {
          expect(tracks(office, contest), `${contest.kind} ${contest.date}`).toEqual([]);
        }
      }
    }
  });

  it('a runoff follows its contest', () => {
    // 2024: primary Tuesday 21 May, runoff 18 June. 2026 superintendent: primaries 19 May, runoffs
    // 16 June; November election 3 November, its runoff 1 December.
    expect(rules.contests({ office: board(), year: 2024 }).map((c) => [c.date, c.kind])).toEqual([
      ['2024-05-21', 'general'],
      ['2024-06-18', 'general_runoff'],
    ]);
    expect(
      rules
        .contests({ office: superintendent(), year: 2026 })
        .map((c) => [c.date, c.kind, c.party]),
    ).toEqual([
      ['2026-05-19', 'primary', 'democratic'],
      ['2026-05-19', 'primary', 'republican'],
      ['2026-06-16', 'primary_runoff', 'democratic'],
      ['2026-06-16', 'primary_runoff', 'republican'],
      ['2026-11-03', 'general', null],
      ['2026-12-01', 'general_runoff', null],
    ]);
    expect(GA_SCHOOL_PRIMARY_PARTIES.citation.sourceUrl).toContain('fultoncountyga.gov');
  });

  it('no election year is guessed', () => {
    // A board with no cited cycle and no derived cycle, an odd year, and the superintendent outside
    // its cited year with no derived cycle all get no contest (D-923).
    for (const year of [2024, 2026, 2028]) {
      expect(rules.contests({ office: unanchoredBoard(), year })).toEqual([]);
    }
    expect(rules.contests({ office: board(), year: 2025 })).toEqual([]);
    for (const year of [2024, 2028, 2030]) {
      expect(rules.contests({ office: superintendent(), year })).toEqual([]);
    }
  });

  it('nonpartisan qualifying is the week of the primary', () => {
    const [nonpartisan] = tracks(board(), { date: '2026-05-19', kind: 'general', party: null });
    expect(nonpartisan?.track).toBe('nonpartisan');
    expect([nonpartisan?.opensOn?.value, nonpartisan?.closesOn.value]).toEqual([
      '2026-03-02',
      '2026-03-06',
    ]);
    expect(weekdayOf('2026-03-02')).toBe(MONDAY);
    expect(weekdayOf('2026-03-06')).toBe(FRIDAY);
    expect(nonpartisan?.closesOn.citation.citation).toBe('O.C.G.A. § 21-2-132(c)(2)');
    expect(nonpartisan?.whereToFile?.value).toBe('the county election superintendent');
  });

  it('the qualifying fee is a share of the salary', () => {
    const [nonpartisan] = tracks(board(), { date: '2026-05-19', kind: 'general', party: null });
    expect(nonpartisan?.fee?.value).toEqual({ kind: 'percent_of_annual_pay', percent: 3 });
    expect(nonpartisan?.fee?.citation.citation).toBe('O.C.G.A. § 21-2-131(a)(1)(A)');
    expect(nonpartisan?.alternatives.map((a) => [a.kind, a.signatures.value])).toEqual([
      ['petition_in_lieu_of_fee', { kind: 'percent_of_registered', percent: 1 }],
    ]);
    const [party] = tracks(superintendent(), {
      date: '2026-05-19',
      kind: 'primary',
      party: 'republican',
    });
    expect(party?.fee?.value).toEqual({ kind: 'percent_of_annual_pay', percent: 3 });
    expect(party?.fee?.citation.citation).toBe('O.C.G.A. § 21-2-131(a)(2)');
    expect(party?.alternatives.map((a) => [a.kind, a.signatures.value])).toEqual([
      ['petition_in_lieu_of_fee', { kind: 'percent_of_registered', percent: 0.25 }],
    ]);
    expect(party?.alternatives[0]?.signatures.citation.citation).toBe(
      'O.C.G.A. § 21-2-153(a.1)(1)',
    );
  });

  it('partisan candidates qualify with the party', () => {
    const [party] = tracks(superintendent(), {
      date: '2026-05-19',
      kind: 'primary',
      party: 'democratic',
    });
    expect(party?.track).toBe('party_primary');
    expect(party?.whereToFile?.value).toBe('the state political party, at the state capitol');
    expect(party?.whereToFile?.citation.citation).toBe('O.C.G.A. § 21-2-153(c)(1)(A)');
  });

  it('the independent notice and petition', () => {
    const [independent] = tracks(superintendent(), {
      date: '2026-11-03',
      kind: 'general',
      party: null,
    });
    expect(independent?.track).toBe('independent');
    expect([
      independent?.opensOn?.value,
      independent?.closesOn.value,
      independent?.petitionOpens?.value,
      independent?.petitionDue?.value,
    ]).toEqual(['2026-03-02', '2026-03-06', '2026-06-22', '2026-07-14']);
    expect(weekdayOf('2026-07-14')).toBe(TUESDAY);
    expect(independent?.signatures?.value).toEqual({ kind: 'percent_of_registered', percent: 1 });
    expect(independent?.signatures?.citation.citation).toBe('O.C.G.A. § 21-2-170(b)');
    expect(independent?.whereToFile?.value).toBe('the Secretary of State');
  });

  it('no closing hour without a source', () => {
    for (const fixture of GA_SCHOOLS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const office = fixtureOffice('GA', fixtureCase.office, fixtureCase.id);
        for (const track of tracks(office, fixtureCase.contest)) {
          if (track.closesTime !== null) {
            expect(track.closesTime.value).toBe('12:00');
            expect(track.closesTime.citation.quote, fixtureCase.id).toContain('12:00 Noon');
          }
        }
      }
    }
  });

  it('certification is not known', () => {
    expect(
      rules.certificationDate({
        office: board(),
        contest: { date: '2026-05-19', kind: 'general', party: null },
      }),
    ).not.toBeNull();
  });

  it('run plans pass the shared check', () => {
    expect(gaSchoolsPart.runPlanOfficeTypes).toEqual(['school-board', 'state-education-board']);
    const cases: readonly (readonly [string, 'nonpartisan' | 'party_primary' | 'independent'])[] = [
      ['school-board', 'nonpartisan'],
      ['state-education-board', 'party_primary'],
      ['state-education-board', 'independent'],
    ];
    for (const [type, track] of cases) {
      const template = rules.runPlan(type, track, '2026-01-15');
      expect(template, `${type} ${track}`).not.toBeNull();
      if (template === null) {
        continue;
      }
      expect(() => {
        assertRunPlanTemplate(template, 'GA');
      }).not.toThrow();
      expect(template.steps.map((step) => [step.id, step.anchor])).toEqual([
        ['check_eligibility', null],
        ['choose_ballot_line', null],
        ['collect_signatures', 'petition_due'],
        ['prepare_declaration', 'closes_on'],
        ['pay_filing_fee', 'closes_on'],
        ['file_paperwork', 'closes_on'],
        ['confirm_on_ballot', null],
      ]);
    }
    expect(
      rules
        .runPlan('state-education-board', 'independent', '2026-01-15')
        ?.steps.find((step) => step.id === 'collect_signatures')?.note?.ruleCitation,
    ).toBe('O.C.G.A. § 21-2-132(e)');
    expect(rules.runPlan('school-board', 'party_primary', '2026-01-15')).toBeNull();
    expect(rules.runPlan('state-education-board', 'nonpartisan', '2026-01-15')).toBeNull();
    expect(rules.runPlan('school-board', 'nonpartisan', '2021-06-01')).toBeNull();
  });
});
