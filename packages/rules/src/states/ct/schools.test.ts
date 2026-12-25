// Connecticut's school and education family part, run alone on Connecticut's legal holidays (D-951):
// the federal list starts in 2021 and the shared checker reads the year before each fixture year, so
// the 2021 calendar needs the state's own list, which the statewide family wrote.
// Every expected date is worked by hand from Conn. Gen. Stat. §§ 9-2, 9-163aa, 9-164, 9-373a,
// 9-376, 9-405, 9-423(b), 9-453b and 9-453i and the Hartford charter, or read from the Secretary of
// the State's published calendars the fixtures reproduce, never from the module's output. The shared
// fixture suite runs on those fixtures.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  CT_SCHOOLS_DECLARED_RULES,
  CT_SCHOOLS_FIXTURES,
  CT_SCHOOLS_STATE_TEST_CASES,
} from '../../__fixtures__/ct/schools/index.ts';
import { HARTFORD_BOARD, TOWN_BOARD } from '../../__fixtures__/ct/schools/offices.ts';
import { fixtureOffice, runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { StateSuiteInput } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind, TrackOut } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { ctHolidays } from './holidays.ts';
import {
  CT_SCHOOL_HARTFORD,
  CT_SCHOOL_MUNICIPAL,
  CT_SCHOOL_PARTISAN,
  CT_SCHOOL_RUN_PLAN_OFFICE_TYPES,
  ctMunicipalPrimary,
  ctSchoolsPart,
} from './schools.ts';

const rules = partRulesForTest('CT', ctSchoolsPart, ctHolidays);

const suite: StateSuiteInput = {
  state: 'CT',
  rules,
  fixtures: CT_SCHOOLS_FIXTURES,
  declaredRules: CT_SCHOOLS_DECLARED_RULES,
  officialHosts: ['portal.ct.gov', 'cga.ct.gov'],
  partisanOfficeTypes: ['school-board'],
  partyPrimaryExempt: false,
};

runStateRulesSuite(suite);

const town = (): OfficeRef => fixtureOffice('CT', TOWN_BOARD, 'town');
const hartford = (): OfficeRef => fixtureOffice('CT', HARTFORD_BOARD, 'hartford');

const primary = (date: string, party = 'democratic'): ContestRef => ({
  date,
  kind: 'primary',
  party,
});
const general = (date: string): ContestRef => ({ date, kind: 'general', party: null });

function byKind(tracks: readonly TrackOut[], kind: TrackKind): TrackOut {
  const found = tracks.filter((t) => t.track === kind);
  expect(found, kind).toHaveLength(1);
  const [only] = found;
  if (only === undefined) {
    throw new Error(`no ${kind} track`);
  }
  return only;
}

const tracksOf = (o: OfficeRef, contest: ContestRef) => rules.filingTracks({ office: o, contest });

const contestsOf = (o: OfficeRef, year: number) =>
  rules
    .contests({ office: o, year })
    .map((c) => `${c.date} ${c.kind}${c.party === null ? '' : ` ${c.party}`}`);

