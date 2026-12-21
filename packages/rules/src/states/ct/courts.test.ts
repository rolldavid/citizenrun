// Connecticut's courts family part, run alone on Connecticut's legal holidays, the statewide
// family's list (D-950): the federal list starts in 2019, and the judges' 2018 election is one of the
// three published years each rule needs. No fixture date moves over a holiday of either list. Every
// expected date is worked by hand from Conn. Const.
// art. V, § 4 and Conn. Gen. Stat. §§ 9-2, 9-163aa, 9-373a, 9-400, 9-404a, 9-405, 9-423, 9-453i and
// 45a-18, or read from the Secretary of the State's published calendars the fixtures reproduce, never
// from the module's output.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  CT_COURTS_DECLARED_RULES,
  CT_COURTS_FIXTURES,
  CT_COURTS_STATE_TEST_CASES,
} from '../../__fixtures__/ct/courts/index.ts';
import {
  PROBATE_DISTRICT,
  PROBATE_TOWN,
  type FixtureOffice,
} from '../../__fixtures__/ct/courts/offices.ts';
import {
  checkCitesStatute,
  checkCyclesPresent,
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
import type { ContestRef, OfficeRef, TrackKind, TrackOut } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  CT_COURT_PROBATE,
  CT_COURT_PROBATE_DISTRICT,
  CT_COURT_PROBATE_TOWN,
  CT_COURT_RUN_PLAN_TYPES,
  ctCourtsPart,
  ctProbateElectedIn,
} from './courts.ts';
import { ctHolidays } from './holidays.ts';

const rules = partRulesForTest('CT', ctCourtsPart, ctHolidays);

const suite: StateSuiteInput = {
  state: 'CT',
  rules,
  fixtures: CT_COURTS_FIXTURES,
  declaredRules: CT_COURTS_DECLARED_RULES,
  officialHosts: ['portal.ct.gov', 'cga.ct.gov'],
  partisanOfficeTypes: ['trial-judge'],
  partyPrimaryExempt: false,
};

const office = (fixture: FixtureOffice): OfficeRef => fixtureOffice('CT', fixture, 'test');
const DISTRICT = office(PROBATE_DISTRICT);
const TOWN = office(PROBATE_TOWN);

const primary = (date: string, party = 'democratic'): ContestRef => ({
  date,
  kind: 'primary',
  party,
});
const general = (date: string): ContestRef => ({ date, kind: 'general', party: null });

const tracksOf = (o: OfficeRef, contest: ContestRef) => rules.filingTracks({ office: o, contest });

function byKind(tracks: readonly TrackOut[], kind: TrackKind): TrackOut {
  const found = tracks.filter((t) => t.track === kind);
  expect(found, kind).toHaveLength(1);
  const [only] = found;
  if (only === undefined) {
    throw new Error(`no ${kind} track`);
  }
  return only;
}

const contestsOf = (o: OfficeRef, year: number) =>
  rules
    .contests({ office: o, year })
    .map((c) => `${c.date} ${c.kind}${c.party === null ? '' : ` ${c.party}`}`);

