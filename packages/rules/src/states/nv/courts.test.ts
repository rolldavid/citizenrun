import { describe, expect, it } from 'vitest';
import { NV_COURTS_FIXTURES } from '../../__fixtures__/nv/courts/index.ts';
import {
  APPEALS_DEPARTMENT_1,
  CLARK_DEPARTMENT_1,
  SUPREME_SEAT_A,
  SUPREME_SEAT_B,
  SUPREME_SEAT_C,
} from '../../__fixtures__/nv/courts/offices.ts';
import type { StateHolidays } from '../../compose.ts';
import { fixtureOffice, runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  FIRST_SERVED_DATE,
  NV_COURT_APPEALS,
  NV_COURT_DISTRICT,
  NV_COURT_JP,
  NV_COURT_JUDICIAL,
  NV_COURT_MUNICIPAL,
  NV_COURT_MUNICIPAL_FILING,
  NV_COURT_SUPREME,
  nvCourtsPart,
  primaryDay,
} from './courts.ts';

/** The part alone, with the federal holidays (a family other than the statewide one gives none). */
const rules = partRulesForTest('NV', nvCourtsPart);

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'nv.nv_court_judicial.nonpartisan',
    trackSet: NV_COURT_JUDICIAL,
    track: 'nonpartisan',
    // NRS 293.177(1)(a) opens the period on the first Monday in January, New Year's Day in 2024,
    // when NRS 236.015(2) closes every office: the Reno City Clerk's 2024 page opens it on 2 January.
    rolled: {
      caseId: 'nv-2024-supreme-court-seat-c-filing',
      field: 'opensOn',
      unrolled: '2024-01-01',
      direction: 'next_business_day',
    },
  },
];

describe('the courts part', () => {
  runStateRulesSuite({
    state: 'NV',
    rules,
    fixtures: NV_COURTS_FIXTURES,
    declaredRules,
    officialHosts: ['reno.gov', 'clarkcountynv.gov', 'leg.state.nv.us'],
    // Every judicial office is nonpartisan (NRS 293.195(1)).
    partisanOfficeTypes: [],
    partyPrimaryExempt: false,
  });
});

type FixtureOffice = typeof SUPREME_SEAT_A;

/** A whole office ref of the part's offices, as the fragment writes them. */
function office(fixture: FixtureOffice, overrides: Partial<OfficeRef> = {}): OfficeRef {
  return {
    state: 'NV',
    templateKey: fixture.templateKey,
    officeTypeId: fixture.officeTypeId,
    jurisdictionKind: fixture.jurisdictionKind ?? 'state',
    countyGeoid: fixture.countyGeoid ?? null,
    partisan: false,
    schedule: fixture.schedule,
    trackSet: fixture.trackSet,
    staggerGroup: null,
    termYears: 6,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
    ...overrides,
  };
}

const seatA = office(SUPREME_SEAT_A);
const seatB = office(SUPREME_SEAT_B);
const seatC = office(SUPREME_SEAT_C);
const appeals1 = office(APPEALS_DEPARTMENT_1);
const clark1 = office(CLARK_DEPARTMENT_1);
const fifthDistrict = office(CLARK_DEPARTMENT_1, { templateKey: 'district-court-judges-5' });
const washoe2 = office(CLARK_DEPARTMENT_1, { templateKey: 'district-court-judge-2-department-2' });
const DERIVED = {
  first: 2022,
  every: 6,
  citation: {
    citation: 'a derived cycle',
    sourceUrl:
      'https://www.clarkcountynv.gov/assets/documents/government/departments/elections/officesup-jud-2022.pdf',
    quote: 'Justice of the Peace, Las Vegas Township, Dept. 3',
    validFrom: FIRST_SERVED_DATE,
    validTo: null,
  },
};
const justiceOfThePeace = office(CLARK_DEPARTMENT_1, {
  templateKey: 'justice-of-the-peace',
  officeTypeId: 'justice-of-the-peace',
  jurisdictionKind: 'county',
  countyGeoid: '32003',
  schedule: NV_COURT_JP,
  derivedCycle: DERIVED,
});
const municipal = office(CLARK_DEPARTMENT_1, {
  templateKey: 'municipal-judge',
  jurisdictionKind: 'city',
  countyGeoid: '32003',
  termYears: null,
  schedule: NV_COURT_MUNICIPAL,
  trackSet: NV_COURT_MUNICIPAL_FILING,
});

