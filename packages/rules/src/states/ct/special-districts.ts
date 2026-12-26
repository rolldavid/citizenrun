// Connecticut's special-districts family: chapter 105 districts elect officers at annual
// meetings whose exact dates each district sets in its bylaws (C.G.S. § 7-327), except six
// verified special-act and municipal-ballot districts with fixed election days:
// - South Fire District (Middletown): annual election on the first Monday in February.
// - Norwalk First, Second, Third, and Sixth Taxing Districts and Windham First Taxing District:
//   municipal general election in November of odd-numbered years.
import type { StateRulesPart } from '../../compose.ts';
import { MONDAY, novemberElectionDay, nthWeekdayOfMonth } from '../../dates.ts';
import type { Citation, ContestOut } from '../../types.ts';

const FEBRUARY = 2;

const SOUTH_FIRE_DISTRICT_CITE: Citation = {
  citation: 'South Fire District (Middletown) Special Act Charter — Board of Fire Commissioners',
  sourceUrl: 'https://www.southfiredistrict.com/about/fire-commission/board-members/',
  quote:
    'The five-member Board of Fire Commissioners serves staggered five-year terms, with one commissioner elected each year on the first Monday in February.',
  validFrom: '2025-01-01',
  validTo: null,
};

const ODD_YEAR_NOVEMBER_DISTRICT_CITE: Citation = {
  citation:
    'Conn. Gen. Stat. § 9-164; CT Secretary of the State Municipal Election Returns (Nov 4, 2025)',
  sourceUrl: 'https://portal.ct.gov/sots/election-services/election-results/election-results',
  quote:
    'Regular municipal elections are held on the Tuesday after the first Monday of November in odd-numbered years; Norwalk First, Second, Third, and Sixth Taxing Districts and Windham First Taxing District appear on the odd-year municipal ballot.',
  validFrom: '2025-01-01',
  validTo: null,
};

export type CtDistrictElectionRule = 'first_monday_february' | 'odd_year_november';

/** Verified fixed election-day schedules for six Connecticut special districts. */
export const CT_SPECIAL_DISTRICT_SCHEDULES: ReadonlyMap<string, CtDistrictElectionRule> = new Map([
  ['census:144205', 'first_monday_february'], // South Fire District (Middletown)
  ['census:144102', 'odd_year_november'], // Norwalk Water Department First Tax District
  ['census:144103', 'odd_year_november'], // Norwalk 2ND Tax District
  ['census:124069', 'odd_year_november'], // Norwalk 3RD Tax District
  ['census:144104', 'odd_year_november'], // Norwalk City 6TH Tax District
  ['census:101800', 'odd_year_november'], // Windham First Taxing District
]);

function districtContests(
  jurisdictionKey: string | null | undefined,
  year: number,
): readonly ContestOut[] {
  if (!jurisdictionKey) return [];
  const rule = CT_SPECIAL_DISTRICT_SCHEDULES.get(jurisdictionKey);
  if (rule === 'first_monday_february') {
    return [
      {
        date: nthWeekdayOfMonth(year, FEBRUARY, MONDAY, 1),
        kind: 'general',
        party: null,
        dateCitation: SOUTH_FIRE_DISTRICT_CITE,
        electsOutright: false,
      },
    ];
  }
  if (rule === 'odd_year_november') {
    return Number.isInteger(year) && Math.abs(year % 2) === 1
      ? [
          {
            date: novemberElectionDay(year),
            kind: 'general',
            party: null,
            dateCitation: ODD_YEAR_NOVEMBER_DISTRICT_CITE,
            electsOutright: false,
          },
        ]
      : [];
  }
  return [];
}

export const ctSpecialDistrictsPart: StateRulesPart = {
  family: 'special-districts',
  schedules: ['ct_district_meeting'],
  trackSets: ['ct_district_meeting'],
  runPlanOfficeTypes: [],
  contests: ({ office, year }) => {
    if (office.schedule === 'ct_district_meeting') {
      return districtContests(office.jurisdictionKey, year);
    }
    throw new RangeError(`CT special districts: unknown schedule ${office.schedule}`);
  },
  filingTracks: ({ office }) => {
    if (office.trackSet === 'ct_district_meeting') {
      return [];
    }
    throw new RangeError(`CT special districts: unknown track set ${office.trackSet}`);
  },
  certificationDate: ({ office }) => {
    if (office.schedule === 'ct_district_meeting') {
      return null;
    }
    throw new RangeError(`CT special districts: unknown schedule ${office.schedule}`);
  },
  runPlan: () => null,
};
