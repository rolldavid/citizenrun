import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { WI_MUNICIPAL_FIXTURES } from '../../__fixtures__/wi/municipal/index.ts';
import { evaluateSignatures } from '../../evaluate.ts';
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
import { TUESDAY } from '../../dates.ts';
import type { ContestRef, OfficeRef } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  WI_MUNI_CAUCUS,
  WI_MUNI_CITY,
  WI_MUNI_PAPERS,
  WI_MUNI_TOWN,
  WI_MUNI_TOWN_STAGGERED,
  WI_MUNI_VILLAGE_OFFICERS,
  WI_MUNI_VILLAGE_TRUSTEES,
  caucusWindow,
  parseWiNoticeNominationRoute,
  resolveTownVillageRoute,
  setWiSpringNoticeRoutesForTest,
  townVillageFilingRoutes,
  wiMunicipalPart,
} from './municipal.ts';

// The family runs alone with the federal holidays (D-951). The only holiday that can move the
// papers deadline is New Year's Day, which the federal list and Wisconsin's (995.20) both hold.
const rules = partRulesForTest('WI', wiMunicipalPart);

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'wi.wi_muni_papers.nonpartisan',
    trackSet: WI_MUNI_PAPERS,
    track: 'nonpartisan',
    rolled: {
      published: false,
      fields: [
        { field: 'closesOn', weekday: TUESDAY },
        { field: 'petitionDue', weekday: TUESDAY },
      ],
      direction: 'next_business_day',
      searchedYears: [2021, 2022, 2024, 2025, 2026, 2027],
      rollCase: { year: 2030, field: 'closesOn', unrolled: '2030-01-01', expected: '2030-01-02' },
      reason:
        "The papers are due on the first Tuesday in January, or the next day if that Tuesday is a holiday (8.10(2)(a)); only New Year's Day can fall on it, and 1 January 2030 is the next such Tuesday. The 2021, 2022, 2024, 2025, 2026 and 2027 deadlines (5, 4, 2, 7, 6 and 5 January) show no move. The 2019 deadline did move, to Wednesday 2 January, but the holiday lists this package holds begin in 2021.",
    },
  },
];

