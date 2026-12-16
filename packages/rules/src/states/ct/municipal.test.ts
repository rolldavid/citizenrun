// Connecticut's municipal family part, run alone on Connecticut's legal holidays (the statewide
// family's list: the federal list starts in 2021 and the 2021 calendars need 2020's). Every expected date is worked by hand
// from Conn. Gen. Stat. §§ 9-2, 9-163aa, 9-164, 9-190a, 9-373a, 9-376, 9-405, 9-406, 9-423 and
// 9-453i, or read from the Secretary of the State's published calendars the fixtures reproduce,
// never from the module's output. The shared fixture suite runs on those fixtures.
import { RunPlanTemplateSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import {
  CT_MUNICIPAL_DECLARED_RULES,
  CT_MUNICIPAL_FIXTURES,
  CT_MUNICIPAL_STATE_TEST_CASES,
} from '../../__fixtures__/ct/municipal/index.ts';
import { fixtureOffice, runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { StateSuiteInput } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind, TrackOut } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { ctHolidays } from './holidays.ts';
import {
  CT_MUNI_MAY,
  CT_MUNI_NOVEMBER,
  CT_MUNI_PARTISAN,
  CT_MUNI_REGISTRAR,
  CT_MUNI_REGISTRAR_TRACKS,
  CT_MUNI_RUN_PLAN_OFFICE_TYPES,
  ctMunicipalPart,
} from './municipal.ts';

const rules = partRulesForTest('CT', ctMunicipalPart, ctHolidays);

const suite: StateSuiteInput = {
  state: 'CT',
  rules,
  fixtures: CT_MUNICIPAL_FIXTURES,
  declaredRules: CT_MUNICIPAL_DECLARED_RULES,
  officialHosts: ['portal.ct.gov', 'cga.ct.gov'],
  partisanOfficeTypes: CT_MUNI_RUN_PLAN_OFFICE_TYPES,
  partyPrimaryExempt: false,
};

runStateRulesSuite(suite);

function office(
  officeTypeId: string,
  schedule: string,
  trackSet: string = CT_MUNI_PARTISAN,
  termYears: number | null = 2,
): OfficeRef {
  return {
    state: 'CT',
    templateKey: `test-${officeTypeId}`,
    officeTypeId,
    jurisdictionKind: officeTypeId.startsWith('township') ? 'township' : 'city',
    countyGeoid: null,
    partisan: true,
    schedule,
    trackSet,
    staggerGroup: null,
    termYears,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
  };
}

const SELECTMAN = office('township-board', CT_MUNI_NOVEMBER);
const MAY_SELECTMAN = office('township-board', CT_MUNI_MAY);
const REGISTRARS = office('township-officer', CT_MUNI_REGISTRAR, CT_MUNI_REGISTRAR_TRACKS);

const primary = (date: string): ContestRef => ({ date, kind: 'primary', party: 'democratic' });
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

describe('CT municipal part', () => {
  it('ids carry the family prefix', () => {
    for (const id of [...ctMunicipalPart.schedules, ...ctMunicipalPart.trackSets]) {
      expect(id).toMatch(/^ct_muni_[a-z0-9_]+$/);
    }
    expect(ctMunicipalPart.family).toBe('municipal');
    expect(ctMunicipalPart.schedules).toEqual([
      'ct_muni_november',
      'ct_muni_may',
      'ct_muni_registrar',
    ]);
    expect(ctMunicipalPart.trackSets).toEqual(['ct_muni_partisan', 'ct_muni_registrar']);
  });

  it('no case needs the state test', () => {
    expect(CT_MUNICIPAL_STATE_TEST_CASES).toEqual([]);
  });

  it('one track of each kind', () => {
    for (const fixture of CT_MUNICIPAL_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const o = fixtureOffice('CT', fixtureCase.office, fixtureCase.id);
        const kinds = tracksOf(o, fixtureCase.contest).map((t) => t.track);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
      }
    }
  });

  it('municipal elections in odd years', () => {
    // § 9-164(a)(1)(A): the Tuesday after the first Monday of November of the odd years; § 9-423(b):
    // the primary on the fifty-sixth day before, 2025-11-04 less 56 days = 2025-09-09.
    expect(contestsOf(SELECTMAN, 2024)).toEqual([]);
    expect(contestsOf(SELECTMAN, 2025)).toEqual([
      '2025-09-09 primary democratic',
      '2025-09-09 primary republican',
      '2025-11-04 general',
    ]);
    expect(contestsOf(SELECTMAN, 2026)).toEqual([]);
  });

  it('a May town elects in May', () => {
    // The first Monday of May 2025 is May 5; 56 days before is Monday, March 10 (the May 2025 calendar).
    expect(contestsOf(MAY_SELECTMAN, 2025)).toEqual([
      '2025-03-10 primary democratic',
      '2025-03-10 primary republican',
      '2025-05-05 general',
    ]);
    expect(contestsOf(MAY_SELECTMAN, 2026)).toEqual([]);
  });

  it('a primary on the Tuesday after Labor Day moves a week, and the petitions with it', () => {
    // 2027: the election is November 2; 56 days before is Tuesday, September 7, the day after Labor
    // Day (Monday, September 6), so the primary is September 14 (§ 9-376(a)(2)), as in 2021; the
    // petition is due 34 days before it, Wednesday, August 11.
    expect(contestsOf(SELECTMAN, 2027)).toEqual([
      '2027-09-14 primary democratic',
      '2027-09-14 primary republican',
      '2027-11-02 general',
    ]);
    const petition = byKind(tracksOf(SELECTMAN, primary('2027-09-14')), 'party_primary');
    expect(petition.closesOn.value).toBe('2027-08-11');
    expect(petition.closesOn.citation.citation).toBe('Conn. Gen. Stat. § 9-405(a)(1)');
  });

  it('registrars on the state election', () => {
    // § 9-190a: the state election "and biennially thereafter"; § 9-423(a): the second Tuesday in
    // August.
    expect(contestsOf(REGISTRARS, 2024)).toEqual([
      '2024-08-13 primary democratic',
      '2024-08-13 primary republican',
      '2024-11-05 general',
    ]);
    expect(contestsOf(REGISTRARS, 2025)).toEqual([]);
    expect(contestsOf(REGISTRARS, 2026)).toEqual([
      '2026-08-11 primary democratic',
      '2026-08-11 primary republican',
      '2026-11-03 general',
    ]);
    expect(contestsOf(REGISTRARS, 2027)).toEqual([]);
    expect(contestsOf(REGISTRARS, 2028)).toHaveLength(3);
  });

  it('the primary petition is the party track', () => {
    // The 2025 calendar: "Primary petitions filed by: August 6, 2025 (4:00 p.m.)" and "Nominating
    // petitions filed by: August 6, 2025 (4:00 p.m.)".
    const party = tracksOf(SELECTMAN, primary('2025-09-09'));
    expect(party.map((t) => t.track)).toEqual(['party_primary']);
    const petition = byKind(party, 'party_primary');
    expect(petition.closesOn.value).toBe('2025-08-06');
    expect(petition.petitionDue?.value).toBe('2025-08-06');
    expect(petition.signatures?.value).toEqual({ kind: 'percent_of_registered', percent: 5 });
    const independent = byKind(tracksOf(SELECTMAN, general('2025-11-04')), 'independent');
    expect(independent.closesOn.value).toBe('2025-08-06');
  });

  it('the write-in counts from early voting from 2024, and rolls off a Sunday', () => {
    // 2023: the fourteenth day before November 7 is October 24 (rev. 2023 text). 2025: early voting
    // starts October 20, fourteen days before it is October 6. May 2027: early voting starts
    // Sunday, April 18; fourteen days before is Sunday, April 4; § 9-2 makes it Monday, April 5.
    expect(byKind(tracksOf(SELECTMAN, general('2023-11-07')), 'write_in').closesOn.value).toBe(
      '2023-10-24',
    );
    expect(byKind(tracksOf(SELECTMAN, general('2025-11-04')), 'write_in').closesOn.value).toBe(
      '2025-10-06',
    );
    expect(byKind(tracksOf(MAY_SELECTMAN, general('2027-05-03')), 'write_in').closesOn.value).toBe(
      '2027-04-05',
    );
  });

  it('registrar petitions follow the state primary', () => {
    // § 9-405(a)(2): the sixty-third day before August 11, 2026 is June 9 (the 2026 calendar).
    const petition = byKind(tracksOf(REGISTRARS, primary('2026-08-11')), 'party_primary');
    expect(petition.closesOn.value).toBe('2026-06-09');
    expect(byKind(tracksOf(REGISTRARS, general('2026-11-03')), 'independent').closesOn.value).toBe(
      '2026-08-05',
    );
  });

  it('no closing hour without a source', () => {
    for (const [o, contest] of [
      [SELECTMAN, primary('2025-09-09')],
      [SELECTMAN, general('2025-11-04')],
      [MAY_SELECTMAN, general('2025-05-05')],
      [REGISTRARS, primary('2026-08-11')],
      [REGISTRARS, general('2026-11-03')],
    ] as const) {
      for (const t of tracksOf(o, contest)) {
        expect(t.closesTime?.value, `${o.schedule} ${t.track}`).toBe('16:00');
        expect(t.closesTime?.citation.quote).toContain("four o'clock p.m.");
      }
    }
  });

  it('an id of another family throws', () => {
    const other = office('mayor', 'ct_state', 'ct_state_partisan');
    expect(() => ctMunicipalPart.contests({ office: other, year: 2025 }, ctHolidays)).toThrow(
      RangeError,
    );
    expect(() =>
      ctMunicipalPart.filingTracks({ office: other, contest: general('2025-11-04') }, ctHolidays),
    ).toThrow(RangeError);
  });

  it('the endorsement route is a note, not a track', () => {
    const plan = rules.runPlan('township-board', 'party_primary', '2025-07-01');
    expect(plan).not.toBeNull();
    if (plan === null) {
      return;
    }
    assertRunPlanTemplate(plan, 'CT');
    const collect = plan.steps.find((s) => s.id === 'collect_signatures');
    expect(collect?.note?.ruleCitation).toBe('Conn. Gen. Stat. § 9-390(a)');
    expect(collect?.note?.quote).toContain('the town committee of such party');
    expect(
      tracksOf(SELECTMAN, primary('2025-09-09')).filter((t) => t.track === 'party_primary'),
    ).toHaveLength(1);
  });

  it('run plan for a municipal party-primary filer', () => {
    const plan = rules.runPlan('township-board', 'party_primary', '2025-07-01');
    expect(RunPlanTemplateSchema.safeParse(plan).success).toBe(true);
    expect(plan?.steps.map((s) => [s.id, s.anchor])).toEqual([
      ['check_eligibility', null],
      ['choose_ballot_line', null],
      ['collect_signatures', 'petition_due'],
      ['prepare_declaration', 'closes_on'],
      ['register_committee', null],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ]);
  });

  it('run plans pass the shared check', () => {
    for (const type of CT_MUNI_RUN_PLAN_OFFICE_TYPES) {
      for (const track of ['party_primary', 'independent', 'write_in'] as const) {
        const plan = rules.runPlan(type, track, '2025-07-01');
        expect(plan, `${type} ${track}`).not.toBeNull();
        if (plan !== null) {
          assertRunPlanTemplate(plan, 'CT');
          expect(RunPlanTemplateSchema.safeParse(plan).success).toBe(true);
        }
      }
    }
    expect(rules.runPlan('school-board', 'party_primary', '2025-07-01')).toBeNull();
    expect(rules.runPlan('township-board', 'party_primary', '2020-07-01')).toBeNull();
  });
});
