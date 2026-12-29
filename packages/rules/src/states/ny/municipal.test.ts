import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { NY_MUNICIPAL_FIXTURES } from '../../__fixtures__/ny/municipal/index.ts';
import type { StateHolidays } from '../../compose.ts';
import { federalHolidays } from '../../dates.ts';
import type { Holiday } from '../../dates.ts';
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
import { NY_VILLAGE_CENSUS } from './village-census.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  CAUCUS_NOTE,
  NY_CHARTER_CYCLES,
  NY_MUNI_CHARTER,
  NY_MUNI_CITY,
  NY_MUNI_NYC,
  NY_MUNI_PARTISAN,
  NY_MUNI_TOWN,
  NY_MUNI_VILLAGE,
  nyMunicipalPart,
  villageElectionDate,
} from './municipal.ts';

// The family runs with the federal list and Lincoln's Birthday, February 12, a public holiday of
// General Construction Law § 24 that the federal list lacks, so the village petitions' roll case
// can be worked here; the state test runs the same cases with the statewide family's list. No
// fixtured date sits on a holiday of either list.
const LINCOLN = { name: "Lincoln's Birthday", monthDay: '02-12' } as const;
const familyHolidays: StateHolidays = (year) => {
  const federal = federalHolidays(year);
  const [first] = federal;
  const lincoln: Holiday | null =
    first === undefined
      ? null
      : {
          date: `${String(year)}-${LINCOLN.monthDay}`,
          name: LINCOLN.name,
          citation: first.citation,
        };
  return {
    state: 'NY',
    year,
    holidays:
      lincoln === null ? federal : [...federal, lincoln].sort((a, b) => (a.date < b.date ? -1 : 1)),
  };
};
const rules = partRulesForTest('NY', nyMunicipalPart, familyHolidays);

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'ny.ny_muni_partisan.party_primary',
    trackSet: NY_MUNI_PARTISAN,
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn', 'petitionDue'],
      reason:
        'The designating window runs from the thirteenth Monday to the twelfth Thursday (in 2026 the twelfth Monday) before the primary on the fourth Tuesday of June (22 to 28 June): Mondays from 23 to 29 March and days from 31 March to 6 April, on which no legal holiday of the state or the nation falls',
    },
  },
  {
    id: 'ny.ny_muni_partisan.write_in',
    trackSet: NY_MUNI_PARTISAN,
    track: 'write_in',
    rolled: {
      never: true,
      fields: ['closesOn', 'petitionDue'],
      reason:
        'The opportunity to ballot petition is due on the eleventh Thursday before the primary on the fourth Tuesday of June: Thursdays from 7 to 13 April, on which no legal holiday falls',
    },
  },
  {
    id: 'ny.ny_muni_partisan.independent',
    trackSet: NY_MUNI_PARTISAN,
    track: 'independent',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn', 'petitionDue'],
      reason:
        'Independent petitions are filed from twenty-four to twenty-three weeks before the general election (2 to 8 November): Tuesdays from 17 to 30 May, on which no legal holiday falls (Memorial Day is a Monday)',
    },
  },
  {
    id: 'ny.ny_muni_village.independent',
    trackSet: NY_MUNI_VILLAGE,
    track: 'independent',
    rolled: {
      published: false,
      fields: [
        { field: 'closesOn', weekday: 2 },
        { field: 'petitionDue', weekday: 2 },
      ],
      direction: 'next_business_day',
      searchedYears: [2024, 2025, 2026],
      // 2030: the third Tuesday of March is March 19, and thirty-five days before it is Tuesday,
      // February 12, Lincoln's Birthday; § 1-106(1) moves the last day to Wednesday, February 13.
      rollCase: { year: 2030, field: 'closesOn', unrolled: '2030-02-12', expected: '2030-02-13' },
      reason:
        "Village independent petitions are due thirty-five days before the third Tuesday of March, a Tuesday from 8 to 14 February; Lincoln's Birthday can fall on it (first in 2030), and no calendar searched (2024 to 2026) shows a roll",
    },
  },
];

const suite: StateSuiteInput = {
  state: 'NY',
  rules,
  fixtures: NY_MUNICIPAL_FIXTURES,
  declaredRules,
  officialHosts: [
    'elections.erie.gov',
    'elections.ny.gov',
    'tompkinscountyny.gov',
    'westchestergov.com',
    'nysenate.gov',
    'nyc.gov',
  ],
  // City and town offices are nominated at the primary (Election Law § 6-110); a village office's
  // party nominee at its caucus (§ 15-108(2)(a)), which keeps the types partisan.
  partisanOfficeTypes: [
    'mayor',
    'city-council',
    'township-board',
    'city-officer',
    'township-officer',
  ],
  partyPrimaryExempt: false,
};

