// The District of Columbia's composed module (D-950, D-951): every family's fixtures through the
// shared checker with the District's own holidays (D.C. Code § 28-2701), and the state brief's
// cases through the composed module. Every expected date is written by hand from the cited
// sections and the Board of Elections' published calendars, never read from the module.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { DC_FIXTURES, DC_STATEWIDE_STATUTE_CASES } from '../__fixtures__/dc/index.ts';
import { ANC_OFFICES } from '../__fixtures__/dc/municipal/offices.ts';
import { DEMOCRATIC_COMMITTEE } from '../__fixtures__/dc/party/offices.ts';
import { SBOE_WARD_6 } from '../__fixtures__/dc/schools/offices.ts';
import { fixtureOffice, runStateRulesSuite } from '../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../testing/check-fixtures.ts';
import type { ContestRef, OfficeRef, TrackKind, TrackOut } from '../types.ts';
import { dcRules } from './dc.ts';
import { dcCountiesPart } from './dc/counties.ts';
import { dcCourtsPart } from './dc/courts.ts';
import { dcMunicipalPart } from './dc/municipal.ts';
import { dcPartyPart } from './dc/party.ts';
import { dcSchoolsPart } from './dc/schools.ts';
import { dcSpecialDistrictsPart } from './dc/special-districts.ts';
import { dcStatewidePart } from './dc/statewide.ts';
import { assertRunPlanTemplate } from './run-plan-table.ts';

const PARTS = [
  dcStatewidePart,
  dcCountiesPart,
  dcMunicipalPart,
  dcSchoolsPart,
  dcSpecialDistrictsPart,
  dcCourtsPart,
  dcPartyPart,
] as const;

/** The statewide family's published years in reach and the publications it awaits (D-967). */
const PUBLISHED_YEARS = [2024, 2026] as const;
const AWAITED =
  "The Board of Elections' calendars of important dates and deadlines for the June 21, 2022 primary and the November 8, 2022 general, no longer published on dcboe.org; each replaces the 2022 statute cases when a copy is read from the Board's own host.";
const STATEWIDE_REASON =
  'The Board removes each past year from its elections page, so its 2024 and 2026 calendars are the published years in reach; the 2022 statute cases are worked by hand from § 1-1001.08.';

/** The union of the families' declarations, as each family test wrote it. */
const declaredRules: readonly RuleDeclaration[] = [
  // Statewide: the first filing day, the 115th day before a Tuesday primary, is a Saturday.
  {
    id: 'dc.dc_partisan.party_primary',
    trackSet: 'dc_partisan',
    track: 'party_primary',
    rolled: {
      sparse: true,
      publishedYears: PUBLISHED_YEARS,
      awaited: AWAITED,
      roll: {
        caseId: 'dc-statewide-2026-primary-council-ward',
        field: 'opensOn',
        unrolled: '2026-02-21',
        direction: 'next_business_day',
      },
      reason: STATEWIDE_REASON,
    },
  },
  {
    id: 'dc.dc_partisan.independent',
    trackSet: 'dc_partisan',
    track: 'independent',
    rolled: {
      sparse: true,
      publishedYears: PUBLISHED_YEARS,
      awaited: AWAITED,
      roll: {
        never: true,
        fields: ['closesOn'],
        reason:
          '§ 1-1001.08(j)(1): the 90th day before a general on the Tuesday after the first Monday of November (2 to 8 November) is a Wednesday, 4 to 10 August. No legal holiday of § 28-2701 falls in August: Independence Day is 4 July and Labor Day the first Monday of September.',
      },
      reason: STATEWIDE_REASON,
    },
  },
  // Statewide: the primary write-in declaration of 2026 falls on Juneteenth (Friday 19 June).
  {
    id: 'dc.dc_partisan.write_in',
    trackSet: 'dc_partisan',
    track: 'write_in',
    rolled: {
      sparse: true,
      publishedYears: PUBLISHED_YEARS,
      awaited: AWAITED,
      roll: {
        caseId: 'dc-statewide-2026-primary-council-ward',
        field: 'closesOn',
        unrolled: '2026-06-19',
        direction: 'next_business_day',
      },
      reason: STATEWIDE_REASON,
    },
  },
  // Municipal: the commissioner's petition, due on the 90th day before the general.
  {
    id: 'dc.dc_muni_anc_petition.nonpartisan',
    trackSet: 'dc_muni_anc_petition',
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['closesOn', 'petitionDue'],
      reason:
        'The petition is due on the 90th calendar day before the general election (1-309.05(b)(1)(A)), which is the Tuesday after the first Monday in November (November 2 to 8, 1-309.06(a)); 90 days before it is always a Wednesday from August 3 to August 9, and no legal holiday of the nation or of the District falls on a day from August 3 to August 9',
    },
  },
  // Schools: 13 July 2024, the 115th day before the general, was a Saturday.
  {
    id: 'dc.dc_school_nonpartisan.nonpartisan',
    trackSet: 'dc_school_nonpartisan',
    track: 'nonpartisan',
    rolled: {
      caseId: 'dc-2024-general-sboeAtLarge',
      field: 'opensOn',
      unrolled: '2024-07-13',
      direction: 'next_business_day',
    },
  },
  // Party: 21 February 2026, the 115th day before the primary, was a Saturday.
  {
    id: 'dc.dc_party_primary.party_primary',
    trackSet: 'dc_party_primary',
    track: 'party_primary',
    rolled: {
      caseId: 'dc-2026-primary-democratic-committee',
      field: 'opensOn',
      unrolled: '2026-02-21',
      direction: 'next_business_day',
    },
  },
];