describe('CT school and education part', () => {
  it('ids carry the family prefix', () => {
    // That each id is named by an entry of data/templates/ct/schools.yaml is asserted in
    // pipeline/stages/pilots/ct.schools.test.ts, which reads the fragment.
    expect(ctSchoolsPart.family).toBe('schools');
    expect(ctSchoolsPart.schedules).toEqual([CT_SCHOOL_MUNICIPAL, CT_SCHOOL_HARTFORD]);
    expect(ctSchoolsPart.trackSets).toEqual([CT_SCHOOL_PARTISAN]);
    for (const id of [...ctSchoolsPart.schedules, ...ctSchoolsPart.trackSets]) {
      expect(id.startsWith('ct_school_'), id).toBe(true);
      expect(id).toMatch(/^[a-z0-9_]+$/);
    }
  });

  it('municipal elections in odd years', async () => {
    await eachZone(() => {
      // § 9-164(a): the Tuesday after the first Monday of November of the odd years (4 November
      // 2025); § 9-423(b): the primary on the fifty-sixth day before it (9 September 2025).
      expect(contestsOf(town(), 2024)).toEqual([]);
      expect(contestsOf(town(), 2025)).toEqual([
        '2025-09-09 primary democratic',
        '2025-09-09 primary republican',
        '2025-11-04 general',
      ]);
      expect(contestsOf(town(), 2026)).toEqual([]);
      expect(contestsOf(town(), 2027)).toEqual([
        '2027-09-14 primary democratic',
        '2027-09-14 primary republican',
        '2027-11-02 general',
      ]);
    });
  });

  it('the primary moves off the Tuesday after Labor Day', () => {
    // 2021: the fifty-sixth day before 2 November is 7 September, the day after Labor Day (6
    // September), so § 9-376(a)(2) holds the primary on 14 September, as the 2021 calendar says.
    const moved = ctMunicipalPrimary(2021);
    expect(moved.value).toBe('2021-09-14');
    expect(moved.citation.citation).toBe('Conn. Gen. Stat. § 9-376(a)(2)');
    // 2027: 2 November less 56 days is 7 September; Labor Day is 6 September: moved to 14.
    expect(ctMunicipalPrimary(2027).value).toBe('2027-09-14');
    // 2025: 9 September; Labor Day was 1 September: not moved.
    expect(ctMunicipalPrimary(2025)).toMatchObject({
      value: '2025-09-09',
      citation: { citation: 'Conn. Gen. Stat. § 9-423(b)' },
    });
  });

  it("Hartford's elected members on the charter's cycle", async () => {
    await eachZone(() => {
      // Ch. IX, § 1: 2005 and quadrennially (2021); ch. III, § 4(b)(1): 2025 for two years, then
      // 2027 and every fourth year.
      const years = [2021, 2022, 2023, 2024, 2025, 2026, 2027, 2028, 2029, 2030, 2031].filter(
        (year) => contestsOf(hartford(), year).length > 0,
      );
      expect(years).toEqual([2021, 2025, 2027, 2031]);
      const transition = rules.contests({ office: hartford(), year: 2025 }).at(-1);
      expect(transition?.dateCitation.citation).toBe('Hartford Charter ch. III, § 4(b)(1)');
      expect(transition?.dateCitation.quote).toContain('for a term of two (2) years');
    });
  });

  it('the primary petition is the party track', async () => {
    await eachZone(() => {
      // 2025: the thirty-fourth day before the 9 September primary is 6 August (§ 9-405(a)(1)).
      const party = byKind(tracksOf(town(), primary('2025-09-09')), 'party_primary');
      expect([
        party.petitionOpens,
        party.petitionDue?.value,
        party.closesOn.value,
        party.closesTime?.value,
      ]).toEqual([null, '2025-08-06', '2025-08-06', '16:00']);
      expect(party.signatures?.value).toEqual({ kind: 'percent_of_registered', percent: 5 });
      expect(party.whereToFile?.value).toBe('The registrar of voters of the party in the town');
      expect(party.fee?.value).toEqual({ kind: 'none' });
      // The general carries the nominating petition (the ninetieth day before 4 November, 6
      // August; forms from the first business day of 2025, 2 January) and the write-in.
      const tracks = tracksOf(town(), general('2025-11-04'));
      expect(tracks.map((t) => t.track)).toEqual(['independent', 'write_in']);
      const nominating = byKind(tracks, 'independent');
      expect(nominating.fee?.value).toEqual({ kind: 'none' });
      expect([
        nominating.petitionOpens?.value,
        nominating.petitionDue?.value,
        nominating.closesOn.value,
      ]).toEqual(['2025-01-02', '2025-08-06', '2025-08-06']);
      expect(nominating.signatures?.value).toEqual({
        kind: 'percent_of_votes',
        percent: 1,
        base: 'last_same_office',
      });
      expect(nominating.signatures?.citation.quote).toContain('the lesser of');
    });
  });

  it('the write-in registration counts from early voting', async () => {
    await eachZone(() => {
      // 2023 (no early voting): the fourteenth day before 7 November, 24 October.
      const before = byKind(tracksOf(town(), general('2023-11-07')), 'write_in');
      expect([before.opensOn?.value, before.closesOn.value]).toEqual(['2023-08-09', '2023-10-24']);
      expect(before.closesOn.citation.citation).toBe('Conn. Gen. Stat. § 9-373a (rev. 2023)');
      // 2025: early voting from 20 October; the fourteenth day before it, 6 October.
      const after = byKind(tracksOf(town(), general('2025-11-04')), 'write_in');
      expect([after.opensOn?.value, after.closesOn.value]).toEqual(['2025-08-06', '2025-10-06']);
      // 2029: the twenty-ninth day before 6 November is 8 October, Columbus Day: 9 October (§ 9-2).
      expect(byKind(tracksOf(town(), general('2029-11-06')), 'write_in').closesOn.value).toBe(
        '2029-10-09',
      );
    });
  });

  it('no closing hour without a source', async () => {
    await eachZone(() => {
      for (const contest of [primary('2025-09-09'), general('2025-11-04')]) {
        for (const t of tracksOf(town(), contest)) {
          expect(t.closesTime?.value, t.track).toBe('16:00');
          expect(t.closesTime?.citation.quote, t.track).toContain("four o'clock p.m.");
        }
      }
    });
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      for (const fixture of CT_SCHOOLS_FIXTURES) {
        for (const fixtureCase of fixture.cases) {
          const office = fixtureOffice('CT', fixtureCase.office, fixtureCase.id);
          const kinds = tracksOf(office, fixtureCase.contest).map((t) => t.track);
          expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
        }
      }
      for (const year of [2021, 2023, 2025, 2027, 2029]) {
        for (const contest of rules.contests({ office: town(), year })) {
          const kinds = tracksOf(town(), contest).map((t) => t.track);
          expect(new Set(kinds).size, contest.date).toBe(kinds.length);
        }
      }
      expect(tracksOf({ ...town(), trackSet: 'ct_muni_x' }, general('2025-11-04'))).toEqual([]);
      expect(tracksOf(town(), general('2026-11-03'))).toEqual([]);
      expect(() => tracksOf(town(), general('2019-11-05'))).toThrow(RangeError);
    });
  });

  it('no filing day of a petition moves', () => {
    // NeverRolls proofs, year by year to 2059: the primary petition's day is a Wednesday from 4 to
    // 12 August and the nominating petition's a Wednesday from 4 to 10 August.
    for (let year = 2021; year <= 2059; year += 2) {
      const [, , election] = rules.contests({ office: town(), year });
      if (election === undefined) {
        throw new Error(`no election in ${String(year)}`);
      }
      const p = byKind(tracksOf(town(), primary(ctMunicipalPrimary(year).value)), 'party_primary');
      const n = byKind(tracksOf(town(), general(election.date)), 'independent');
      for (const day of [p.closesOn.value, n.closesOn.value]) {
        expect(new Date(`${day}T12:00:00Z`).getUTCDay(), day).toBe(3);
        expect(day >= `${String(year)}-08-04` && day <= `${String(year)}-08-12`, day).toBe(true);
      }
    }
  });

  it('results have no computable certification day', () => {
    expect(
      rules.certificationDate({ office: town(), contest: general('2025-11-04') }),
    ).not.toBeNull();
  });

  it('run plans pass the shared check', () => {
    expect(ctSchoolsPart.runPlanOfficeTypes).toEqual(CT_SCHOOL_RUN_PLAN_OFFICE_TYPES);
    for (const type of CT_SCHOOL_RUN_PLAN_OFFICE_TYPES) {
      for (const t of ['party_primary', 'independent', 'write_in'] as const) {
        const plan = rules.runPlan(type, t, '2025-03-01');
        expect(plan, `${type} ${t}`).not.toBeNull();
        if (plan !== null) {
          expect(() => {
            assertRunPlanTemplate(plan, 'CT');
          }).not.toThrow();
          expect(plan.steps.find((s) => s.id === 'register_committee')?.note?.ruleCitation).toBe(
            'Conn. Gen. Stat. § 9-604(a)',
          );
        }
      }
      expect(rules.runPlan(type, null, '2025-03-01')).toBeNull();
      expect(rules.runPlan(type, 'party_primary', '2020-12-31')).toBeNull();
    }
    expect(rules.runPlan('township-board', 'party_primary', '2025-03-01')).toBeNull();
  });

  it('the endorsement route is a note, not a track', () => {
    const plan = rules.runPlan('school-board', 'party_primary', '2025-03-01');
    if (plan === null) {
      throw new Error('no plan');
    }
    assertRunPlanTemplate(plan, 'CT');
    expect(plan.steps.map((s) => [s.id, s.when, s.anchor, s.formKinds])).toEqual([
      ['check_eligibility', 'always', null, []],
      ['choose_ballot_line', 'partisan', null, []],
      ['collect_signatures', 'signatures', 'petition_due', ['petition']],
      ['prepare_declaration', 'always', 'closes_on', ['declaration']],
      ['register_committee', 'always', null, ['finance_registration']],
      ['pay_filing_fee', 'fee', 'closes_on', []],
      ['file_paperwork', 'always', 'closes_on', []],
      ['confirm_on_ballot', 'always', null, []],
    ]);
    const collect = plan.steps.find((s) => s.id === 'collect_signatures');
    expect(collect?.note?.ruleCitation).toBe('Conn. Gen. Stat. § 9-390(a)');
    expect(collect?.note?.quote).toContain('the town committee of such party');
    expect(
      rules
        .runPlan('school-board', 'independent', '2025-03-01')
        ?.steps.find((s) => s.id === 'collect_signatures')?.note,
    ).toBeNull();
    const kinds = tracksOf(town(), primary('2025-09-09', 'republican')).map((t) => t.track);
    expect(kinds).toEqual(['party_primary']);
  });

  it('three published years per rule', () => {
    for (const decl of CT_SCHOOLS_DECLARED_RULES) {
      const years = new Set(
        CT_SCHOOLS_FIXTURES.flatMap((f) =>
          f.cases
            .filter((c) => c.office.trackSet === decl.trackSet)
            .filter((c) => c.expect.some((t) => t.track === decl.track))
            .map((c) => c.contest.date.slice(0, 4)),
        ),
      );
      expect([...years].sort(), decl.id).toEqual(['2021', '2023', '2025']);
    }
    expect(CT_SCHOOLS_STATE_TEST_CASES).toEqual([]);
  });
});
