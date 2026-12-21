// Connecticut's composed module (D-950, D-951): every family's fixtures through the shared checker
// with the state's own holidays (Conn. Gen. Stat. § 1-4, applied by § 9-2), and the state's own
// cases through the composed module. Every expected date is written by hand from the cited
// sections and the Secretary of the State's published calendars, never read from the module: the
// state primary on the second Tuesday in August (§ 9-423(a)), 13 August 2024 and 11 August 2026;
// the state election on the Tuesday after the first Monday in November, 5 November 2024 and
// 3 November 2026; the November municipal election on the same Tuesday of the odd years
// (§ 9-164(a)), 4 November 2025; the May municipal election on the first Monday in May, 3 May 2027;
// the town committee primary on the first Tuesday in March of the even years (§ 9-425), 3 March 2026.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { CT_DECLARED_RULES, CT_FIXTURES, CT_STATE_TEST_CASES } from '../__fixtures__/ct/index.ts';
import { PROBATE_DISTRICT, PROBATE_TOWN } from '../__fixtures__/ct/courts/offices.ts';
import {
  FIRST_SELECTMAN,
  MAY_FIRST_SELECTMAN,
  TOWN_REGISTRARS,
} from '../__fixtures__/ct/municipal/offices.ts';
import { TOWN_COMMITTEE_MEMBER } from '../__fixtures__/ct/party/offices.ts';
import { TOWN_BOARD } from '../__fixtures__/ct/schools/offices.ts';
import { GOVERNOR, STATE_HOUSE, STATE_SENATE } from '../__fixtures__/ct/statewide/offices.ts';
import { fixtureOffice, runStateRulesSuite } from '../testing/check-fixtures.ts';
import { partRulesForTest } from '../testing/part.ts';
import type { ContestRef, OfficeRef, RulesFixture, TrackKind, TrackOut } from '../types.ts';
import { ctRules } from './ct.ts';
import { ctCountiesPart } from './ct/counties.ts';
import { ctCourtsPart } from './ct/courts.ts';
import { ctHolidays } from './ct/holidays.ts';
import { ctMunicipalPart } from './ct/municipal.ts';
import { ctPartyPart } from './ct/party.ts';
import { ctSchoolsPart } from './ct/schools.ts';
import { ctSpecialDistrictsPart } from './ct/special-districts.ts';
import { ctStatewidePart } from './ct/statewide.ts';
import { assertRunPlanTemplate } from './run-plan-table.ts';

const PARTS = [
  ctStatewidePart,
  ctCountiesPart,
  ctMunicipalPart,
  ctSchoolsPart,
  ctSpecialDistrictsPart,
  ctCourtsPart,
  ctPartyPart,
] as const;

const STATE_ONLY: ReadonlySet<string> = new Set(CT_STATE_TEST_CASES);
const fixtures: readonly RulesFixture[] = CT_FIXTURES.map((fixture) => ({
  ...fixture,
  cases: fixture.cases.filter((fixtureCase) => !STATE_ONLY.has(fixtureCase.id)),
}));

runStateRulesSuite({
  state: 'CT',
  rules: ctRules,
  fixtures,
  declaredRules: CT_DECLARED_RULES,
  // The Secretary of the State and the General Assembly.
  officialHosts: ['portal.ct.gov', 'cga.ct.gov'],
  // Every office nominated at a party primary or by a nominating petition: the statewide officers,
  // the legislators and the members of Congress (§§ 9-400, 9-453i), the town and city officers
  // (§§ 9-405, 9-453i), the boards of education and the judges of probate. A town committee member
  // is chosen at the party's primary only (§ 9-425), so has no independent filer.
  partisanOfficeTypes: [
    ...ctStatewidePart.runPlanOfficeTypes,
    'us-senate',
    'us-house',
    ...ctMunicipalPart.runPlanOfficeTypes,
    ...ctSchoolsPart.runPlanOfficeTypes,
    ...ctCourtsPart.runPlanOfficeTypes,
  ],
  partyPrimaryExempt: false,
});

const office = (fixture: RulesFixture['cases'][number]['office'], id: string): OfficeRef =>
  fixtureOffice('CT', fixture, id);

