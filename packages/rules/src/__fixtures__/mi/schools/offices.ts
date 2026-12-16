// The fixture offices of Michigan's school and education family, the calendars they come from, and
// the helpers that write one case per office: only the keys the part reads.
import type { RulesFixture } from '../../../types.ts';

type Case = RulesFixture['cases'][number];
export type Office = Case['office'];
type Contests = RulesFixture['contests'][number]['expect'];
type Named = readonly (readonly [string, Office])[];

const LOCAL = {
  officeTypeId: 'school-board',
  jurisdictionKind: 'school_district',
  schedule: 'mi_school_board',
  trackSet: 'mi_school_nonpartisan',
  partisan: false,
  staggerGroup: null,
  countyGeoid: null,
  payAnnualCents: null,
  population: null,
} as const;
const STATEWIDE = {
  jurisdictionKind: 'state',
  schedule: 'mi_school_statewide_boards',
  trackSet: 'mi_school_convention',
  partisan: true,
  staggerGroup: null,
  termYears: 8,
  countyGeoid: null,
  payAnnualCents: null,
  population: null,
} as const;

/** A member of a local board on the fragment's placeholder entry: size and term not known. */
export const BOARD_MEMBER: Office = {
  ...LOCAL,
  templateKey: 'local-school-board-member',
  termYears: null,
};
/** A member of the Detroit Public Schools Community District's board (MCL 380.384). */
export const DETROIT_BOARD_MEMBER: Office = {
  ...LOCAL,
  templateKey: 'detroit-community-district-board',
  termYears: 4,
};
/** A trustee of a community college district (MCL 389.54). */
export const COMMUNITY_COLLEGE_TRUSTEE: Office = {
  ...LOCAL,
  templateKey: 'community-college-trustees',
  officeTypeId: 'community-college-board',
  termYears: 6,
};
/**
 * A trustee district of the Wayne County Community College District (MCL 389.82, 389.83). Its
 * election years come only from a result-derived cycle; this test office stands in for one with
 * a cycle anchored in 2022, so the part gives it contests to walk.
 */
export const WCCCD_TRUSTEE: Office = {
  ...LOCAL,
  templateKey: 'wayne-county-community-college-trustees',
  officeTypeId: 'community-college-board',
  schedule: 'mi_school_wcccd',
  trackSet: 'mi_school_wcccd',
  termYears: 6,
  derivedCycle: {
    first: 2022,
    every: 2,
    citation: {
      citation: 'test cycle',
      sourceUrl: 'https://www.legislature.mi.gov/Laws/MCL?objectName=mcl-389-83',
      quote: 'Each of the 9 trustees shall commence his or her term of office on January 1 following his or her election.',
      validFrom: '2022-01-01',
      validTo: null,
    },
  },
};
export const STATE_BOARD_MEMBER: Office = {
  ...STATEWIDE,
  templateKey: 'state-board-of-education',
  officeTypeId: 'state-education-board',
};
export const UM_REGENT: Office = {
  ...STATEWIDE,
  templateKey: 'university-of-michigan-regents',
  officeTypeId: 'university-regent',
};
export const MSU_TRUSTEE: Office = {
  ...STATEWIDE,
  templateKey: 'michigan-state-university-trustees',
  officeTypeId: 'university-regent',
};
export const WSU_GOVERNOR: Office = {
  ...STATEWIDE,
  templateKey: 'wayne-state-university-governors',
  officeTypeId: 'university-regent',
};

/** The boards that file at the general November election. */
export const LOCAL_BOARDS: Named = [
  ['school-board', BOARD_MEMBER],
  ['detroit-board', DETROIT_BOARD_MEMBER],
  ['community-college', COMMUNITY_COLLEGE_TRUSTEE],
];
/** The boards the parties' fall state conventions nominate. */
export const STATEWIDE_BOARDS: Named = [
  ['state-board', STATE_BOARD_MEMBER],
  ['um-regents', UM_REGENT],
  ['msu-trustees', MSU_TRUSTEE],
  ['wsu-governors', WSU_GOVERNOR],
];

/** One paper of each office for one contest, as one publication gives it. */
export function cases(
  year: number,
  contest: Case['contest'],
  offices: Named,
  suffix: string,
  expect: Case['expect'][number],
  quote: string,
): Case[] {
  return offices.map(([name, office]) => ({
    id: `mi-${String(year)}-${name}-${suffix}`,
    office,
    contest,
    expect: [expect],
    quote,
  }));
}

/** One contest list per office of a year, all from one publication. */
export function contestsOf(
  year: number,
  offices: Named,
  expect: Contests,
  quote: string,
): RulesFixture['contests'][number][] {
  return offices.map(([name, office]) => ({
    id: `mi-${String(year)}-${name}-contests`,
    office,
    year,
    expect,
    quote,
  }));
}

/** The Bureau of Elections' 2022 Michigan Election Dates booklet, as Cheboygan County publishes it. */
export const SOURCE_2022: RulesFixture['source'] = {
  title:
    'Michigan Department of State, 2022 Michigan Election Dates (booklet, published on the Cheboygan County website)',
  url: 'https://www.cheboygancounty.net/wp-content/uploads/2021/12/2022-Election-Dates-Booklet.pdf',
  retrievedOn: '2026-12-14',
  sha256: '98eaaedb4fe834e37c0abc9363c374716e5250a02d4069ba1d6c350c5a0fa5bf',
};
/** The August to November 2024 Election Dates calendar, as Montcalm County publishes it. */
export const SOURCE_2024: RulesFixture['source'] = {
  title: 'August - November 2024 Election Dates (published on the Montcalm County website)',
  url: 'https://montcalmcountymi.gov/DocumentCenter/View/4411',
  retrievedOn: '2026-12-14',
  sha256: 'ef5425afe323382d1570ffd84e62960f5ec5f731a0300bdc7fbe0dc4fa009a52',
};
/** The August to November 2026 Election Dates calendar, as the Wayne County Clerk publishes it. */
export const SOURCE_2026: RulesFixture['source'] = {
  title: 'August – November 2026 Election Dates (Wayne County Clerk)',
  url: 'https://www.waynecountymi.gov/files/assets/mainsite/v/1/clerk/documents/elections/aug-nov-election-dates-2026.pdf',
  retrievedOn: '2026-12-14',
  sha256: '36655cf5ace98129dfefcb83567221c605d14bfa852f05c544ebc560b44136d3',
};