function office(overrides: Partial<OfficeRef>): OfficeRef {
  return {
    state: 'NY',
    templateKey: 'town-supervisor',
    officeTypeId: 'township-board',
    jurisdictionKind: 'township',
    countyGeoid: null,
    partisan: true,
    schedule: NY_MUNI_TOWN,
    trackSet: NY_MUNI_PARTISAN,
    staggerGroup: null,
    termYears: 2,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
    ...overrides,
  };
}

const SUPERVISOR = office({});
const TOWN_COUNCIL = office({
  templateKey: 'town-council',
  officeTypeId: 'city-council',
  termYears: null,
});
const NYC_MAYOR = office({
  templateKey: 'nyc-mayor',
  officeTypeId: 'mayor',
  jurisdictionKind: 'city',
  schedule: NY_MUNI_NYC,
  termYears: 4,
});
const NYC_COUNCIL = office({
  templateKey: 'nyc-council',
  officeTypeId: 'city-council',
  jurisdictionKind: 'city',
  schedule: NY_MUNI_NYC,
  termYears: 4,
});
const VILLAGE_TRUSTEES = office({
  templateKey: 'village-trustees',
  officeTypeId: 'city-council',
  jurisdictionKind: 'city',
  schedule: NY_MUNI_VILLAGE,
  trackSet: NY_MUNI_VILLAGE,
});
const CITY_PLACEHOLDER = office({
  templateKey: 'city-mayor',
  officeTypeId: 'mayor',
  jurisdictionKind: 'city',
  schedule: NY_MUNI_CITY,
  trackSet: NY_MUNI_CITY,
  termYears: null,
});

/** An officer of a city whose charter was read. */
const charterOffice = (templateKey: string, officeTypeId: string, termYears: number) =>
  office({
    templateKey,
    officeTypeId,
    jurisdictionKind: 'city',
    schedule: NY_MUNI_CHARTER,
    termYears,
  });

function trackOf(target: OfficeRef, contest: ContestRef, kind: TrackKind) {
  const found = rules.filingTracks({ office: target, contest }).filter((t) => t.track === kind);
  expect(found).toHaveLength(1);
  const [only] = found;
  if (only === undefined) {
    throw new Error('no track');
  }
  return only;
}

function contestsOf(target: OfficeRef, year: number) {
  return rules.contests({ office: target, year }).map((c) => [c.date, c.kind, c.party]);
}

const PARTIES = ['democratic', 'republican', 'conservative', 'working_families'];
const partisanYear = (primary: string, general: string) => [
  ...PARTIES.map((party) => [primary, 'primary', party]),
  [general, 'general', null],
];