const suite: StateSuiteInput = {
  state: 'WI',
  rules,
  fixtures: WI_MUNICIPAL_FIXTURES,
  declaredRules,
  officialHosts: ['elections.wi.gov', 'tn.siren.wi.gov', 'docs.legis.wisconsin.gov'],
  // City, village and town offices are filled at the nonpartisan spring election (5.02(21), (22)).
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

function office(overrides: Partial<OfficeRef>): OfficeRef {
  return {
    state: 'WI',
    templateKey: 'wi-muni-city-alderpersons',
    officeTypeId: 'city-council',
    jurisdictionKind: 'city',
    countyGeoid: '55009',
    partisan: false,
    schedule: WI_MUNI_CITY,
    trackSet: WI_MUNI_PAPERS,
    staggerGroup: null,
    termYears: 2,
    payAnnualCents: null,
    population: 20_000,
    derivedCycle: null,
    ...overrides,
  };
}

const ALDERPERSONS = office({});
const MAYOR = office({ templateKey: 'wi-muni-city-mayor', officeTypeId: 'mayor' });
const TOWN_SUPERVISORS = office({
  templateKey: 'wi-muni-town-board',
  officeTypeId: 'township-board',
  jurisdictionKind: 'township',
  schedule: WI_MUNI_TOWN,
  trackSet: WI_MUNI_CAUCUS,
  population: 1_200,
});
const TOWN_SUPERVISORS_STAGGERED = office({
  templateKey: 'wi-muni-town-board-5',
  officeTypeId: 'township-board',
  jurisdictionKind: 'township',
  schedule: WI_MUNI_TOWN_STAGGERED,
  trackSet: WI_MUNI_CAUCUS,
  population: 6_400,
});
const VILLAGE_PRESIDENT = office({
  templateKey: 'wi-muni-village-president',
  officeTypeId: 'mayor',
  schedule: WI_MUNI_VILLAGE_OFFICERS,
  trackSet: WI_MUNI_CAUCUS,
  population: 2_500,
});
const VILLAGE_TRUSTEES = office({
  templateKey: 'wi-muni-village-trustees',
  schedule: WI_MUNI_VILLAGE_TRUSTEES,
  trackSet: WI_MUNI_CAUCUS,
  population: 2_500,
});

function contestsOf(target: OfficeRef, year: number): [string, string, string | null][] {
  return rules.contests({ office: target, year }).map((c) => [c.date, c.kind, c.party]);
}

function trackOf(target: OfficeRef, contest: ContestRef) {
  const [only, ...rest] = rules.filingTracks({ office: target, contest });
  expect(rest).toEqual([]);
  if (only === undefined) {
    throw new Error('no track');
  }
  return only;
}

const SPRING_2026: ContestRef = { date: '2026-04-07', kind: 'general', party: null };

describe('Wisconsin municipal family', () => {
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
    it('the published 2024 and 2026 calendars are present', () => {
      const years = new Set(
        WI_MUNICIPAL_FIXTURES.flatMap((f) => f.cases.map((c) => c.contest.date.slice(0, 4))),
      );
      expect([years.has('2024'), years.has('2026')]).toEqual([true, true]);
    });
  });

  // That each id is named by an entry of data/templates/wi/municipal.yaml is checked in the
  // pipeline's family test, which reads the fragment.
  it('ids carry the family prefix', () => {
    for (const id of [...wiMunicipalPart.schedules, ...wiMunicipalPart.trackSets]) {
      expect(id.startsWith('wi_muni_'), id).toBe(true);
    }
    expect(wiMunicipalPart.family).toBe('municipal');
  });

  it('one track of each kind', () => {
    for (const fixture of WI_MUNICIPAL_FIXTURES) {
      for (const item of fixture.cases) {
        const kinds = rules
          .filingTracks({ office: office(item.office), contest: item.contest })
          .map((t) => t.track);
        expect(new Set(kinds).size, item.id).toBe(kinds.length);
      }
    }
  });

  it('run plans pass the shared check', () => {
    for (const type of wiMunicipalPart.runPlanOfficeTypes) {
      const papers = rules.runPlan(type, 'nonpartisan', '2025-12-01');
      const caucus = rules.runPlan(type, null, '2025-12-01');
      for (const plan of [papers, caucus]) {
        expect(plan, type).not.toBeNull();
        if (plan !== null) {
          assertRunPlanTemplate(plan, 'WI');
          expect(plan.steps.map((s) => [s.id, s.anchor])).toEqual([
            ['check_eligibility', null],
            ['choose_ballot_line', null],
            ['collect_signatures', 'petition_due'],
            ['prepare_declaration', 'closes_on'],
            ['register_committee', 'closes_on'],
            ['pay_filing_fee', 'closes_on'],
            ['file_paperwork', 'closes_on'],
            ['confirm_on_ballot', null],
          ]);
        }
      }
      const papersReg = papers?.steps.find((s) => s.id === 'register_committee');
      expect(papersReg?.formKinds).toEqual(['finance_registration']);
      expect(papersReg?.note?.ruleCitation).toBe('Wis. Stat. 8.10(5), 8.30(2)');
      expect(papersReg?.note?.sourceUrl).toBe(
        'https://docs.legis.wisconsin.gov/statutes/statutes/8/10',
      );
      const caucusReg = caucus?.steps.find((s) => s.id === 'register_committee');
      expect(caucusReg?.formKinds).toEqual(['finance_registration']);
      expect(caucusReg?.note?.ruleCitation).toBe('Wis. Stat. 8.05(1)(j)4, 8.30(2)');
      expect(caucusReg?.note?.sourceUrl).toBe(
        'https://docs.legis.wisconsin.gov/statutes/statutes/8/05',
      );
      // A city, village or town office takes no party or independent paper.
      expect(rules.runPlan(type, 'party_primary', '2025-12-01')).toBeNull();
      expect(rules.runPlan(type, 'independent', '2025-12-01')).toBeNull();
    }
    expect(wiMunicipalPart.runPlanOfficeTypes).toEqual([
      'mayor',
      'city-council',
      'city-officer',
      'township-board',
      'township-officer',
    ]);
    // Before the first circulation day the fixtures serve, no plan is given.
    expect(rules.runPlan('mayor', 'nonpartisan', '2020-11-30')).toBeNull();
  });

  it('nomination papers circulate from December 1', () => {
    // 2026-spring.fixtures.ts: from 1 December 2025 to 5 p.m. on Tuesday 6 January 2026.
    const track = trackOf(ALDERPERSONS, SPRING_2026);
    expect([
      track.track,
      track.petitionOpens?.value,
      track.petitionDue?.value,
      track.closesOn.value,
      track.closesTime?.value,
      track.opensOn,
    ]).toEqual(['nonpartisan', '2025-12-01', '2026-01-06', '2026-01-06', '17:00', null]);
    expect(track.closesTime?.citation.citation).toBe('Wis. Stat. 8.10(2)(a)');
    expect(track.closesTime?.citation.quote).toContain('no later than 5 p.m. on the first Tuesday');
    expect(track.whereToFile?.value).toBe('the municipal clerk');
  });

  it('signatures are a range', () => {
    // 8.10(3)(j) and (k): 20 to 40 electors for an alderperson of an aldermanic district.
    const district = office({ districtKey: 'ward:5501234:district-1' });
    const signatures = trackOf(district, SPRING_2026).signatures;
    expect(signatures?.value).toEqual({ kind: 'range', min: 20, max: 40 });
    expect(signatures?.citation.citation).toBe('Wis. Stat. 8.10(3)(j), (k)');
    expect(signatures).not.toBeNull();
    if (signatures !== null) {
      expect(evaluateSignatures(signatures.value, { office: district })).toBe(20);
    }
    // A city of 150,000 or more may be of the 1st class (62.05(1)); a city-wide office's range
    // turns on the class the mayor's proclamation sets (62.05(2)): neither is known.
    for (const population of [null, 0, 150_000, 563_531]) {
      expect(trackOf({ ...district, population }, SPRING_2026).signatures).toBeNull();
    }
    expect(trackOf({ ...district, officeTypeId: 'mayor' }, SPRING_2026).signatures).toBeNull();
    expect(
      trackOf(office({ districtKey: 'ward:5501234:aldermanic-district-2' }), SPRING_2026).signatures
        ?.value,
    ).toEqual(signatures?.value);
    expect(trackOf(ALDERPERSONS, SPRING_2026).signatures).toBeNull();
    for (const districtKey of [
      null,
      'tiger:place:5501234',
      'ward:5501234:ward-1',
      'parent_fallback:census:990001:district-1',
      'ward:9900100:district-1',
      'ward:5501234:district-0',
    ]) {
      const track = trackOf(office({ districtKey }), SPRING_2026);
      expect(track.signatures).toBeNull();
      expect(track.petitionOpens?.value).toBe('2025-12-01');
      expect(track.petitionDue?.value).toBe('2026-01-06');
    }
    expect(trackOf(MAYOR, SPRING_2026).signatures).toBeNull();
  });

  it("the deadline on New Year's Day", () => {
    // 8.10(2)(a): "or the next day if Tuesday is a holiday". 1 January 2030 is the first Tuesday
    // of January, so the 2030 papers are due on Wednesday 2 January (the declared roll case). The
    // Commission's memorandum of January 11, 2019 shows the same move in 2019 (due Wednesday
    // 2 January 2019), a year before the holiday lists this package holds.
    const track = trackOf(ALDERPERSONS, { date: '2030-04-02', kind: 'general', party: null });
    expect([track.closesOn.value, track.petitionDue?.value, track.petitionOpens?.value]).toEqual([
      '2030-01-02',
      '2030-01-02',
      '2029-12-01',
    ]);
    // An ordinary year keeps the Tuesday: 2026 (fixture) and 2031 (7 January).
    expect(trackOf(ALDERPERSONS, SPRING_2026).closesOn.value).toBe('2026-01-06');
    expect(
      trackOf(ALDERPERSONS, { date: '2031-04-01', kind: 'general', party: null }).closesOn.value,
    ).toBe('2031-01-07');
  });

  it('the spring primary is not a contest', () => {
    // 8.11(1)(d): no primary unless more than twice the seats file; only the spring election.
    expect(contestsOf(ALDERPERSONS, 2026)).toEqual([['2026-04-07', 'general', null]]);
    expect(contestsOf(MAYOR, 2027)).toEqual([['2027-04-06', 'general', null]]);
  });

  it('an unknown-route town emits no premature Jan 5 closing track and exposes both routes via guidance and run plan', () => {
    // 60.30(1)(a): towns elect in odd-numbered years; 8.05(1)(a): caucus established Jan 2–21;
    // 8.05(3)(a), (4)(a), 8.10(2)(a): optional nomination papers due 5 p.m. first Tuesday in Jan.
    expect(contestsOf(TOWN_SUPERVISORS, 2026)).toEqual([]);
    expect(contestsOf(TOWN_SUPERVISORS, 2027)).toEqual([['2027-04-06', 'general', null]]);
    expect(
      rules.contests({ office: TOWN_SUPERVISORS, year: 2027 })[0]?.dateCitation.sourceUrl,
    ).toBe('https://docs.legis.wisconsin.gov/statutes/statutes/60/v/30');
    const spring2027: ContestRef = { date: '2027-04-06', kind: 'general', party: null };
    // Without a notice proving nomination papers or caucus, do not emit a hard Jan 5 closing day.
    expect(rules.filingTracks({ office: TOWN_SUPERVISORS, contest: spring2027 })).toEqual([]);
    const dual = townVillageFilingRoutes(TOWN_SUPERVISORS, spring2027, (y) => rules.holidays(y));
    expect(dual).not.toBeNull();
    expect(dual?.resolved.route).toBe('unknown');
    expect(dual?.resolved.guidance).toContain('2027-01-02 and 2027-01-21');
    expect(dual?.resolved.guidance).toContain('2027-01-05 at 17:00');
    expect(dual?.resolved.guidance).toContain('ask the municipal clerk');
    expect([dual?.caucus.opensOn.value, dual?.caucus.closesOn.value]).toEqual([
      '2027-01-02',
      '2027-01-21',
    ]);
    expect(dual?.caucus.citation.citation).toBe('Wis. Stat. 8.05(1)(a)');
    expect(dual?.caucus.citation.sourceUrl).toBe(
      'https://docs.legis.wisconsin.gov/statutes/statutes/8/05',
    );
    expect(dual?.caucus.citation.quote).toContain('between January 2 and January 21');
    expect([
      dual?.nominationPapers.closesOn.value,
      dual?.nominationPapers.closesTime?.value,
    ]).toEqual(['2027-01-05', '17:00']);
    expect(caucusWindow(2027).opensOn.value).toBe('2027-01-02');
    expect(caucusWindow(2027).closesOn.value).toBe('2027-01-21');
    expect(townVillageFilingRoutes(ALDERPERSONS, spring2027, (y) => rules.holidays(y))).toBeNull();
    const plan = rules.runPlan('township-board', null, '2026-12-01');
    const eligibility = plan?.steps.find((s) => s.id === 'check_eligibility');
    expect(eligibility?.note?.ruleCitation).toBe('Wis. Stat. 8.05(1)(a)');
    expect(eligibility?.note?.quote).toContain('between January 2 and January 21');
    const ballotLine = plan?.steps.find((s) => s.id === 'choose_ballot_line');
    expect(ballotLine?.note?.ruleCitation).toBe('Wis. Stat. 8.05(1)(a)');
    expect(ballotLine?.note?.quote).toContain('there shall be a caucus to nominate candidates');
    expect(ballotLine?.note?.sourceUrl).toBe(
      'https://docs.legis.wisconsin.gov/statutes/statutes/8/05',
    );
  });

  it('towns and villages follow their verified spring notice route: papers keep Jan 5 17:00, caucus uses caucus day or Jan 2-21 window, unknown emits no closing day', () => {
    const spring2027: ContestRef = { date: '2027-04-06', kind: 'general', party: null };
    const holidays = (y: number) => rules.holidays(y);

    // Real entries from data/wi-spring-notices.json:
    // 1. Papers-confirmed town (Bristol, census:115165) and village (Marshall, census:177121).
    for (const [label, base, key] of [
      ['Town of Bristol', TOWN_SUPERVISORS, 'census:115165'],
      ['Village of Marshall', VILLAGE_TRUSTEES, 'census:177121'],
      ['Town of New Glarus', TOWN_SUPERVISORS, 'census:209881'],
    ] as const) {
      const target = office({ ...base, jurisdictionKey: key });
      expect(resolveTownVillageRoute(target, 2027, holidays).route, label).toBe(
        'nomination_papers',
      );
      const track = trackOf(target, spring2027);
      expect(
        [track.petitionOpens?.value, track.closesOn.value, track.closesTime?.value],
        label,
      ).toEqual(['2026-12-01', '2027-01-05', '17:00']);
      expect(track.closesOn.citation.citation, label).toBe(
        'Wis. Stat. 8.05(3)(a), (4)(a), 8.10(2)(a)',
      );
      expect(track.whereToFile?.value, label).toBe('the municipal clerk');
    }

    // 2. Caucus-confirmed town (Richmond, census:115270) and village (Albany, census:184069)
    //    without a printed caucus day in the registry: emit the Jan 2-21 caucus window, NOT Jan 5.
    for (const [label, base, key] of [
      ['Town of Richmond', TOWN_SUPERVISORS, 'census:115270'],
      ['Village of Albany', VILLAGE_PRESIDENT, 'census:184069'],
    ] as const) {
      const target = office({ ...base, jurisdictionKey: key });
      expect(resolveTownVillageRoute(target, 2027, holidays).route, label).toBe('caucus');
      const track = trackOf(target, spring2027);
      expect(
        [track.opensOn?.value, track.closesOn.value, track.closesTime, track.petitionDue],
        label,
      ).toEqual(['2027-01-02', '2027-01-21', null, null]);
      expect(track.closesOn.citation.citation, label).toBe('Wis. Stat. 8.05(1)(a)');
      expect(track.whereToFile?.value, label).toContain('January 2 and January 21');
    }

    // 3. Notice with unclear/unset route in data/wi-spring-notices.json (Springfield, census:115172):
    //    emits no closing track so it is not marked closed on Jan 6.
    const unclearTown = office({ ...TOWN_SUPERVISORS, jurisdictionKey: 'census:115172' });
    expect(resolveTownVillageRoute(unclearTown, 2027, holidays).route).toBe('unknown');
    expect(rules.filingTracks({ office: unclearTown, contest: spring2027 })).toEqual([]);

    // 4. Caucus-confirmed notices with a printed caucus date (with and without printed hour).
    try {
      setWiSpringNoticeRoutesForTest([
        {
          censusKey: 'census:999001',
          unitKind: 'town',
          unitName: 'Test Dated Caucus With Hour',
          noticeUrl: 'https://example.wi.gov/caucus-2027.pdf',
          nominationRoute: 'caucus',
          caucusDate: '2027-01-14',
          caucusTime: '18:30',
        },
        {
          censusKey: 'census:999002',
          unitKind: 'village',
          unitName: 'Test Dated Caucus No Hour',
          noticeUrl: 'https://example.wi.gov/village-caucus-2027.pdf',
          nominationRoute: 'caucus',
          caucusDate: '2027-01-19',
          caucusTime: null,
        },
        {
          censusKey: 'census:999003',
          unitKind: 'town',
          unitName: 'Test Undated Caucus',
          noticeUrl: 'https://example.wi.gov/undated-caucus.pdf',
          nominationRoute: 'caucus',
          caucusDate: null,
          caucusTime: null,
        },
        {
          censusKey: 'census:999004',
          unitKind: 'town',
          unitName: 'Test Papers Town',
          noticeUrl: 'https://example.wi.gov/papers.pdf',
          nominationRoute: 'nomination_papers',
        },
      ]);

      const datedWithHour = trackOf(
        office({ ...TOWN_SUPERVISORS, jurisdictionKey: 'census:999001' }),
        spring2027,
      );
      expect([
        datedWithHour.opensOn,
        datedWithHour.closesOn.value,
        datedWithHour.closesTime?.value,
        datedWithHour.petitionDue,
      ]).toEqual([null, '2027-01-14', '18:30', null]);
      expect(datedWithHour.closesOn.citation.sourceUrl).toBe(
        'https://example.wi.gov/caucus-2027.pdf',
      );

      const datedNoHour = trackOf(
        office({ ...VILLAGE_PRESIDENT, jurisdictionKey: 'census:999002' }),
        spring2027,
      );
      expect([datedNoHour.opensOn, datedNoHour.closesOn.value, datedNoHour.closesTime]).toEqual([
        null,
        '2027-01-19',
        null,
      ]);

      const undatedCaucus = trackOf(
        office({ ...TOWN_SUPERVISORS, jurisdictionKey: 'census:999003' }),
        spring2027,
      );
      expect([
        undatedCaucus.opensOn?.value,
        undatedCaucus.closesOn.value,
        undatedCaucus.closesTime,
      ]).toEqual(['2027-01-02', '2027-01-21', null]);

      const papersTown = trackOf(
        office({ ...TOWN_SUPERVISORS, jurisdictionKey: 'census:999004' }),
        spring2027,
      );
      expect([papersTown.closesOn.value, papersTown.closesTime?.value]).toEqual([
        '2027-01-05',
        '17:00',
      ]);

      const unknownPlace = office({ ...TOWN_SUPERVISORS, jurisdictionKey: 'census:999999' });
      expect(rules.filingTracks({ office: unknownPlace, contest: spring2027 })).toEqual([]);
    } finally {
      setWiSpringNoticeRoutesForTest(null);
    }
  });

  it('parses nomination route, caucus date, and caucus hour from Wisconsin Type A notice text', () => {
    expect(
      parseWiNoticeNominationRoute(
        'NOTICE OF TOWN CAUCUS: The Town Caucus will be held on Thursday, January 14, 2027 at 6:30 p.m. at the Town Hall.',
        2027,
      ),
    ).toEqual({
      route: 'caucus',
      caucusDate: '2027-01-14',
      caucusTime: '18:30',
    });

    expect(
      parseWiNoticeNominationRoute(
        'Type A Notice of Spring Election and Village Caucus. A caucus will be held between January 2 and January 21 at a date set by the Village Board.',
        2027,
      ),
    ).toEqual({
      route: 'caucus',
      caucusDate: null,
      caucusTime: null,
    });

    expect(
      parseWiNoticeNominationRoute(
        'NOTICE OF SPRING ELECTION: Nomination papers may be circulated beginning December 1, 2026 and must be filed by 5:00 p.m. on Tuesday, January 5, 2027.',
        2027,
      ),
    ).toEqual({
      route: 'nomination_papers',
      caucusDate: null,
      caucusTime: null,
    });

    // Unclear notice mentioning both without settling one route stays unknown.
    expect(
      parseWiNoticeNominationRoute(
        'Municipalities nominate candidates by caucus or by nomination papers depending on local ordinance.',
        2027,
      ),
    ).toEqual({
      route: 'unknown',
      caucusDate: null,
      caucusTime: null,
    });
  });

  it('staggered five-member town boards elect in both even and odd years (Wis. Stat. 60.21(1))', () => {
    expect(contestsOf(TOWN_SUPERVISORS_STAGGERED, 2026)).toEqual([['2026-04-07', 'general', null]]);
    expect(contestsOf(TOWN_SUPERVISORS_STAGGERED, 2027)).toEqual([['2027-04-06', 'general', null]]);
    expect(contestsOf(TOWN_SUPERVISORS_STAGGERED, 2028)).toEqual([['2028-04-04', 'general', null]]);
    expect(contestsOf(TOWN_SUPERVISORS_STAGGERED, 2029)).toEqual([['2029-04-03', 'general', null]]);
    expect(
      rules.contests({ office: TOWN_SUPERVISORS_STAGGERED, year: 2026 })[0]?.dateCitation.sourceUrl,
    ).toBe('https://docs.legis.wisconsin.gov/statutes/statutes/60/iv/21');
    // Unanchored staggered town without a papers notice emits no hard Jan 6 closing track;
    // a papers-confirmed staggered town keeps Jan 6, 17:00.
    expect(
      rules.filingTracks({ office: TOWN_SUPERVISORS_STAGGERED, contest: SPRING_2026 }),
    ).toEqual([]);
    const papersStaggered = trackOf(
      office({ ...TOWN_SUPERVISORS_STAGGERED, jurisdictionKey: 'census:115165' }),
      SPRING_2026,
    );
    expect([papersStaggered.closesOn.value, papersStaggered.closesTime?.value]).toEqual([
      '2026-01-06',
      '17:00',
    ]);
  });

  it('villages elect their officers in odd years, and in Milwaukee County in even years', () => {
    expect(contestsOf(VILLAGE_PRESIDENT, 2025)).toEqual([['2025-04-01', 'general', null]]);
    expect(contestsOf(VILLAGE_PRESIDENT, 2026)).toEqual([]);
    const milwaukeeCounty = office({ ...VILLAGE_PRESIDENT, countyGeoid: '55079' });
    expect(contestsOf(milwaukeeCounty, 2025)).toEqual([]);
    expect(contestsOf(milwaukeeCounty, 2026)).toEqual([['2026-04-07', 'general', null]]);
    expect(
      rules.contests({ office: milwaukeeCounty, year: 2026 })[0]?.dateCitation.quote,
    ).toContain('counties having a population of 750,000 or more');
    // 61.20(1): some trustees every year; unknown-route villages emit no hard Jan 6 closing day,
    // while papers-confirmed villages keep the first-Tuesday-in-January 17:00 deadline.
    expect(contestsOf(VILLAGE_TRUSTEES, 2025)).toEqual([['2025-04-01', 'general', null]]);
    expect(contestsOf(VILLAGE_TRUSTEES, 2026)).toEqual([['2026-04-07', 'general', null]]);
    expect(rules.filingTracks({ office: VILLAGE_TRUSTEES, contest: SPRING_2026 })).toEqual([]);
    const papersVillageTrack = trackOf(
      office({ ...VILLAGE_TRUSTEES, jurisdictionKey: 'census:177121' }),
      SPRING_2026,
    );
    expect([papersVillageTrack.closesOn.value, papersVillageTrack.closesTime?.value]).toEqual([
      '2026-01-06',
      '17:00',
    ]);
    expect(papersVillageTrack.whereToFile?.value).toBe('the municipal clerk');
    expect(papersVillageTrack.closesOn.citation.citation).toBe(
      'Wis. Stat. 8.05(3)(a), (4)(a), 8.10(2)(a)',
    );
  });

  it('no closing hour without a source', () => {
    for (const fixture of WI_MUNICIPAL_FIXTURES) {
      for (const item of fixture.cases) {
        for (const track of rules.filingTracks({
          office: office(item.office),
          contest: item.contest,
        })) {
          if (track.closesTime !== null) {
            expect(track.closesTime.citation.quote, item.id).toContain('5 p.m.');
          }
        }
      }
    }
  });

  it('run plan for a spring nonpartisan filer', () => {
    // A city council candidate circulates papers and files them with the declaration of
    // candidacy at the municipal clerk by the 5 p.m. deadline (8.10(2)(a), (6)(c), 8.21(1)).
    const plan = rules.runPlan('city-council', 'nonpartisan', '2025-12-01');
    expect(plan).not.toBeNull();
    if (plan === null) {
      return;
    }
    assertRunPlanTemplate(plan, 'WI');
    const byId = new Map(plan.steps.map((s) => [s.id, s]));
    expect(byId.get('choose_ballot_line')?.note).toBeNull();
    expect(byId.get('check_eligibility')).toMatchObject({
      when: 'always',
      note: { ruleCitation: 'Wis. Stat. 8.10(2)(a)' },
    });
    expect(rules.runPlan('township-board', null, '2025-12-01')?.steps[0]?.note).toMatchObject({
      ruleCitation: 'Wis. Stat. 8.05(1)(a)',
    });
    expect(byId.get('collect_signatures')?.note?.ruleCitation).toBe('Wis. Stat. 8.10(2)(a)');
    expect(byId.get('prepare_declaration')?.note?.ruleCitation).toBe('Wis. Stat. 8.21(1)');
    expect(byId.get('file_paperwork')?.note?.ruleCitation).toBe('Wis. Stat. 8.10(6)(c)');
    expect(byId.get('collect_signatures')?.formKinds).toEqual(['petition']);
    expect(byId.get('prepare_declaration')?.formKinds).toEqual(['declaration']);
  });

  it('certification is not computed', () => {
    expect(rules.certificationDate({ office: ALDERPERSONS, contest: SPRING_2026 })).toBeNull();
  });

  it('an unknown id throws', () => {
    const holidays = (year: number) => rules.holidays(year);
    expect(() =>
      wiMunicipalPart.contests(
        { office: office({ schedule: 'wi_muni_none' }), year: 2026 },
        holidays,
      ),
    ).toThrow(RangeError);
    expect(() =>
      wiMunicipalPart.filingTracks(
        { office: office({ trackSet: 'wi_muni_none' }), contest: SPRING_2026 },
        holidays,
      ),
    ).toThrow(RangeError);
  });
});