describe('CT courts part', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(() => {
      expect(checkMatchesCalendar(suite)).toEqual([]);
      expect(checkCitesStatute(suite)).toEqual([]);
      expect(checkValidFrom(suite)).toEqual([]);
      expect(checkThreeYearsAndRoll(suite)).toEqual([]);
      expect(checkCyclesPresent(suite)).toEqual([]);
      expect(checkOfficialSource(suite)).toEqual([]);
      expect(checkPartyAndIndependent(suite)).toEqual([]);
    });
    expect(await checkZoneProof(suite)).toEqual([]);
    // One declaration per (track set, track) pair the fixtures exercise.
    const exercised = new Set(
      CT_COURTS_FIXTURES.flatMap((fixture) =>
        fixture.cases.flatMap((c) => c.expect.map((t) => `${c.office.trackSet} ${t.track}`)),
      ),
    );
    expect([...exercised].sort()).toEqual(
      CT_COURTS_DECLARED_RULES.map((rule) => `${rule.trackSet} ${rule.track}`).sort(),
    );
    expect(CT_COURTS_STATE_TEST_CASES).toEqual([]);
  });

  it('ids carry the family prefix', () => {
    expect(ctCourtsPart.family).toBe('courts');
    expect(ctCourtsPart.schedules).toEqual([CT_COURT_PROBATE]);
    expect(ctCourtsPart.trackSets).toEqual([CT_COURT_PROBATE_DISTRICT, CT_COURT_PROBATE_TOWN]);
    // The pipeline's ct.courts test checks that the fragment names each id and no other.
    for (const id of [...ctCourtsPart.schedules, ...ctCourtsPart.trackSets]) {
      expect(id.startsWith('ct_court_'), id).toBe(true);
    }
  });

  it('three published years per rule', () => {
    for (const decl of CT_COURTS_DECLARED_RULES) {
      const years = new Set(
        CT_COURTS_FIXTURES.flatMap((f) =>
          f.cases
            .filter((c) => c.office.trackSet === decl.trackSet)
            .filter((c) => c.expect.some((t) => t.track === decl.track))
            .map((c) => c.contest.date.slice(0, 4)),
        ),
      );
      expect([...years].sort(), decl.id).toEqual(['2018', '2022', '2026']);
    }
  });

  it('probate judges every four years', async () => {
    await eachZone(() => {
      // Conn. Const. art. V, § 4: 1966 and quadrennially; the primary on the second Tuesday in
      // August (§ 9-423(a)) and the election on the Tuesday after the first Monday in November.
      const years = [2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026, 2027, 2028, 2029, 2030];
      for (const o of [DISTRICT, TOWN]) {
        expect(years.filter((y) => contestsOf(o, y).length > 0)).toEqual([2018, 2022, 2026, 2030]);
        expect(contestsOf(o, 2030)).toEqual([
          '2030-08-13 primary democratic',
          '2030-08-13 primary republican',
          '2030-11-05 general',
        ]);
      }
      expect(ctProbateElectedIn(1974)).toBe(true);
      expect(ctProbateElectedIn(2034)).toBe(true);
      expect(ctProbateElectedIn(2032)).toBe(false);
      // § 9-173: the greatest number of votes elects at the election; a primary nominates.
      const outright = rules
        .contests({ office: DISTRICT, year: 2026 })
        .map((c) => [c.kind, c.electsOutright]);
      expect(outright).toEqual([
        ['primary', false],
        ['primary', false],
        ['general', true],
      ]);
      expect(() => rules.contests({ office: DISTRICT, year: 2017 })).toThrow(RangeError);
    });
  });

  it('the primary petition is the party track', async () => {
    await eachZone(() => {
      // 2026: the primary is 11 August; the 77th day before it is 26 May and the 63rd 9 June.
      const district = byKind(tracksOf(DISTRICT, primary('2026-08-11')), 'party_primary');
      expect([
        district.petitionOpens?.value,
        district.petitionDue?.value,
        district.closesOn.value,
      ]).toEqual(['2026-05-26', '2026-06-09', '2026-06-09']);
      expect(district.signatures?.value).toEqual({ kind: 'percent_of_registered', percent: 5 });
      expect(district.signatures?.citation.citation).toBe('Conn. Gen. Stat. § 9-400(b)');
      expect(district.whereToFile?.value).toBe(
        'The registrars of voters of the towns in which the petition pages were circulated',
      );
      // One town: the registrars of the town, on the same 63rd day, from a day no statute fixes.
      const town = byKind(tracksOf(TOWN, primary('2026-08-11', 'republican')), 'party_primary');
      expect([town.petitionOpens, town.petitionDue?.value, town.closesOn.value]).toEqual([
        null,
        '2026-06-09',
        '2026-06-09',
      ]);
      expect(town.closesOn.citation.citation).toBe('Conn. Gen. Stat. § 9-405(a)(2)');
      expect(town.signatures?.citation.citation).toBe('Conn. Gen. Stat. § 9-406');
      // A primary contest has the petition only: the unaffiliated petition is the election's.
      expect(tracksOf(DISTRICT, primary('2026-08-11')).map((t) => t.track)).toEqual([
        'party_primary',
      ]);
    });
  });

  it('the convention route is a note, not a track', () => {
    const plan = rules.runPlan('trial-judge', 'party_primary', '2026-03-01');
    if (plan === null) {
      throw new Error('no plan');
    }
    assertRunPlanTemplate(plan, 'CT');
    const note = plan.steps.find((s) => s.id === 'collect_signatures')?.note;
    expect(note?.ruleCitation).toBe('Conn. Gen. Stat. § 9-400(b)');
    expect(note?.quote).toContain('fifteen per cent of the votes of the convention delegates');
    expect(note?.quote).toContain('judge of probate');
    for (const o of [DISTRICT, TOWN]) {
      const kinds = tracksOf(o, primary('2026-08-11')).map((t) => t.track);
      expect(kinds.filter((k) => k === 'party_primary')).toHaveLength(1);
    }
  });

  it('candidates of no party and write-ins', async () => {
    await eachZone(() => {
      for (const o of [DISTRICT, TOWN]) {
        // 2026: the 90th day before 3 November is 5 August; early voting starts 19 October, and
        // the write-in registration closes 14 days before it, on 5 October.
        const tracks = tracksOf(o, general('2026-11-03'));
        expect(tracks.map((t) => t.track)).toEqual(['independent', 'write_in']);
        const n = byKind(tracks, 'independent');
        expect([n.petitionDue?.value, n.closesOn.value]).toEqual(['2026-08-05', '2026-08-05']);
        expect(n.signatures?.value).toEqual({
          kind: 'percent_of_votes',
          percent: 1,
          base: 'last_same_office',
        });
        expect(n.closesOn.citation.citation).toBe('Conn. Gen. Stat. § 9-453i(a)');
        const w = byKind(tracks, 'write_in');
        expect([w.opensOn?.value, w.closesOn.value]).toEqual(['2026-08-05', '2026-10-05']);
        // 2022, before P.A. 23-178 and P.A. 23-5: the 90th and the 14th day before 8 November.
        const old = tracksOf(o, general('2022-11-08'));
        expect(byKind(old, 'independent').closesOn.citation.citation).toBe(
          'Conn. Gen. Stat. § 9-453i(a) (rev. 2023)',
        );
        expect(byKind(old, 'write_in').closesOn.value).toBe('2022-10-25');
      }
    });
  });

  it('no closing hour without a source', async () => {
    await eachZone(() => {
      for (const o of [DISTRICT, TOWN]) {
        for (const contest of [primary('2026-08-11'), general('2026-11-03')]) {
          for (const t of tracksOf(o, contest)) {
            expect(t.closesTime?.value, t.track).toBe('16:00');
            expect(t.closesTime?.citation.quote, t.track).toContain("four o'clock p.m.");
          }
        }
      }
    });
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      for (const o of [DISTRICT, TOWN]) {
        for (const year of [2018, 2022, 2026, 2030, 2034]) {
          for (const contest of rules.contests({ office: o, year })) {
            const kinds = tracksOf(o, contest).map((t) => t.track);
            expect(kinds.length, `${o.trackSet} ${contest.date}`).toBeGreaterThan(0);
            expect(new Set(kinds).size, `${o.trackSet} ${contest.date}`).toBe(kinds.length);
          }
        }
        // No judge is elected in 2024 or in an odd year.
        expect(tracksOf(o, general('2024-11-05'))).toEqual([]);
        expect(tracksOf(o, general('2027-11-02'))).toEqual([]);
      }
      // The part serves 2018 and later.
      expect(() => tracksOf(DISTRICT, general('2014-11-04'))).toThrow(RangeError);
    });
  });

  it('the write-in deadline first meets Columbus Day in 2034', () => {
    // 2034: the election is 7 November, early voting starts 23 October and the 14th day before it
    // is Monday 9 October, the second Monday of October; § 9-2 makes the last day 10 October.
    const w = byKind(tracksOf(DISTRICT, general('2034-11-07')), 'write_in');
    expect(w.closesOn.value).toBe('2034-10-10');
    // 2030: the 14th day before 21 October is Monday 7 October; Columbus Day is 14 October.
    expect(byKind(tracksOf(DISTRICT, general('2030-11-05')), 'write_in').closesOn.value).toBe(
      '2030-10-07',
    );
  });

  it('results have no computable certification day', () => {
    expect(
      rules.certificationDate({ office: DISTRICT, contest: general('2026-11-03') }),
    ).toBeNull();
  });

  it('run plans pass the shared check', () => {
    expect(ctCourtsPart.runPlanOfficeTypes).toEqual(CT_COURT_RUN_PLAN_TYPES);
    for (const type of CT_COURT_RUN_PLAN_TYPES) {
      for (const t of ['party_primary', 'independent', 'write_in'] as const) {
        const plan = rules.runPlan(type, t, '2026-03-01');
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
      expect(rules.runPlan(type, null, '2026-03-01')).toBeNull();
      expect(rules.runPlan(type, 'party_primary', '2017-12-31')).toBeNull();
    }
    expect(rules.runPlan('state-appellate-judge', 'party_primary', '2026-03-01')).toBeNull();
  });

  it('run plan for an unaffiliated filer', () => {
    const plan = rules.runPlan('trial-judge', 'independent', '2026-03-01');
    if (plan === null) {
      throw new Error('no plan');
    }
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
    // Only the party candidate's plan quotes the convention route.
    expect(plan.steps.find((s) => s.id === 'collect_signatures')?.note).toBeNull();
  });
});