describe('New York municipal family', () => {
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
    it('the 2024 and 2026 calendars are both reproduced', () => {
      const years = new Set(
        NY_MUNICIPAL_FIXTURES.flatMap((f) => f.cases.map((c) => c.contest.date.slice(0, 4))),
      );
      expect([...years].sort()).toEqual(['2023', '2024', '2025', '2026']);
    });
  });

  // That each id is named by an entry of data/templates/ny/municipal.yaml is checked in the
  // pipeline's family test, which reads the fragment.
  it('ids carry the family prefix', () => {
    expect(nyMunicipalPart.family).toBe('municipal');
    for (const id of [...nyMunicipalPart.schedules, ...nyMunicipalPart.trackSets]) {
      expect(id.startsWith('ny_muni_'), id).toBe(true);
    }
    expect([...nyMunicipalPart.schedules, ...nyMunicipalPart.trackSets]).toEqual([
      'ny_muni_town',
      'ny_muni_nyc',
      'ny_muni_village',
      'ny_muni_city',
      'ny_muni_charter',
      'ny_muni_partisan',
      'ny_muni_village',
      'ny_muni_city',
    ]);
  });

  it('one track of each kind', () => {
    for (const fixture of NY_MUNICIPAL_FIXTURES) {
      for (const item of fixture.cases) {
        const kinds = rules
          .filingTracks({ office: office(item.office), contest: item.contest })
          .map((t) => t.track);
        expect(new Set(kinds).size, item.id).toBe(kinds.length);
      }
    }
  });

  it('run plans pass the shared check', () => {
    expect(nyMunicipalPart.runPlanOfficeTypes).toEqual([
      'mayor',
      'city-council',
      'township-board',
      'city-officer',
      'township-officer',
    ]);
    for (const type of nyMunicipalPart.runPlanOfficeTypes) {
      for (const kind of ['party_primary', 'independent', null] as const) {
        const plan = rules.runPlan(type, kind, '2026-02-24');
        expect(plan, `${type} ${String(kind)}`).not.toBeNull();
        if (plan !== null) {
          assertRunPlanTemplate(plan, 'NY');
          expect(plan.steps.map((s) => [s.id, s.anchor])).toEqual([
            ['check_eligibility', null],
            ['choose_ballot_line', null],
            ['collect_signatures', 'petition_due'],
            ['prepare_declaration', 'closes_on'],
            ['pay_filing_fee', 'closes_on'],
            ['file_paperwork', 'closes_on'],
            ['confirm_on_ballot', null],
          ]);
        }
      }
      expect(rules.runPlan(type, 'nonpartisan', '2026-02-24')).toBeNull();
      expect(rules.runPlan(type, 'write_in', '2026-02-24')).toBeNull();
    }
  });

  it('run plan for a designating-petition filer', () => {
    const plan = rules.runPlan('township-board', 'party_primary', '2026-02-24');
    if (plan === null) {
      throw new Error('no plan');
    }
    assertRunPlanTemplate(plan, 'NY');
    expect(plan.steps.find((s) => s.id === 'collect_signatures')?.anchor).toBe('petition_due');
    expect(plan.steps.every((s) => s.note === null)).toBe(true);
  });

  it('run plan for a village caucus nominee', () => {
    // No track: a party caucus nominates the village candidate, who files no paper for it.
    const plan = rules.runPlan('mayor', null, '2026-02-24');
    if (plan === null) {
      throw new Error('no plan');
    }
    assertRunPlanTemplate(plan, 'NY');
    expect(plan.steps.map((s) => s.id)).toEqual([
      'check_eligibility',
      'choose_ballot_line',
      'collect_signatures',
      'prepare_declaration',
      'pay_filing_fee',
      'file_paperwork',
      'confirm_on_ballot',
    ]);
    const note = plan.steps.find((s) => s.id === 'choose_ballot_line')?.note ?? null;
    expect(note).toEqual(CAUCUS_NOTE);
    expect(note?.quote).toBe(
      'Party nominations of candidates for village offices in any county shall be made at a party caucus',
    );
    // Every other step carries no note: the generic steps stand.
    expect(plan.steps.filter((s) => s.note !== null).map((s) => s.id)).toEqual([
      'choose_ballot_line',
    ]);
    // The village tracks hold no party-primary track.
    const tracks = rules.filingTracks({
      office: VILLAGE_TRUSTEES,
      contest: { date: '2026-03-18', kind: 'general', party: null },
    });
    expect(tracks.map((t) => t.track)).toEqual(['independent']);
  });

  it('the 2026 designating petition dates', () => {
    // 6-158(1-a) and 6-134(4-a): the thirteenth Monday to the twelfth Monday before June 23, 2026,
    // signing from forty-one days before the last day.
    const track = trackOf(
      SUPERVISOR,
      { date: '2026-06-23', kind: 'primary', party: 'democratic' },
      'party_primary',
    );
    expect([
      track.petitionOpens?.value,
      track.opensOn?.value,
      track.closesOn.value,
      track.petitionDue?.value,
    ]).toEqual(['2026-02-24', '2026-03-30', '2026-04-06', '2026-04-06']);
    expect(track.closesOn.citation.citation).toBe('N.Y. Election Law § 6-158(1-a)');
    // 2028 under subdivision 1: the thirteenth Monday (April 3) to the twelfth Thursday (April 6)
    // before June 27, signing from thirty-seven days before (February 29, a leap day).
    const in2028 = trackOf(
      SUPERVISOR,
      { date: '2028-06-27', kind: 'primary', party: 'republican' },
      'party_primary',
    );
    expect([in2028.petitionOpens?.value, in2028.opensOn?.value, in2028.closesOn.value]).toEqual([
      '2028-02-29',
      '2028-04-03',
      '2028-04-06',
    ]);
  });

  it('independent petitions have their own window', () => {
    // Twenty-four to twenty-three weeks before November 3, 2026; six weeks of signing before.
    const track = trackOf(
      SUPERVISOR,
      { date: '2026-11-03', kind: 'general', party: null },
      'independent',
    );
    expect([
      track.petitionOpens?.value,
      track.opensOn?.value,
      track.closesOn.value,
      track.petitionDue?.value,
    ]).toEqual(['2026-04-14', '2026-05-19', '2026-05-26', '2026-05-26']);
    expect(
      rules
        .filingTracks({
          office: SUPERVISOR,
          contest: { date: '2026-11-03', kind: 'general', party: null },
        })
        .map((t) => t.track),
    ).toEqual(['independent']);
  });

  it('signatures are the stated number', () => {
    // Charter § 1057-b(a) caps New York City's petitions, designating and independent alike, and
    // § 1057-b(b)(1) sets aside the city numbers of Election Law §§ 6-136(2) and 6-142(2).
    const primary: ContestRef = { date: '2025-06-24', kind: 'primary', party: 'democratic' };
    const general: ContestRef = { date: '2025-11-04', kind: 'general', party: null };
    const mayor = trackOf(NYC_MAYOR, primary, 'party_primary').signatures;
    expect(mayor?.value).toEqual({ kind: 'fixed', count: 3750 });
    expect(mayor?.citation.citation).toBe('New York City Charter § 1057-b(a)(1)');
    expect(trackOf(NYC_MAYOR, general, 'independent').signatures?.value).toEqual({
      kind: 'fixed',
      count: 3750,
    });
    const council = trackOf(NYC_COUNCIL, primary, 'party_primary').signatures;
    expect(council?.value).toEqual({ kind: 'fixed', count: 450 });
    expect(council?.citation.quote).toBe(
      '(3) for the office of member of the city council, four hundred fifty signatures.',
    );
    expect(trackOf(NYC_COUNCIL, general, 'independent').signatures?.value).toEqual({
      kind: 'fixed',
      count: 450,
    });
    // A town office's designating count is five per centum of enrolment capped by the larger
    // subdivision's; its independent petition caps at 1,500 outside NYC (§ 6-142(2)(a)).
    const townPrimary = trackOf(SUPERVISOR, primary, 'party_primary');
    expect(townPrimary.signatures).toBeNull();
    expect(townPrimary.withdrawalDeadline?.value).toBe('2025-04-07');
    expect(townPrimary.withdrawalDeadline?.citation.citation).toBe('N.Y. Election Law § 6-158(2)');
    const townIndependent = trackOf(SUPERVISOR, general, 'independent');
    expect(townIndependent.signatures).toMatchObject({
      value: { kind: 'fixed', count: 1500 },
      citation: { citation: 'N.Y. Election Law § 6-142(2)(a)' },
    });
    expect(townIndependent.withdrawalDeadline?.value).toBe('2025-05-30');
    expect(townIndependent.withdrawalDeadline?.citation.citation).toBe(
      'N.Y. Election Law § 6-158(11)',
    );
    // Charter city outside NYC: councilmanic district caps at 500 (§ 6-136(2)(f)); city-wide follows population.
    const buffaloCouncil = office({
      templateKey: 'buffalo-council-north',
      officeTypeId: 'city-council',
      jurisdictionKind: 'city',
      schedule: NY_MUNI_CHARTER,
      trackSet: NY_MUNI_PARTISAN,
      population: 278_000,
    });
    expect(trackOf(buffaloCouncil, primary, 'party_primary').signatures).toMatchObject({
      value: { kind: 'fixed', count: 500 },
      citation: { citation: 'N.Y. Election Law § 6-136(2)(f)' },
    });
    const buffaloMayor = office({
      templateKey: 'buffalo-mayor',
      officeTypeId: 'mayor',
      jurisdictionKind: 'city',
      schedule: NY_MUNI_CHARTER,
      trackSet: NY_MUNI_PARTISAN,
      population: 278_000,
    });
    expect(trackOf(buffaloMayor, primary, 'party_primary').signatures).toMatchObject({
      value: { kind: 'fixed', count: 2000 },
      citation: { citation: 'N.Y. Election Law § 6-136(2)(d)' },
    });
    expect(trackOf(buffaloMayor, general, 'independent').signatures).toMatchObject({
      value: { kind: 'fixed', count: 1500 },
      citation: { citation: 'N.Y. Election Law § 6-142(2)(a)' },
    });
  });

  it('the even-year act moves town offices', () => {
    // Odd years under § 80 before the act; 2025 for a two-year office whose term ended then (§ 5);
    // even years from 2026; never both systems in one year.
    expect(contestsOf(SUPERVISOR, 2023)).toEqual(partisanYear('2023-06-27', '2023-11-07'));
    expect(contestsOf(SUPERVISOR, 2024)).toEqual([]);
    expect(contestsOf(SUPERVISOR, 2025)).toEqual(partisanYear('2025-06-24', '2025-11-04'));
    expect(contestsOf(SUPERVISOR, 2026)).toEqual(partisanYear('2026-06-23', '2026-11-03'));
    expect(contestsOf(SUPERVISOR, 2027)).toEqual([]);
    expect(contestsOf(SUPERVISOR, 2028)).toEqual(partisanYear('2028-06-27', '2028-11-07'));
    // Town council seats serve four-year terms under Town Law § 24: seats elected in 2023 hold
    // their transitional election in 2027 (L. 2023, ch. 741, § 5) and seats elected in 2025 vote
    // in 2028; no regular four-year town council seat voted on November 3, 2026.
    expect(contestsOf(TOWN_COUNCIL, 2023)).toEqual(partisanYear('2023-06-27', '2023-11-07'));
    expect(contestsOf(TOWN_COUNCIL, 2025)).toEqual([]);
    expect(contestsOf(TOWN_COUNCIL, 2026)).toEqual([]);
    expect(contestsOf(TOWN_COUNCIL, 2027)).toEqual(partisanYear('2027-06-22', '2027-11-02'));
    expect(contestsOf(TOWN_COUNCIL, 2028)).toEqual(partisanYear('2028-06-27', '2028-11-07'));
    expect(contestsOf(TOWN_COUNCIL, 2029)).toEqual([]);
    expect(contestsOf(TOWN_COUNCIL, 2030)).toEqual(partisanYear('2030-06-25', '2030-11-05'));
    const [councilGeneral2027] = rules
      .contests({ office: TOWN_COUNCIL, year: 2027 })
      .filter((c) => c.kind === 'general');
    expect(councilGeneral2027?.dateCitation.citation).toBe('L. 2023, ch. 741, § 5');
    const [general2023] = rules
      .contests({ office: SUPERVISOR, year: 2023 })
      .filter((c) => c.kind === 'general');
    expect(general2023?.dateCitation.citation).toBe(
      'N.Y. Town Law § 80 (before L. 2023, ch. 741, § 1)',
    );
  });

  it("New York City's offices keep the Charter's years", () => {
    expect(contestsOf(NYC_MAYOR, 2025)).toEqual(partisanYear('2025-06-24', '2025-11-04'));
    expect(contestsOf(NYC_MAYOR, 2027)).toEqual([]);
    expect(contestsOf(NYC_MAYOR, 2029)).toEqual(partisanYear('2029-06-26', '2029-11-06'));
    // The council: 1977 and every fourth year, and the additional election of 2003 and every
    // twentieth year (2023, 2043).
    expect(contestsOf(NYC_COUNCIL, 2023)).toEqual(partisanYear('2023-06-27', '2023-11-07'));
    expect(contestsOf(NYC_COUNCIL, 2027)).toEqual([]);
    expect(contestsOf(NYC_COUNCIL, 2043)).toEqual(partisanYear('2043-06-23', '2043-11-03'));
    // An office of the schedule the Charter does not name gets none.
    expect(contestsOf(office({ ...NYC_MAYOR, templateKey: 'unknown' }), 2025)).toEqual([]);
  });

  it('villages vote in March', () => {
    // § 15-104: the third Tuesday in March, or March 18 when the third Tuesday is the 17th.
    expect(contestsOf(VILLAGE_TRUSTEES, 2025)).toEqual([['2025-03-18', 'general', null]]);
    expect(contestsOf(VILLAGE_TRUSTEES, 2026)).toEqual([['2026-03-18', 'general', null]]);
    expect(contestsOf(VILLAGE_TRUSTEES, 2027)).toEqual([['2027-03-16', 'general', null]]);
    expect(villageElectionDate(2037)).toBe('2037-03-18');
    // The 2026 petitions are computed from Tuesday, March 17 (§ 15-104(1)(b)).
    const track = trackOf(
      VILLAGE_TRUSTEES,
      { date: '2026-03-18', kind: 'general', party: null },
      'independent',
    );
    expect([track.opensOn?.value, track.closesOn.value, track.withdrawalDeadline?.value]).toEqual([
      '2026-02-03',
      '2026-02-10',
      '2026-02-13',
    ]);
    expect(track.opensOn?.citation.citation).toBe('N.Y. Election Law § 15-104(1)(b)');
    expect(track.withdrawalDeadline?.citation.citation).toBe('N.Y. Election Law § 15-108(8)(b)');
  });

  it("a village's signers follow the decennial place census, never the listing estimate", () => {
    expect(NY_VILLAGE_CENSUS.size).toBe(534);
    expect([...NY_VILLAGE_CENSUS.values()].reduce((total, n) => total + n, 0)).toBe(1_926_185);
    const contest: ContestRef = { date: '2027-03-16', kind: 'general', party: null };
    const target = { ...VILLAGE_TRUSTEES, population: 6_479 };
    const counts = new Map<number | null, number>();
    for (const geoid of NY_VILLAGE_CENSUS.keys()) {
      const t = trackOf({ ...target, districtKey: 'tiger:place:' + geoid }, contest, 'independent');
      const rule = t.signatures?.value;
      const count = rule?.kind === 'fixed' ? rule.count : null;
      counts.set(count, (counts.get(count) ?? 0) + 1);
    }
    expect(counts).toEqual(
      new Map([
        [null, 178],
        [50, 183],
        [75, 64],
        [100, 109],
      ]),
    );
    // Dexter (1,004), Lakewood (3,002), Penn Yan (5,056). Their modeled
    // thresholds span the three tiers even with the same listing estimate.
    for (const [geoid, count] of [
      ['3620500', 50],
      ['3641069', 75],
      ['3657177', 100],
    ] as const) {
      const ref = { ...target, districtKey: 'tiger:place:' + geoid };
      const signers = trackOf(ref, contest, 'independent').signatures;
      expect(signers?.value).toEqual({ kind: 'fixed', count });
      expect(signers?.citation.sourceUrl).toBe(
        'https://legislation.nysenate.gov/pdf/laws/ELN15-108/',
      );
      expect(signers?.citation.quote).toContain('and by at least fifty voters');
      expect(signers?.citation.quote).toContain('last federal decennial');
      expect(signers?.citation.citation).toContain(geoid);
      expect(
        trackOf(
          { ...ref, templateKey: 'village-mayor', officeTypeId: 'mayor', population: null },
          contest,
          'independent',
        ).signatures,
      ).toEqual(signers);
    }
    for (const key of [
      null,
      'tiger:place:3601187',
      'tiger:place:3651000',
      'tiger:place:9999999',
      'ward:3620500:1',
      'county_approx:census:123',
    ]) {
      expect(
        trackOf({ ...target, districtKey: key }, contest, 'independent').signatures,
      ).toBeNull();
    }
    const ref = { ...target, districtKey: 'tiger:place:3620500' };
    expect(
      trackOf({ ...ref, templateKey: 'village-mayor' }, contest, 'independent').signatures,
    ).toBeNull();
    expect(trackOf(ref, { ...contest, date: '2029-03-20' }, 'independent').signatures).toBeNull();
    expect(trackOf(ref, { ...contest, date: '2027-03-23' }, 'independent').signatures).toBeNull();
  });

  it("the village petitions roll off Lincoln's Birthday", () => {
    // 2030: thirty-five days before Tuesday, March 19 is Tuesday, February 12.
    const track = trackOf(
      VILLAGE_TRUSTEES,
      { date: '2030-03-19', kind: 'general', party: null },
      'independent',
    );
    expect(track.closesOn.value).toBe('2030-02-13');
    expect(track.closesOn.citation.citation).toBe('N.Y. Election Law § 1-106(1)');
  });

  it("the charter cities' offices keep their charters' years", () => {
    // Buffalo: the mayor in 2001 and each fourth year (§ 4-6), the comptroller and the district
    // council members in 2003 and every fourth year (§§ 3-5, 7-2).
    const buffaloMayor = charterOffice('buffalo-mayor', 'mayor', 4);
    expect(contestsOf(buffaloMayor, 2025)).toEqual(partisanYear('2025-06-24', '2025-11-04'));
    expect(contestsOf(buffaloMayor, 2027)).toEqual([]);
    const buffaloSouth = charterOffice('buffalo-council-south', 'city-council', 4);
    expect(contestsOf(buffaloSouth, 2025)).toEqual([]);
    expect(contestsOf(buffaloSouth, 2027)).toEqual(partisanYear('2027-06-22', '2027-11-02'));
    expect(rules.contests({ office: buffaloSouth, year: 2027 }).at(-1)?.dateCitation.citation).toBe(
      'Buffalo City Charter § 3-5',
    );
    // Rochester's mayor: 1985 and every fourth year (§ 3-1).
    expect(contestsOf(charterOffice('rochester-mayor', 'mayor', 4), 2029)).toEqual(
      partisanYear('2029-06-26', '2029-11-06'),
    );
    // Syracuse: the mayor 1961 and each fourth year (§ 5-201); the auditor 1963 and each four
    // years (§ 5-504(1)); the district councilors every odd year (§§ 3-101(2)(c), 3-103(1)(b)).
    expect(contestsOf(charterOffice('syracuse-mayor', 'mayor', 4), 2025)).toEqual(
      partisanYear('2025-06-24', '2025-11-04'),
    );
    const auditor = charterOffice('syracuse-auditor', 'city-officer', 4);
    expect(contestsOf(auditor, 2025)).toEqual([]);
    expect(contestsOf(auditor, 2027)).toEqual(partisanYear('2027-06-22', '2027-11-02'));
    const district = charterOffice('syracuse-council', 'city-council', 2);
    expect(contestsOf(district, 2025)).toEqual(partisanYear('2025-06-24', '2025-11-04'));
    expect(contestsOf(district, 2026)).toEqual([]);
    expect(contestsOf(district, 2027)).toEqual(partisanYear('2027-06-22', '2027-11-02'));
    // Albany's chief city auditor: first elected in November 2009, four-year terms (§ 201).
    const albanyAuditor = charterOffice('albany-chief-city-auditor', 'city-officer', 4);
    expect(contestsOf(albanyAuditor, 2029)).toEqual(partisanYear('2029-06-26', '2029-11-06'));
    expect(contestsOf(albanyAuditor, 2027)).toEqual([]);
    // Yonkers: the mayor and districts one, three and five from 2003; the president and districts
    // two, four and six from 2005 (§ C2-2(B)).
    expect(contestsOf(charterOffice('yonkers-mayor', 'mayor', 4), 2027)).toEqual(
      partisanYear('2027-06-22', '2027-11-02'),
    );
    expect(
      contestsOf(charterOffice('yonkers-council-district-3', 'city-council', 4), 2025),
    ).toEqual([]);
    expect(
      contestsOf(charterOffice('yonkers-council-district-4', 'city-council', 4), 2025),
    ).toEqual(partisanYear('2025-06-24', '2025-11-04'));
    expect(contestsOf(charterOffice('yonkers-council-president', 'city-council', 4), 2029)).toEqual(
      partisanYear('2029-06-26', '2029-11-06'),
    );
  });

  it('a charter office whose charter states no year has no contest', () => {
    // Albany § 202 elects its mayor and treasurer every four years and Rochester § 2-22 holds the
    // city election each odd year, but neither names a year for these offices (D-923).
    for (const key of ['albany-mayor', 'albany-treasurer', 'rochester-council-at-large']) {
      expect(NY_CHARTER_CYCLES[key], key).toBeNull();
      for (const year of [2025, 2026, 2027]) {
        expect(contestsOf(charterOffice(key, 'mayor', 4), year), key).toEqual([]);
      }
    }
    // An entry the part does not know is a template error.
    expect(() => contestsOf(charterOffice('ithaca-mayor', 'mayor', 4), 2025)).toThrow(RangeError);
  });

  it("a charter city's tracks are the designating, opportunity and independent petitions", () => {
    const mayor = charterOffice('buffalo-mayor', 'mayor', 4);
    const primary: ContestRef = { date: '2025-06-24', kind: 'primary', party: 'democratic' };
    const designating = trackOf(mayor, primary, 'party_primary');
    // No number of § 6-136(2) is written for a city outside New York City.
    expect([designating.closesOn.value, designating.signatures]).toEqual(['2025-04-03', null]);
    const general: ContestRef = { date: '2025-11-04', kind: 'general', party: null };
    expect(trackOf(mayor, general, 'independent').closesOn.value).toBe('2025-05-27');
  });

  it('a city whose charter was not read has no contest or track', () => {
    expect(contestsOf(CITY_PLACEHOLDER, 2025)).toEqual([]);
    expect(
      rules.filingTracks({
        office: CITY_PLACEHOLDER,
        contest: { date: '2025-11-04', kind: 'general', party: null },
      }),
    ).toEqual([]);
  });

  it('general elections certify 35 days after election day under N.Y. Elec. Law § 9-214', () => {
    const cert = rules.certificationDate({
      office: SUPERVISOR,
      contest: { date: '2026-11-03', kind: 'general', party: null },
    });
    expect(cert?.value).toBe('2026-12-08');
    expect(cert?.citation.citation).toBe('N.Y. Elec. Law § 9-214');
    expect(
      rules.certificationDate({
        office: SUPERVISOR,
        contest: { date: '2026-06-23', kind: 'primary', party: 'democratic' },
      }),
    ).toBeNull();
  });

  it('filed NY town local laws govern four-year terms and effective-dated appointed offices', () => {
    // Western LL 2/2026: four-year supervisor term begins with the 2026 election (effective 2027-01-01).
    const westernSup = office({ jurisdictionKey: 'census:170911', termYears: 4 });
    expect(contestsOf(westernSup, 2025)).toEqual(partisanYear('2025-06-24', '2025-11-04'));
    expect(contestsOf(westernSup, 2026)).toEqual(partisanYear('2026-06-23', '2026-11-03'));
    expect(contestsOf(westernSup, 2028)).toEqual([]);
    expect(contestsOf(westernSup, 2030)).toEqual(partisanYear('2030-06-25', '2030-11-05'));

    // Virgil LL 3/2026: 2026 remains a two-year term; four-year term starts with the 2028 election.
    const virgilSup = office({ jurisdictionKey: 'census:170782' });
    expect(contestsOf(virgilSup, 2026)).toEqual(partisanYear('2026-06-23', '2026-11-03'));
    expect(contestsOf(virgilSup, 2028)).toEqual(partisanYear('2028-06-27', '2028-11-07'));
    expect(contestsOf(virgilSup, 2030)).toEqual([]);
    expect(contestsOf(virgilSup, 2032)).toEqual(partisanYear('2032-06-22', '2032-11-02'));

    // Poughkeepsie LL 15/2025: four-year clerk term began with the 2025 election -> transitional
    // three-year term ending 2028, so no 2026 vote and next regular election in 2028.
    const poughkeepsieClerk = office({
      jurisdictionKey: 'census:170798',
      templateKey: 'town-clerk',
      officeTypeId: 'township-officer',
      termYears: 4,
    });
    expect(contestsOf(poughkeepsieClerk, 2025)).toEqual(partisanYear('2025-06-24', '2025-11-04'));
    expect(contestsOf(poughkeepsieClerk, 2026)).toEqual([]);
    expect(contestsOf(poughkeepsieClerk, 2028)).toEqual(partisanYear('2028-06-27', '2028-11-07'));

    // Gainesville LL 2/2024: four-year highway superintendent elected in 2023 -> 2027 transition -> 2030.
    const gainesvilleHwy = office({
      jurisdictionKey: 'census:205012',
      templateKey: 'town-highway-superintendent',
      officeTypeId: 'township-officer',
      termYears: 4,
    });
    expect(contestsOf(gainesvilleHwy, 2025)).toEqual([]);
    expect(contestsOf(gainesvilleHwy, 2026)).toEqual([]);
    expect(contestsOf(gainesvilleHwy, 2027)).toEqual(partisanYear('2027-06-22', '2027-11-02'));
    expect(contestsOf(gainesvilleHwy, 2030)).toEqual(partisanYear('2030-06-25', '2030-11-05'));

    // Santa Clara LL 2/2026: elective town clerk abolished effective 2027-01-01 -> no 2026+ election.
    const santaClaraClerk = office({
      jurisdictionKey: 'census:131355',
      templateKey: 'town-clerk',
      officeTypeId: 'township-officer',
    });
    expect(contestsOf(santaClaraClerk, 2025)).toEqual(partisanYear('2025-06-24', '2025-11-04'));
    expect(contestsOf(santaClaraClerk, 2026)).toEqual([]);
    expect(contestsOf(santaClaraClerk, 2028)).toEqual([]);

    // Romulus LL 1/2025: elective town clerk continues through 2027-12-31, appointed from 2028-01-01.
    const romulusClerk = office({
      jurisdictionKey: 'census:171006',
      templateKey: 'town-clerk',
      officeTypeId: 'township-officer',
    });
    expect(contestsOf(romulusClerk, 2026)).toEqual(partisanYear('2026-06-23', '2026-11-03'));
    expect(contestsOf(romulusClerk, 2028)).toEqual([]);
  });

  it('NY_MUNI_CITY and unanchored charter offices follow only the office cycle and stay in odd years', () => {
    const certified2023 = {
      first: 2023,
      every: 4,
      citation: {
        citation: 'County Board of Elections 2023 certified canvass',
        sourceUrl: 'https://example.test/ny/2023-canvass',
        quote: 'City Mayor, 4-year term, November 7, 2023',
        validFrom: '2023-11-07' as const,
        validTo: null,
      },
    };
    const cityMayor = office({
      schedule: NY_MUNI_CITY,
      trackSet: NY_MUNI_CITY,
      templateKey: 'city-mayor',
      officeTypeId: 'mayor',
      jurisdictionKind: 'city',
      termYears: 4,
      derivedCycle: certified2023,
    });
    // Certified 2023 vote -> June 22, 2027 primary and November 2, 2027 general; never shifted to even years.
    expect(contestsOf(cityMayor, 2027)).toEqual(partisanYear('2027-06-22', '2027-11-02'));
    expect(contestsOf(cityMayor, 2026)).toEqual([]);
    expect(contestsOf(cityMayor, 2028)).toEqual([]);
    expect(contestsOf(cityMayor, 2029)).toEqual([]);

    // Without a derived cycle, NY_MUNI_CITY still emits no contest.
    const unanchoredCity = { ...cityMayor, derivedCycle: null };
    expect(contestsOf(unanchoredCity, 2027)).toEqual([]);

    // Unanchored charter entries (Albany mayor, Rochester council) also respect a derived cycle.
    const albanyMayor = office({
      schedule: NY_MUNI_CHARTER,
      trackSet: NY_MUNI_PARTISAN,
      templateKey: 'albany-mayor',
      officeTypeId: 'mayor',
      jurisdictionKind: 'city',
      termYears: 4,
      derivedCycle: { ...certified2023, first: 2025 },
    });
    expect(contestsOf(albanyMayor, 2029)).toEqual(partisanYear('2029-06-26', '2029-11-06'));
    expect(contestsOf(albanyMayor, 2027)).toEqual([]);
    expect(contestsOf({ ...albanyMayor, derivedCycle: null }, 2029)).toEqual([]);
  });

  it('no computed 2028 date in a fixture', () => {
    // data/wave-dates.yaml: NY's first_2028_window_opens, 2028-01-27, computed from statute; no
    // 2028 date at all is a fixture.
    for (const fixture of NY_MUNICIPAL_FIXTURES) {
      expect(JSON.stringify(fixture)).not.toContain('2028-01-27');
      expect(JSON.stringify(fixture)).not.toMatch(/2028-\d\d-\d\d/);
    }
  });
});