const primary = (date: string, party: string | null = 'democratic'): ContestRef => ({
  date,
  kind: 'primary',
  party,
});
const general = (date: string): ContestRef => ({ date, kind: 'general', party: null });

function contestRows(o: OfficeRef, year: number): string[] {
  return ctRules
    .contests({ office: o, year })
    .map((c) => `${c.date} ${c.kind}${c.party === null ? '' : ` ${c.party}`}`);
}

const dates = (out: readonly TrackOut[]) =>
  out.map((t) => [
    t.track,
    t.opensOn?.value ?? null,
    t.closesOn.value,
    t.petitionDue?.value ?? null,
  ]);

function byKind(o: OfficeRef, contest: ContestRef, kind: TrackKind): TrackOut {
  const found = ctRules.filingTracks({ office: o, contest }).filter((t) => t.track === kind);
  const [only] = found;
  if (only === undefined || found.length !== 1) {
    throw new Error(`expected one ${kind} track, got ${String(found.length)}`);
  }
  return only;
}

describe('Connecticut composed rules', () => {
  it('the module composes every family part with the state holidays', () => {
    expect(ctRules.state).toBe('CT');
    expect(ctRules.schedules).toEqual(PARTS.flatMap((part) => part.schedules));
    expect(ctRules.trackSets).toEqual(PARTS.flatMap((part) => part.trackSets));
    expect(ctRules.holidays(2026)).toEqual(ctHolidays(2026));
    expect(ctRules.holidays(2018)).toEqual(ctHolidays(2018));
  });

  it("every family's fixtures reproduce the published calendars", () => {
    // The shared suite above runs every fixture; here, each family contributes its own.
    const families = PARTS.map(
      (part) =>
        CT_FIXTURES.filter((fixture) =>
          [...fixture.contests, ...fixture.cases].some((c) =>
            part.trackSets.includes(c.office.trackSet),
          ),
        ).length,
    );
    // Statewide 6, counties 0, municipal 10, schools 5, special districts 0, courts 7, party 5:
    // the counties and special-districts families elect no office a calendar dates.
    expect(families).toEqual([6, 0, 10, 5, 0, 7, 5]);
    expect(CT_FIXTURES).toHaveLength(33);
  });

  it("the state's holidays move the cases the families left", async () => {
    // No family listed a case for the state test: each family test that has fixtures already runs
    // on Connecticut's own holidays, so each case gives the same tracks through the composed module
    // as through its own part alone.
    expect(CT_STATE_TEST_CASES).toEqual([]);
    await eachZone(() => {
      let checked = 0;
      for (const fixture of CT_FIXTURES) {
        for (const fixtureCase of fixture.cases) {
          const o = office(fixtureCase.office, fixtureCase.id);
          const part = PARTS.find((p) => p.trackSets.includes(fixtureCase.office.trackSet));
          if (part === undefined) {
            throw new Error(`no part answers ${fixtureCase.office.trackSet}`);
          }
          const alone = partRulesForTest('CT', part, ctHolidays);
          expect(
            dates(ctRules.filingTracks({ office: o, contest: fixtureCase.contest })),
            fixtureCase.id,
          ).toEqual(dates(alone.filingTracks({ office: o, contest: fixtureCase.contest })));
          checked += 1;
        }
      }
      expect(checked).toBeGreaterThan(50);
    });
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      let checked = 0;
      for (const fixture of CT_FIXTURES) {
        for (const fixtureCase of fixture.cases) {
          const kinds = ctRules
            .filingTracks({
              office: office(fixtureCase.office, fixtureCase.id),
              contest: fixtureCase.contest,
            })
            .map((t) => t.track);
          expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
          checked += 1;
        }
        for (const contest of fixture.contests) {
          const o = office(contest.office, contest.id);
          for (const out of ctRules.contests({ office: o, year: contest.year })) {
            const kinds = ctRules
              .filingTracks({
                office: o,
                contest: { date: out.date, kind: out.kind, party: out.party },
              })
              .map((t) => t.track);
            expect(new Set(kinds).size, contest.id).toBe(kinds.length);
            checked += 1;
          }
        }
      }
      expect(checked).toBeGreaterThan(50);
    });
  });

  it('statewide officers in gubernatorial years, legislators every even year', async () => {
    await eachZone(() => {
      // Conn. Const. art. IV, § 1 and § 9-181: four-year terms, elected in 2022, 2026 and 2030;
      // art. III, § 10: two-year terms for both chambers.
      const governor = office(GOVERNOR, 'governor');
      expect(contestRows(governor, 2024)).toEqual([]);
      expect(contestRows(governor, 2026)).toEqual([
        '2026-08-11 primary democratic',
        '2026-08-11 primary republican',
        '2026-11-03 general',
      ]);
      expect(contestRows(governor, 2028)).toEqual([]);
      for (const member of [STATE_SENATE, STATE_HOUSE]) {
        expect(contestRows(office(member, member.templateKey), 2024)).toEqual([
          '2024-08-13 primary democratic',
          '2024-08-13 primary republican',
          '2024-11-05 general',
        ]);
      }
    });
  });

  it('the state election: primary petition, nominating petition and write-in', async () => {
    await eachZone(() => {
      const governor = office(GOVERNOR, 'governor');
      // The 2026 calendar: forms from Tuesday 28 April (§ 9-404a), the petition to the registrars by
      // 4:00 p.m. on Tuesday 9 June (the 63rd day before 11 August, § 9-400(b)).
      const primaryTrack = byKind(governor, primary('2026-08-11'), 'party_primary');
      expect([
        primaryTrack.petitionOpens?.value ?? null,
        primaryTrack.petitionDue?.value ?? null,
        primaryTrack.closesOn.value,
        primaryTrack.closesTime?.value ?? null,
      ]).toEqual(['2026-04-28', '2026-06-09', '2026-06-09', '16:00']);
      // The nominating petition by Wednesday 5 August (the 90th day before 3 November, § 9-453i)
      // and the write-in registration by Monday 5 October (the 14th day before early voting
      // begins on the 15th day before the election, § 9-373a, § 9-163aa).
      expect(byKind(governor, general('2026-11-03'), 'independent').closesOn.value).toBe(
        '2026-08-05',
      );
      expect(byKind(governor, general('2026-11-03'), 'write_in').closesOn.value).toBe('2026-10-05');
    });
  });

  it('distinguishes the first possible nominating forms, town close and earlier state submission', () => {
    for (const [ref, election, first, clerk] of [
      [FIRST_SELECTMAN, '2027-11-02', '2027-01-04', '2027-08-04'],
      [MAY_FIRST_SELECTMAN, '2027-05-03', '2027-01-04', '2027-02-02'],
      [TOWN_BOARD, '2027-11-02', '2027-01-04', '2027-08-04'],
      [TOWN_REGISTRARS, '2028-11-07', '2028-01-03', '2028-08-09'],
      [STATE_HOUSE, '2028-11-07', '2028-01-03', '2028-08-09'],
      [PROBATE_DISTRICT, '2030-11-05', '2030-01-02', '2030-08-07'],
    ] as const) {
      const o = office(ref, ref.templateKey);
      const independent = byKind(o, general(election), 'independent');
      expect(independent.opensOn).toBeNull();
      expect(independent.petitionOpens?.value).toBe(first);
      expect(independent.petitionOpens?.citation.citation).toBe('Conn. Gen. Stat. § 9-453b');
      expect(independent.petitionDue?.value).toBe(clerk);
      expect(independent.closesOn.value).toBe(clerk);
      expect(independent.closesOn.citation.quote).toContain('ninety-seventh day');
      expect(independent.whereToFile?.value).toContain('Secretary of the State, submit earlier');
      expect(byKind(o, general(election), 'write_in').petitionOpens).toBeNull();
    }
    const selectman = office(FIRST_SELECTMAN, 'municipal');
    expect(byKind(selectman, primary('2027-09-14'), 'party_primary').petitionOpens).toBeNull();
    expect(byKind(selectman, general('2025-11-04'), 'independent').petitionOpens).toBeNull();
    expect(
      ctRules.filingTracks({
        office: selectman,
        contest: { kind: 'special', date: '2027-11-02', party: null },
      }),
    ).toEqual([]);
  });

  it('a write-in deadline on Columbus Day moves to the next day', async () => {
    await eachZone(() => {
      // 2034: the election is Tuesday 7 November; 29 days earlier is Monday 9 October, the second
      // Monday of October (1 October 2034 is a Sunday), Columbus Day under § 1-4; § 9-2 makes the
      // last day the day following, Tuesday 10 October. The federal list would give the same day;
      // the state's list is the one the module applies.
      const governor = office(GOVERNOR, 'governor');
      expect(ctRules.holidays(2034).holidays.map((h) => h.date)).toContain('2034-10-09');
      expect(byKind(governor, general('2034-11-07'), 'write_in').closesOn.value).toBe('2034-10-10');
    });
  });

  it('town and city offices in the odd years, May towns on their own day', async () => {
    await eachZone(() => {
      // § 9-164(a): the Tuesday after the first Monday in November of the odd years; § 9-423(b):
      // the municipal primary on the 56th day before it, Tuesday 9 September 2025.
      const selectman = office(FIRST_SELECTMAN, 'first selectman');
      expect(contestRows(selectman, 2024)).toEqual([]);
      expect(contestRows(selectman, 2025)).toEqual([
        '2025-09-09 primary democratic',
        '2025-09-09 primary republican',
        '2025-11-04 general',
      ]);
      // The primary petition 34 days before the primary, Wednesday 6 August 2025 (§ 9-405(a)(1)),
      // and the nominating petition 90 days before the election, the same day (§ 9-453i).
      expect(
        byKind(selectman, primary('2025-09-09'), 'party_primary').petitionDue?.value ?? null,
      ).toBe('2025-08-06');
      expect(byKind(selectman, general('2025-11-04'), 'independent').closesOn.value).toBe(
        '2025-08-06',
      );
      // Union's May election, the first Monday in May 2027 (3 May): the write-in registration's
      // 28th day before it is Sunday 4 April, so § 9-2 makes the last day Monday 5 April, as the
      // Secretary's May 2027 calendar prints.
      const may = office(MAY_FIRST_SELECTMAN, 'union first selectman');
      expect(contestRows(may, 2027).filter((row) => row.endsWith('general'))).toEqual([
        '2027-05-03 general',
      ]);
      expect(byKind(may, general('2027-05-03'), 'write_in').closesOn.value).toBe('2027-04-05');
    });
  });

  it('registrars of voters at the state election', async () => {
    await eachZone(() => {
      // § 9-190a: registrars elected at the state election of 1964 and biennially thereafter.
      const registrars = office(TOWN_REGISTRARS, 'town registrars');
      expect(contestRows(registrars, 2024)).toEqual([
        '2024-08-13 primary democratic',
        '2024-08-13 primary republican',
        '2024-11-05 general',
      ]);
      expect(contestRows(registrars, 2025)).toEqual([]);
    });
  });

  it('boards of education on the municipal ballot', async () => {
    await eachZone(() => {
      const board = office(TOWN_BOARD, 'town board');
      expect(contestRows(board, 2025)).toEqual([
        '2025-09-09 primary democratic',
        '2025-09-09 primary republican',
        '2025-11-04 general',
      ]);
      expect(contestRows(board, 2026)).toEqual([]);
    });
  });

  it('judges of probate every fourth year from 2018', async () => {
    await eachZone(() => {
      // Conn. Const. art. V, § 4 and § 45a-18(b): four-year terms, elected in 2018, 2022 and 2026.
      for (const judge of [
        office(PROBATE_DISTRICT, 'probate district'),
        office(PROBATE_TOWN, 'probate town'),
      ]) {
        expect(contestRows(judge, 2024)).toEqual([]);
        expect(contestRows(judge, 2026)).toEqual([
          '2026-08-11 primary democratic',
          '2026-08-11 primary republican',
          '2026-11-03 general',
        ]);
      }
      // The 2022 calendar: nominating petitions by Wednesday 10 August, write-in from that day to
      // Tuesday 25 October (the 14th day before 8 November, before P.A. 23-5).
      const district = office(PROBATE_DISTRICT, 'probate district');
      expect(
        dates(ctRules.filingTracks({ office: district, contest: general('2022-11-08') })),
      ).toEqual([
        ['independent', null, '2022-08-10', '2022-08-10'],
        ['write_in', '2022-08-10', '2022-10-25', null],
      ]);
    });
  });

  it('town committee members at the March primary', async () => {
    await eachZone(() => {
      // § 9-425: the first Tuesday in March of the even years, 3 March 2026, one primary of the
      // office's own party (the seat sits on a party jurisdiction); the petition by Wednesday
      // 28 January, the 34th day before it (§ 9-405(a)(1)).
      const member = office(TOWN_COMMITTEE_MEMBER, 'town committee');
      expect(contestRows(member, 2026)).toEqual(['2026-03-03 primary']);
      expect(contestRows(member, 2025)).toEqual([]);
      const track = byKind(member, primary('2026-03-03', null), 'party_primary');
      expect(track.petitionDue?.value ?? null).toBe('2026-01-28');
      expect(
        ctRules
          .filingTracks({ office: member, contest: primary('2026-03-03', null) })
          .map((t) => t.track),
      ).toEqual(['party_primary']);
    });
  });

  it('holidays carry citations', async () => {
    await eachZone(() => {
      const holidays = ctRules.holidays(2026).holidays;
      // § 1-4: twelve days fall in 2026; Independence Day is a Saturday, so the Friday immediately
      // preceding, 3 July, is the legal holiday.
      expect(holidays.map((h) => h.date)).toEqual([
        '2026-01-01',
        '2026-01-19',
        '2026-02-12',
        '2026-02-16',
        '2026-05-25',
        '2026-06-19',
        '2026-07-03',
        '2026-09-07',
        '2026-10-12',
        '2026-11-11',
        '2026-12-25',
      ]);
      for (const holiday of holidays) {
        expect(holiday.citation.citation, holiday.name).toMatch(/^Conn\. Gen\. Stat\. § 1-4/);
        expect(holiday.citation.quote.length, holiday.name).toBeGreaterThan(0);
      }
    });
  });

  it('every run plan passes the shared check', async () => {
    await eachZone(() => {
      const kinds: readonly (TrackKind | null)[] = [
        'party_primary',
        'incumbent',
        'independent',
        'nonpartisan',
        'write_in',
        null,
      ];
      let templates = 0;
      for (const part of PARTS) {
        const alone = partRulesForTest('CT', part, ctHolidays);
        for (const officeTypeId of part.runPlanOfficeTypes) {
          for (const kind of kinds) {
            const template = ctRules.runPlan(officeTypeId, kind, '2026-04-01');
            expect(template, `${officeTypeId} ${String(kind)}`).toEqual(
              alone.runPlan(officeTypeId, kind, '2026-04-01'),
            );
            if (template !== null) {
              assertRunPlanTemplate(template, 'CT');
              templates += 1;
            }
          }
        }
      }
      expect(templates).toBeGreaterThan(20);
    });
  });

  it('the convention route is a note, not a track', () => {
    // § 9-400(a): a party's convention endorses; a candidate with fifteen per cent of a roll call
    // files a certificate; every other candidate files the primary petition, the one track.
    const plan = ctRules.runPlan('governor', 'party_primary', '2026-04-01');
    if (plan === null) {
      throw new Error('no party_primary run plan for governor');
    }
    assertRunPlanTemplate(plan, 'CT');
    expect(plan.steps.find((s) => s.id === 'collect_signatures')?.note?.ruleCitation).toBe(
      'Conn. Gen. Stat. § 9-400(a)',
    );
    expect(ctRules.runPlan('trial-judge', 'party_primary', '2026-04-01')).not.toBeNull();
    expect(ctRules.runPlan('party-precinct-committee', 'independent', '2026-04-01')).toBeNull();
  });

  it('no computed date in a fixture', () => {
    // D-380: data/wave-dates.yaml's Connecticut row (basis computed_from_statute) opens
    // 2028-01-03, and no 2028 calendar has been published.
    for (const fixture of CT_FIXTURES) {
      const text = JSON.stringify(fixture);
      expect(text, fixture.source.url).not.toContain('2028-01-03');
      expect(text, fixture.source.url).not.toMatch(/2028-\d\d-\d\d/);
    }
  });
});