describe('every family fixture reproduces the published calendars', () => {
  runStateRulesSuite({
    state: 'DC',
    rules: dcRules,
    fixtures: [...DC_FIXTURES, ...DC_STATEWIDE_STATUTE_CASES],
    declaredRules,
    // The Board of Elections' hosts and the Council's law library.
    officialHosts: [
      'dcboe.org',
      'www.dcboe.org',
      'electionresults.dcboe.org',
      'code.dccouncil.gov',
    ],
    // Nominated at a party primary or by a general election nominating petition; the
    // commissioners, the State Board of Education and the party committees have no such pair.
    partisanOfficeTypes: [
      'state-senate',
      'mayor',
      'attorney-general',
      'us-house',
      'statewide-executive-other',
    ],
    partyPrimaryExempt: false,
  });
});

function stateOffice(
  officeTypeId: string,
  schedule: string,
  staggerGroup: string | null = null,
  trackSet = 'dc_partisan',
): OfficeRef {
  return {
    state: 'DC',
    templateKey: officeTypeId,
    officeTypeId,
    jurisdictionKind: 'state',
    countyGeoid: null,
    partisan: true,
    schedule,
    trackSet,
    staggerGroup,
    termYears: 4,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
  };
}

const WARD_A = stateOffice('state-senate', 'dc_council_ward', 'A');
const WARD_B = stateOffice('state-senate', 'dc_council_ward', 'B');
const SENATE = stateOffice('us-senate', 'dc_no_senate', null, 'dc_none');
const ANC = fixtureOffice('DC', ANC_OFFICES.anc1a, 'dc state test');
const SBOE_WARD = fixtureOffice('DC', SBOE_WARD_6, 'dc state test');
const COMMITTEE = fixtureOffice('DC', DEMOCRATIC_COMMITTEE, 'dc state test');

const generals = (office: OfficeRef, from: number, to: number): readonly number[] => {
  const out: number[] = [];
  for (let year = from; year <= to; year += 1) {
    if (dcRules.contests({ office, year }).some((c) => c.kind === 'general')) {
      out.push(year);
    }
  }
  return out;
};

function byKind(tracks: readonly TrackOut[], kind: TrackKind): TrackOut {
  const found = tracks.filter((t) => t.track === kind);
  expect(found, kind).toHaveLength(1);
  const [only] = found;
  if (only === undefined) {
    throw new Error(`no ${kind} track`);
  }
  return only;
}

const primary = (date: string, party = 'democratic'): ContestRef => ({
  date,
  kind: 'primary',
  party,
});
const general = (date: string): ContestRef => ({ date, kind: 'general', party: null });

