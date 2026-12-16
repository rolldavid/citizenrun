// The fixture offices of Michigan's counties family, the calendars they come from, and the helpers
// that write one case per office: only the keys the part reads.
import type { RulesFixture } from '../../../types.ts';

type Case = RulesFixture['cases'][number];
export type Office = Case['office'];
type Contests = RulesFixture['contests'][number]['expect'];

/** Wayne County's population in the Census listing the template's units carry. */
const WAYNE = 1_771_063;
const OAKLAND = 1_296_888;
const MACOMB = 886_175;

const OFFICER = {
  jurisdictionKind: 'county',
  schedule: 'mi_county_partisan',
  trackSet: 'mi_county_partisan',
  partisan: true,
  staggerGroup: 'A',
  termYears: 4,
} as const;

/** Wayne County's chief executive officer (Wayne County Charter §§ 8.120, 9.111): 2022, 2026. */
export const WAYNE_EXECUTIVE: Office = {
  ...OFFICER,
  templateKey: 'wayne-county-executive',
  officeTypeId: 'county-executive',
  population: WAYNE,
};
/** Macomb County's executive, elected with the Governor (Macomb County Charter § 3.2). */
export const MACOMB_EXECUTIVE: Office = {
  ...OFFICER,
  templateKey: 'macomb-county-executive',
  officeTypeId: 'county-executive',
  population: MACOMB,
};
/** Oakland County's executive, elected with the county officers (MCL 45.559(1)): 2024, 2028. */
export const OAKLAND_EXECUTIVE: Office = {
  ...OFFICER,
  templateKey: 'oakland-county-executive',
  officeTypeId: 'county-executive',
  population: OAKLAND,
};

function officer(templateKey: string, officeTypeId: string): Office {
  return { ...OFFICER, templateKey, officeTypeId, population: WAYNE };
}

/** The county officers of MCL 168.200, elected in 2000 and every fourth year after. */
export const SHERIFF = officer('sheriff', 'sheriff');
export const CLERK = officer('county-clerk', 'county-clerk');
export const TREASURER = officer('county-treasurer', 'county-treasurer');
export const PROSECUTING_ATTORNEY = officer('prosecuting-attorney', 'district-attorney');
export const REGISTER_OF_DEEDS = officer('register-of-deeds', 'county-row-other');
export const DRAIN_COMMISSIONER = officer('drain-commissioner', 'county-row-other');
export const SURVEYOR = officer('surveyor', 'county-row-other');

/** An Oakland County commissioner: four-year terms from the 2024 general (MCL 46.410(2)). */
export const COMMISSIONER: Office = {
  jurisdictionKind: 'county',
  templateKey: 'oakland-county-commissioners',
  officeTypeId: 'county-commission',
  schedule: 'mi_county_commission',
  trackSet: 'mi_county_partisan',
  partisan: true,
  staggerGroup: null,
  termYears: 4,
  population: null,
};

type Named = readonly (readonly [string, Office])[];

/** The offices elected in gubernatorial years: the Wayne and Macomb executives. */
export const GUBERNATORIAL: Named = [
  ['wayne-executive', WAYNE_EXECUTIVE],
  ['macomb-executive', MACOMB_EXECUTIVE],
];
/** The countywide offices elected in 2024. */
export const OFFICERS_2024: Named = [
  ['sheriff', SHERIFF],
  ['clerk', CLERK],
  ['treasurer', TREASURER],
  ['prosecuting-attorney', PROSECUTING_ATTORNEY],
  ['register-of-deeds', REGISTER_OF_DEEDS],
  ['drain-commissioner', DRAIN_COMMISSIONER],
  ['surveyor', SURVEYOR],
  ['oakland-executive', OAKLAND_EXECUTIVE],
];
export const COMMISSIONERS: Named = [['commissioner', COMMISSIONER]];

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
    id: `mi-county-${String(year)}-${name}-${suffix}`,
    office,
    contest,
    expect: [expect],
    quote,
  }));
}

/** An even year's contests in date order: each party's August primary, then the general. */
export function cycle(primary: string, general: string): Contests {
  return [
    { date: primary, kind: 'primary', party: 'democratic' },
    { date: primary, kind: 'primary', party: 'republican' },
    { date: general, kind: 'general', party: null },
  ];
}

/** One contest list per office of a year, all from one publication. */
export function contestsOf(
  year: number,
  offices: Named,
  expect: Contests,
  quote: string,
): RulesFixture['contests'][number][] {
  return offices.map(([name, office]) => ({
    id: `mi-county-${String(year)}-${name}-contests`,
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