function primary(date: string): ContestRef {
  return { date, kind: 'primary', party: null };
}

function generalYears(o: OfficeRef, from: number, to: number): number[] {
  const out: number[] = [];
  for (let year = from; year <= to; year++) {
    if (rules.contests({ office: o, year }).some((c) => c.kind === 'general')) {
      out.push(year);
    }
  }
  return out;
}

describe('Nevada courts part', () => {
  it('fixtures reproduce the published calendars', () => {
    const [p, g] = rules.contests({ office: seatB, year: 2026 });
    expect([p?.date, p?.kind, g?.date, g?.kind]).toEqual([
      '2026-06-09',
      'primary',
      '2026-11-03',
      'general',
    ]);
    expect(NV_COURTS_FIXTURES.map((f) => f.source.sha256)).toEqual([
      '4953a9ca0299b16b2fb49d62ceabd80a042ce26f0f1c117b3d488db078990551',
      '4c55ea853ba6202d160fb60a77a14864f95133a204ce96d430af792cc036678d',
      '38a7a1ada197cc37eec3eeb983fc7d87c65f86c5e8de0a6e5fb51c45cde30007',
    ]);
  });

  it('ids carry the family prefix', () => {
    expect(nvCourtsPart.family).toBe('courts');
    expect(nvCourtsPart.schedules).toEqual([
      NV_COURT_SUPREME,
      NV_COURT_APPEALS,
      NV_COURT_DISTRICT,
      NV_COURT_JP,
      NV_COURT_MUNICIPAL,
    ]);
    expect(nvCourtsPart.trackSets).toEqual([NV_COURT_JUDICIAL, NV_COURT_MUNICIPAL_FILING]);
    // Each id is named by an entry of data/templates/nv/courts.yaml: the pipeline's family test
    // (stages/pilots/nv.courts.test.ts) checks that, since this package reads no file.
    for (const id of [...nvCourtsPart.schedules, ...nvCourtsPart.trackSets]) {
      expect(id.startsWith('nv_court_')).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of NV_COURTS_FIXTURES) {
      for (const item of fixture.contests) {
        const o = fixtureOffice('NV', item.office, item.id);
        for (const out of rules.contests({ office: o, year: item.year })) {
          const kinds = rules
            .filingTracks({
              office: o,
              contest: { date: out.date, kind: out.kind, party: out.party },
            })
            .map((t) => t.track);
          expect(new Set(kinds).size).toBe(kinds.length);
        }
      }
      for (const item of fixture.cases) {
        const o = fixtureOffice('NV', item.office, item.id);
        const kinds = rules.filingTracks({ office: o, contest: item.contest }).map((t) => t.track);
        expect(new Set(kinds).size).toBe(kinds.length);
      }
    }
  });

  it('run plans pass the shared check', () => {
    expect(nvCourtsPart.runPlanOfficeTypes).toEqual([
      'state-appellate-judge',
      'trial-judge',
      'justice-of-the-peace',
    ]);
    const tracks: (TrackKind | null)[] = ['nonpartisan', null];
    let checked = 0;
    for (const officeTypeId of nvCourtsPart.runPlanOfficeTypes) {
      for (const track of tracks) {
        const plan = rules.runPlan(officeTypeId, track, '2026-01-05');
        expect(plan, `${officeTypeId} ${String(track)}`).not.toBeNull();
        if (plan !== null) {
          checked += 1;
          expect(() => {
            assertRunPlanTemplate(plan, 'NV');
          }).not.toThrow();
        }
      }
    }
    expect(checked).toBe(6);
  });

  it('run plan for a judicial filer', () => {
    const plan = rules.runPlan('trial-judge', 'nonpartisan', '2026-01-05');
    expect(plan?.steps.map((s) => [s.id, s.when, s.anchor, s.formKinds])).toEqual([
      ['check_eligibility', 'always', null, []],
      ['choose_ballot_line', 'partisan', null, []],
      ['collect_signatures', 'signatures', 'petition_due', ['petition']],
      ['prepare_declaration', 'always', 'closes_on', ['declaration']],
      ['pay_filing_fee', 'fee', 'closes_on', []],
      ['file_paperwork', 'always', 'closes_on', []],
      ['confirm_on_ballot', 'always', null, []],
    ]);
    expect(plan?.steps[0]?.note?.ruleCitation).toBe('NRS 3.060(1)');
    expect(plan?.steps[3]?.note?.ruleCitation).toBe('NRS 293.177(1); NRS 293.256; NRS 293.2565(1)');
    expect(
      rules.runPlan('state-appellate-judge', null, '2026-01-05')?.steps[0]?.note?.ruleCitation,
    ).toBe('NRS 2.020(1)');
    expect(
      rules.runPlan('justice-of-the-peace', null, '2026-01-05')?.steps[0]?.note?.ruleCitation,
    ).toBe('NRS 4.010(1)');
    // No party line, no petition and no other office type has a plan of this part.
    expect(rules.runPlan('trial-judge', 'party_primary', '2026-01-05')).toBeNull();
    expect(rules.runPlan('trial-judge', 'independent', '2026-01-05')).toBeNull();
    expect(rules.runPlan('county-commission', 'nonpartisan', '2026-01-05')).toBeNull();
    expect(rules.runPlan('trial-judge', 'nonpartisan', '2021-12-31')).toBeNull();
  });

  it('judicial offices file earlier', () => {
    // The judicial period of NRS 293.177(1)(a) runs in January; every other office files from the
    // first Monday in March (NRS 293.177(1)(b)), 2 March in 2026.
    const [declaration] = rules.filingTracks({ office: clark1, contest: primary('2026-06-09') });
    expect(declaration).toMatchObject({ track: 'nonpartisan' });
    expect([declaration?.opensOn?.value, declaration?.closesOn.value]).toEqual([
      '2026-01-05',
      '2026-01-16',
    ]);
    expect((declaration?.closesOn.value ?? '9999') < '2026-03-02').toBe(true);
    expect(declaration?.closesTime).toMatchObject({ value: '17:00' });
    expect(declaration?.closesTime?.citation.quote).toContain('not later than 5 p.m.');
    expect(declaration?.closesOn.citation.citation).toBe('NRS 293.177(1)(a)');
    expect(declaration?.signatures?.value).toEqual({ kind: 'none' });
    expect(declaration?.signatures?.citation.citation).toBe('NRS 293.177(1)');
  });

  it('for 2022 only, the judicial period ran in March', () => {
    const [declaration] = rules.filingTracks({ office: appeals1, contest: primary('2022-06-14') });
    expect([declaration?.opensOn?.value, declaration?.closesOn.value]).toEqual([
      '2022-03-07',
      '2022-03-18',
    ]);
    expect(declaration?.closesOn.citation.validTo).toBe('2022-12-31');
    expect(declaration?.closesOn.citation.sourceUrl).toContain('Statutes/33rdSS2021');
    // 18 March 2022 was a Friday; seven days counting no weekend: 21 to 25 and 28, 29 March.
    expect(declaration?.withdrawalDeadline?.value).toBe('2022-03-29');
  });

  it('an opening day on which the offices close moves to the next business day', () => {
    // 2024: the first Monday in January is New Year's Day.
    const [y2024] = rules.filingTracks({ office: seatC, contest: primary('2024-06-11') });
    expect(y2024?.opensOn?.value).toBe('2024-01-02');
    expect(y2024?.opensOn?.citation.citation).toBe('NRS 236.015(2)');
    expect(y2024?.closesOn.value).toBe('2024-01-12');
    // 15 January 2024 is Martin Luther King, Jr. Day: 16 to 19 and 22 to 24 January.
    expect(y2024?.withdrawalDeadline?.value).toBe('2024-01-24');
    // 2034: 1 January is a Sunday, so Monday 2 January is the observed holiday.
    const [y2034] = rules.filingTracks({ office: seatA, contest: primary('2034-06-13') });
    expect([y2034?.opensOn?.value, y2034?.closesOn.value]).toEqual(['2034-01-03', '2034-01-13']);
    // 2030: no holiday on the opening Monday; 21 January is Martin Luther King, Jr. Day.
    const [y2030] = rules.filingTracks({ office: seatC, contest: primary('2030-06-11') });
    expect([
      y2030?.opensOn?.value,
      y2030?.closesOn.value,
      y2030?.withdrawalDeadline?.value,
    ]).toEqual(['2030-01-07', '2030-01-18', '2030-01-30']);
    expect(y2030?.opensOn?.citation.citation).toBe('NRS 293.177(1)(a)');
  });

  it('a holiday on the closing day moves it to the next business day', () => {
    const holidays: StateHolidays = (year) => ({
      state: 'NV',
      year,
      holidays:
        year === 2026
          ? [
              {
                date: '2026-01-16',
                name: 'a test holiday',
                citation: {
                  citation: 'NRS 236.015(1)',
                  sourceUrl: 'https://www.leg.state.nv.us/NRS/NRS-236.html',
                  quote: 'The following days are declared to be legal holidays',
                  validFrom: FIRST_SERVED_DATE,
                  validTo: null,
                },
              },
            ]
          : [],
    });
    const [declaration] = nvCourtsPart.filingTracks(
      { office: seatB, contest: primary('2026-06-09') },
      holidays,
    );
    expect([declaration?.closesOn.value, declaration?.closesOn.citation.citation]).toEqual([
      '2026-01-19',
      'NRS 293.1275(2)',
    ]);
    // Seven days after Monday 19 January, counting no weekend: 20 to 23 and 26 to 28 January.
    expect(declaration?.withdrawalDeadline?.value).toBe('2026-01-28');
  });

  it('where to file and the fee follow the office', () => {
    const tracksOf = (o: OfficeRef, date: string) =>
      rules.filingTracks({ office: o, contest: primary(date) })[0];
    expect([
      tracksOf(seatB, '2026-06-09')?.whereToFile?.value,
      tracksOf(seatB, '2026-06-09')?.fee?.value,
    ]).toEqual(['the Secretary of State', { kind: 'fixed', cents: 30_000 }]);
    expect(tracksOf(appeals1, '2022-06-14')?.fee?.value).toEqual({ kind: 'fixed', cents: 20_000 });
    expect(tracksOf(appeals1, '2022-06-14')?.whereToFile?.value).toBe('the Secretary of State');
    expect([
      tracksOf(clark1, '2026-06-09')?.whereToFile?.value,
      tracksOf(clark1, '2026-06-09')?.fee?.value,
    ]).toEqual(['the county clerk', { kind: 'fixed', cents: 15_000 }]);
    // The Fifth Judicial District is Esmeralda and Nye counties: its judges file with the Secretary of State.
    expect(tracksOf(fifthDistrict, '2026-06-09')?.whereToFile?.value).toBe(
      'the Secretary of State',
    );
    expect(tracksOf(fifthDistrict, '2026-06-09')?.whereToFile?.citation.citation).toBe(
      'NRS 293.185(1)',
    );
    expect(tracksOf(washoe2, '2026-06-09')?.whereToFile?.value).toBe('the county clerk');
    expect([
      tracksOf(justiceOfThePeace, '2034-06-13')?.whereToFile?.value,
      tracksOf(justiceOfThePeace, '2034-06-13')?.fee?.value,
    ]).toEqual(['the county clerk', { kind: 'fixed', cents: 10_000 }]);
  });

  it('a nonpartisan office has no party track', () => {
    for (const o of [seatB, clark1, washoe2]) {
      const outs = rules.contests({ office: o, year: 2026 });
      expect(outs.map((c) => [c.kind, c.party])).toEqual([
        ['primary', null],
        ['general', null],
      ]);
      for (const c of outs) {
        const kinds = rules.filingTracks({ office: o, contest: c }).map((t) => t.track);
        expect(kinds.includes('party_primary')).toBe(false);
        expect(kinds.includes('independent')).toBe(false);
      }
    }
  });

  it('the write-in rule as cited', () => {
    // NRS 293.270(2): no person may write in the name of an additional candidate, so no track set
    // of the part gives a write-in track, and the general has no filing.
    for (const o of [seatA, seatB, seatC, appeals1, clark1, justiceOfThePeace]) {
      for (let year = 2022; year <= 2034; year += 2) {
        for (const c of rules.contests({ office: o, year })) {
          const tracks = rules.filingTracks({ office: o, contest: c });
          expect(tracks.some((t) => t.track === 'write_in')).toBe(false);
          if (c.kind === 'general') {
            expect(tracks).toEqual([]);
          }
        }
      }
    }
  });

  it('a runoff follows its contest, and a runoff takes no filing', () => {
    // No section of NRS chapter 293 holds a runoff: the primary nominates up to twice the seats
    // (NRS 293.260(5)), and the general elects. So no schedule gives a runoff contest.
    for (const o of [
      seatA,
      seatB,
      seatC,
      appeals1,
      clark1,
      washoe2,
      justiceOfThePeace,
      municipal,
    ]) {
      for (let year = 2024; year <= 2027; year++) {
        const kinds = rules.contests({ office: o, year }).map((c) => c.kind);
        expect(kinds.filter((k) => k === 'primary_runoff' || k === 'general_runoff')).toEqual([]);
      }
    }
    expect(
      rules.filingTracks({
        office: seatB,
        contest: { date: '2026-11-24', kind: 'general_runoff', party: null },
      }),
    ).toEqual([]);
  });

  it('each seat is elected in the years its cycle gives, and a seat no source dates has none', () => {
    expect(generalYears(seatA, 2022, 2040)).toEqual([2022, 2028, 2034, 2040]);
    expect(generalYears(seatC, 2022, 2040)).toEqual([2024, 2030, 2036]);
    expect(generalYears(seatB, 2022, 2040)).toEqual([2026, 2032, 2038]);
    expect(
      generalYears(office(SUPREME_SEAT_A, { templateKey: 'supreme-court-seat-e' }), 2022, 2030),
    ).toEqual([2022, 2028]);
    expect(
      generalYears(office(SUPREME_SEAT_A, { templateKey: 'supreme-court-seat-g' }), 2022, 2030),
    ).toEqual([2024, 2030]);
    expect(
      generalYears(office(SUPREME_SEAT_A, { templateKey: 'supreme-court-seat-d' }), 2022, 2030),
    ).toEqual([2026]);
    expect(generalYears(appeals1, 2022, 2034)).toEqual([2022, 2028, 2034]);
    expect(generalYears(clark1, 2022, 2038)).toEqual([2026, 2032, 2038]);
    expect(
      generalYears(
        office(CLARK_DEPARTMENT_1, { templateKey: 'district-court-judge-8-family-department-z' }),
        2022,
        2032,
      ),
    ).toEqual([2026, 2032]);
    expect(generalYears(washoe2, 2022, 2032)).toEqual([2026, 2032]);
    // A district whose departments no source read dates has no contest (D-923) ...
    expect(generalYears(fifthDistrict, 2022, 2060)).toEqual([]);
    // ... until a derived cycle dates it (D-942).
    expect(
      generalYears({ ...fifthDistrict, derivedCycle: { ...DERIVED, first: 2026 } }, 2022, 2040),
    ).toEqual([2026, 2032, 2038]);
    const [first, firstGeneral] = rules.contests({ office: clark1, year: 2026 });
    expect(first?.dateCitation.citation).toBe('NRS 293.175(1)');
    expect(firstGeneral?.dateCitation.sourceUrl).toContain('JCG26.pdf');
    const [, later] = rules.contests({ office: clark1, year: 2032 });
    expect([later?.date, later?.dateCitation.citation]).toEqual([
      '2032-11-02',
      'Nev. Const. art. 6, sec. 5',
    ]);
    expect(primaryDay(2030)).toBe('2030-06-11');
  });

  it('a justice of the peace is elected on its derived cycle; a municipal judge on the city day', () => {
    expect(generalYears(justiceOfThePeace, 2022, 2034)).toEqual([2022, 2028, 2034]);
    expect(generalYears({ ...justiceOfThePeace, derivedCycle: null }, 2022, 2060)).toEqual([]);
    expect(rules.contests({ office: municipal, year: 2026 })).toEqual([]);
    expect(rules.filingTracks({ office: municipal, contest: primary('2026-06-09') })).toEqual([]);
  });

  it('charter municipal judges return June primaries and November generals on their 6-year charter cycles', () => {
    const charterJudge = (templateKey: string) => ({
      ...municipal,
      templateKey,
      termYears: 6,
    });
    const dates = (templateKey: string, year: number) =>
      rules.contests({ office: charterJudge(templateKey), year }).map((c) => [c.kind, c.date]);

    // Henderson: Dept 2 (2022/2028), Dept 3 (2024/2030), Dept 1 (2026/2032).
    expect(dates('henderson-municipal-judge', 2028)).toEqual([
      ['primary', '2028-06-13'],
      ['general', '2028-11-07'],
    ]);
    expect(dates('henderson-municipal-judge', 2030)).toEqual([
      ['primary', '2030-06-11'],
      ['general', '2030-11-05'],
    ]);
    expect(dates('henderson-municipal-judge', 2027)).toEqual([]);

    // Las Vegas: Depts 1, 4, 6 (2022/2028) and Depts 2, 3, 5 (2024/2030); none in 2026.
    expect(dates('las-vegas-municipal-judge', 2026)).toEqual([]);
    expect(dates('las-vegas-municipal-judge', 2028)).toEqual([
      ['primary', '2028-06-13'],
      ['general', '2028-11-07'],
    ]);
    expect(dates('las-vegas-municipal-judge', 2030)).toEqual([
      ['primary', '2030-06-11'],
      ['general', '2030-11-05'],
    ]);

    // North Las Vegas: 2022 + 6k (2028).
    expect(dates('north-las-vegas-municipal-judge', 2026)).toEqual([]);
    expect(dates('north-las-vegas-municipal-judge', 2028)).toEqual([
      ['primary', '2028-06-13'],
      ['general', '2028-11-07'],
    ]);

    // Reno: 2002 + 6k (2026/2032) and 2004 + 6k (2028/2034); none in 2030.
    expect(dates('reno-municipal-judge', 2028)).toEqual([
      ['primary', '2028-06-13'],
      ['general', '2028-11-07'],
    ]);
    expect(dates('reno-municipal-judge', 2030)).toEqual([]);

    // Sparks: Dept 2 (2006 + 6k -> 2024/2030) and Dept 1 (2008 + 6k -> 2026/2032); none in 2028.
    expect(dates('sparks-municipal-judge', 2028)).toEqual([]);
    expect(dates('sparks-municipal-judge', 2030)).toEqual([
      ['primary', '2030-06-11'],
      ['general', '2030-11-05'],
    ]);
  });

  it('the state canvass certifies the general of a state-canvassed judge', () => {
    const general = { date: '2026-11-03', kind: 'general', party: null } as const;
    const cert = rules.certificationDate({ office: clark1, contest: general });
    expect([cert?.value, cert?.citation.citation]).toEqual(['2026-11-24', 'NRS 293.395(2)']);
    expect(rules.certificationDate({ office: seatB, contest: general })?.value).toBe('2026-11-24');
    expect(rules.certificationDate({ office: clark1, contest: primary('2026-06-09') })).toBeNull();
    expect(rules.certificationDate({ office: justiceOfThePeace, contest: general })).toBeNull();
  });

  it('a year outside the served years, an unknown id or a contest before the text read', () => {
    expect(() => rules.contests({ office: seatA, year: 2021 })).toThrow(RangeError);
    expect(() => rules.contests({ office: seatA, year: 2061 })).toThrow(RangeError);
    expect(rules.contests({ office: seatA, year: 2025 })).toEqual([]);
    const none: StateHolidays = (year) => ({ state: 'NV', year, holidays: [] });
    expect(() =>
      nvCourtsPart.contests({ office: { ...seatA, schedule: 'nv_other' }, year: 2026 }, none),
    ).toThrow(RangeError);
    expect(() =>
      nvCourtsPart.filingTracks(
        { office: { ...seatA, trackSet: 'nv_other' }, contest: primary('2026-06-09') },
        none,
      ),
    ).toThrow(RangeError);
    expect(rules.filingTracks({ office: seatA, contest: primary('2020-06-09') })).toEqual([]);
  });
});