describe('DC composed module', () => {
  it('composes the seven parts in the family order', () => {
    expect(dcRules.state).toBe('DC');
    expect(dcRules.schedules).toEqual(PARTS.flatMap((part) => part.schedules));
    expect(dcRules.trackSets).toEqual(PARTS.flatMap((part) => part.trackSets));
  });

  it("the state's holidays move the cases the families left", () => {
    // No family left a case to the state test: the statewide family already ran on the
    // District's holidays, and every other family's moved dates moved over a weekend. The suite
    // above runs every family's cases on the District's list.
    expect(DC_FIXTURES.length).toBeGreaterThan(0);
  });

  it('ward seats follow the stagger', async () => {
    await eachZone(() => {
      // Wards 1, 3, 5 and 6 in each non-presidential year, wards 2, 4, 7 and 8 in each
      // presidential year (the Board's ballot access page).
      expect(generals(WARD_A, 2024, 2027)).toEqual([2026]);
      expect(generals(WARD_B, 2024, 2027)).toEqual([2024]);
    });
  });

  it('the 2026 primary petition', async () => {
    await eachZone(() => {
      // The 2026 primary calendar: petitions from Friday 23 January; the first filing day,
      // Saturday 21 February, moves to Monday 23 February; filed by 5:00 p.m. on 18 March.
      const ward = byKind(
        dcRules.filingTracks({ office: WARD_A, contest: primary('2026-06-16') }),
        'party_primary',
      );
      expect([
        ward.petitionOpens?.value,
        ward.opensOn?.value,
        ward.closesOn.value,
        ward.closesTime?.value,
      ]).toEqual(['2026-01-23', '2026-02-23', '2026-03-18', '17:00']);
    });
  });

  it('ANC and State Board of Education seats are nonpartisan', async () => {
    await eachZone(() => {
      for (const office of [ANC, SBOE_WARD]) {
        const contests = dcRules.contests({ office, year: 2026 });
        expect(
          contests.map((c) => [c.date, c.kind, c.party]),
          office.templateKey,
        ).toEqual([['2026-11-03', 'general', null]]);
        expect(
          dcRules.filingTracks({ office, contest: general('2026-11-03') }).map((t) => t.track),
          office.templateKey,
        ).toEqual(['nonpartisan']);
      }
    });
  });

  it('no Senate contest', async () => {
    await eachZone(() => {
      for (let year = 2022; year <= 2032; year += 1) {
        expect(dcRules.contests({ office: SENATE, year })).toEqual([]);
      }
      expect(dcRules.filingTracks({ office: SENATE, contest: general('2026-11-03') })).toEqual([]);
    });
  });

  it('holidays carry citations', async () => {
    await eachZone(() => {
      const calendar = dcRules.holidays(2026);
      expect(calendar.state).toBe('DC');
      expect(calendar.holidays.length).toBeGreaterThan(0);
      for (const holiday of calendar.holidays) {
        expect(holiday.citation.citation).toBe('D.C. Code § 28-2701');
        expect(holiday.citation.quote.length).toBeGreaterThan(0);
      }
      // District of Columbia Emancipation Day, 16 April 2026 (a Thursday).
      expect(calendar.holidays.map((h) => h.date)).toContain('2026-04-16');
    });
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      const cases = [...DC_FIXTURES, ...DC_STATEWIDE_STATUTE_CASES].flatMap((f) => f.cases);
      expect(cases.length).toBeGreaterThan(0);
      for (const c of cases) {
        const office = fixtureOffice('DC', c.office, c.id);
        const kinds = dcRules.filingTracks({ office, contest: c.contest }).map((t) => t.track);
        expect(new Set(kinds).size, c.id).toBe(kinds.length);
      }
    });
  });

  it('run plan for a party-primary filer, an independent filer and a nonpartisan filer', () => {
    const generic = [
      'check_eligibility',
      'choose_ballot_line',
      'collect_signatures',
      'prepare_declaration',
      'pay_filing_fee',
      'file_paperwork',
      'confirm_on_ballot',
    ];
    const plans = [
      dcRules.runPlan('state-senate', 'party_primary', '2026-01-23'),
      dcRules.runPlan('state-senate', 'independent', '2026-06-12'),
      dcRules.runPlan('state-education-board', 'nonpartisan', '2026-06-12'),
      dcRules.runPlan('city-council', 'nonpartisan', '2026-07-06'),
      dcRules.runPlan('party-committee', 'party_primary', '2026-01-23'),
    ];
    for (const plan of plans) {
      expect(plan).not.toBeNull();
      if (plan === null) continue;
      assertRunPlanTemplate(plan, 'DC');
      expect(plan.steps.map((s) => s.id).filter((id) => id !== 'register_committee')).toEqual(
        generic,
      );
    }
    // The party committee's plan is the party family's, through the composed module.
    expect(
      dcRules
        .runPlan('party-committee', 'party_primary', '2026-01-23')
        ?.steps.find((s) => s.id === 'collect_signatures')?.anchor,
    ).toBe('closes_on');
  });

  it("a party committee is elected on its party's 2026 primary ballot", async () => {
    await eachZone(() => {
      // § 1-1001.10(a)(1) and (a)(3)(A): the 3rd Tuesday of June 2026, at the party's request
      // (its 2026 plan), electing outright.
      expect(
        dcRules
          .contests({ office: COMMITTEE, year: 2026 })
          .map((c) => [c.date, c.kind, c.party, c.electsOutright]),
      ).toEqual([['2026-06-16', 'primary', 'democratic', true]]);
    });
  });

  it('no computed date in a fixture', () => {
    // data/wave-dates.yaml's District row is computed from statute (2028-02-12).
    const text = JSON.stringify([...DC_FIXTURES, ...DC_STATEWIDE_STATUTE_CASES]);
    expect(text).not.toContain('2028-02-12');
    expect(text.match(/2028-\d\d-\d\d/g)).toBeNull();
  });
});
