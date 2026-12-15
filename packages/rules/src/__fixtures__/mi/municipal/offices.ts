// The fixture offices of Michigan's municipal family, the publications their cases come from, and
// the helpers that write one case per office: only the keys the part reads.
import type { RulesFixture } from '../../../types.ts';

type Case = RulesFixture['cases'][number];
export type Office = Case['office'];
type Contest = RulesFixture['contests'][number];

const TOWNSHIP = {
  jurisdictionKind: 'township',
  schedule: 'mi_muni_township',
  trackSet: 'mi_muni_township_partisan',
  partisan: true,
  population: 4_000,
  staggerGroup: null,
  termYears: 4,
} as const;
const VILLAGE = {
  jurisdictionKind: 'city',
  schedule: 'mi_muni_village',
  trackSet: 'mi_muni_village_nonpartisan',
  partisan: false,
  population: 1_500,
  staggerGroup: null,
} as const;
const GRAND_RAPIDS = {
  jurisdictionKind: 'city',
  trackSet: 'mi_muni_city_even_nonpartisan',
  partisan: null,
  population: 200_117,
  staggerGroup: null,
  termYears: null,
} as const;

export const TOWNSHIP_SUPERVISOR: Office = {
  ...TOWNSHIP,
  templateKey: 'mi-muni-township-supervisor',
  officeTypeId: 'township-board',
};
export const TOWNSHIP_CLERK: Office = {
  ...TOWNSHIP,
  templateKey: 'mi-muni-township-clerk',
  officeTypeId: 'township-officer',
};
export const VILLAGE_PRESIDENT: Office = {
  ...VILLAGE,
  templateKey: 'mi-muni-village-president',
  officeTypeId: 'mayor',
  termYears: 2,
};
export const VILLAGE_TRUSTEES: Office = {
  ...VILLAGE,
  templateKey: 'mi-muni-village-trustees',
  officeTypeId: 'city-council',
  termYears: 4,
};
export const VILLAGE_CLERK: Office = {
  ...VILLAGE,
  templateKey: 'mi-muni-village-clerk',
  officeTypeId: 'city-officer',
  termYears: 2,
};
export const DETROIT_COUNCIL: Office = {
  jurisdictionKind: 'city',
  templateKey: 'detroit-council-at-large',
  officeTypeId: 'city-council',
  schedule: 'mi_muni_detroit',
  trackSet: 'mi_muni_city_odd_nonpartisan',
  partisan: false,
  population: 645_705,
  staggerGroup: null,
  termYears: 4,
};
export const GR_MAYOR: Office = {
  ...GRAND_RAPIDS,
  templateKey: 'grand-rapids-mayor',
  officeTypeId: 'mayor',
  schedule: 'mi_muni_gr_presidential',
};
export const GR_COMMISSIONER: Office = {
  ...GRAND_RAPIDS,
  templateKey: 'grand-rapids-commission-gubernatorial',
  officeTypeId: 'city-council',
  schedule: 'mi_muni_gr_gubernatorial',
};

export type Named = readonly (readonly [string, Office])[];
export const TOWNSHIP_OFFICES: Named = [
  ['township-supervisor', TOWNSHIP_SUPERVISOR],
  ['township-clerk', TOWNSHIP_CLERK],
];
export const VILLAGE_OFFICES: Named = [
  ['village-president', VILLAGE_PRESIDENT],
  ['village-trustees', VILLAGE_TRUSTEES],
  ['village-clerk', VILLAGE_CLERK],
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
  expect: Contest['expect'],
  quote: string,
): Contest[] {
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
/** The Grand Haven City Clerk's 2025 information for candidates for city offices. */
export const SOURCE_2025: RulesFixture['source'] = {
  title:
    'City of Grand Haven, 2025 Candidate Information for the Offices of Mayor, City Council and Board of Light and Power',
  url: 'https://grandhaven.org/downloads/clerk/2025-candidate-information.pdf',
  retrievedOn: '2026-12-14',
  sha256: 'bd10483fdccc4dff08701ac2f26f30d85a9dbc35d0bbcccdbfc8c6d79cb311dc',
};
/** The August to November 2026 Election Dates calendar, as the Wayne County Clerk publishes it. */
export const SOURCE_2026: RulesFixture['source'] = {
  title: 'August – November 2026 Election Dates (Wayne County Clerk)',
  url: 'https://www.waynecountymi.gov/files/assets/mainsite/v/1/clerk/documents/elections/aug-nov-election-dates-2026.pdf',
  retrievedOn: '2026-12-14',
  sha256: '36655cf5ace98129dfefcb83567221c605d14bfa852f05c544ebc560b44136d3',
};
/** MCL 168.349 on the Legislature's site: the township statute cases' section. */
export const SOURCE_MCL_168_349: RulesFixture['source'] = {
  title: 'Michigan Compiled Laws, section 168.349 (Michigan Legislature)',
  url: 'https://www.legislature.mi.gov/Laws/MCL?objectName=mcl-168-349',
  retrievedOn: '2026-12-14',
  sha256: 'f8b7f62642db76f1e85cb8ec02337470fc109ed7bd472ec3df5f86768e2485d3',
};
/** MCL 168.644f on the Legislature's site: the odd year city statute cases' section. */
export const SOURCE_MCL_168_644F: RulesFixture['source'] = {
  title: 'Michigan Compiled Laws, section 168.644f (Michigan Legislature)',
  url: 'https://www.legislature.mi.gov/Laws/MCL?objectName=mcl-168-644f',
  retrievedOn: '2026-12-14',
  sha256: '07efb37d71e75b91f4a3fc3536136666e45771c2e8aff277fd7f3c1be1c76167',
};

/** The statute texts the hand-worked cases quote. */
export const STATUTE = {
  townshipPetition:
    'The township clerk shall receive nominating petitions up to 4 p.m. of the fifteenth Tuesday before the August primary.',
  qualifying:
    'A qualifying petition for an office elected at the general November election shall be filed not later than 4 p.m. of the one hundred-tenth day before the general election.',
  writeIn:
    'The write-in candidate shall file the declaration of intent to be a write-in candidate with the filing official for that elective office on or before 4 p.m. on the second Friday immediately before the election.',
  oddYearPetition:
    'Except as provided in this section and section 644e, nominating petitions for offices to be filled at the odd year general election must be filed by 4 p.m. on the fifteenth Tuesday before the odd year primary election.',
} as const;
