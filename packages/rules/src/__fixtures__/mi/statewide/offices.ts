// The fixture offices of Michigan's statewide family, the calendars they come from, and the helpers
// that write one case per office: only the keys the part reads.
import type { RulesFixture } from '../../../types.ts';

type Case = RulesFixture['cases'][number];
export type Office = Case['office'];
type Contests = RulesFixture['contests'][number]['expect'];

const PARTISAN = {
  jurisdictionKind: 'state',
  trackSet: 'mi_partisan',
  partisan: true,
  population: null,
} as const;
const CONVENTION = {
  jurisdictionKind: 'state',
  trackSet: 'mi_convention',
  partisan: true,
  population: null,
  schedule: 'mi_convention_executive',
  staggerGroup: 'A',
  termYears: 4,
} as const;

export const GOVERNOR: Office = {
  ...PARTISAN,
  templateKey: 'governor',
  officeTypeId: 'governor',
  schedule: 'mi_gubernatorial',
  staggerGroup: 'A',
  termYears: 4,
};
export const LIEUTENANT_GOVERNOR: Office = {
  ...CONVENTION,
  templateKey: 'lieutenant-governor',
  officeTypeId: 'statewide-executive-other',
};
export const SECRETARY_OF_STATE: Office = {
  ...CONVENTION,
  templateKey: 'secretary-of-state',
  officeTypeId: 'secretary-of-state',
};
export const ATTORNEY_GENERAL: Office = {
  ...CONVENTION,
  templateKey: 'attorney-general',
  officeTypeId: 'attorney-general',
};
/** A senator: every senate seat is elected with the Governor (Const. 1963, art. IV, § 2). */
export const SENATOR: Office = {
  ...PARTISAN,
  templateKey: 'state-senate',
  officeTypeId: 'state-senate',
  schedule: 'mi_gubernatorial',
  staggerGroup: 'A',
  termYears: 4,
};
export const REPRESENTATIVE: Office = {
  ...PARTISAN,
  templateKey: 'state-house',
  officeTypeId: 'state-house',
  schedule: 'mi_august_primary',
  staggerGroup: 'A',
  termYears: 2,
};
export const US_REPRESENTATIVE: Office = {
  ...PARTISAN,
  templateKey: 'us-house',
  officeTypeId: 'us-house',
  schedule: 'mi_august_primary',
  staggerGroup: null,
  termYears: 2,
};
export const US_SENATOR: Office = {
  ...PARTISAN,
  templateKey: 'us-senate',
  officeTypeId: 'us-senate',
  schedule: 'mi_august_primary',
  staggerGroup: 'A',
  termYears: 6,
};

type Named = readonly (readonly [string, Office])[];

/** The partisan offices of a gubernatorial year (2022 has no U.S. Senate seat up in Michigan). */
export const GUBERNATORIAL_2022: Named = [
  ['governor', GOVERNOR],
  ['senate', SENATOR],
  ['house', REPRESENTATIVE],
  ['us-house', US_REPRESENTATIVE],
];
export const GUBERNATORIAL_2026: Named = [...GUBERNATORIAL_2022, ['us-senate', US_SENATOR]];
/** The partisan offices of 2024. */
export const PRESIDENTIAL_2024: Named = [
  ['house', REPRESENTATIVE],
  ['us-house', US_REPRESENTATIVE],
  ['us-senate', US_SENATOR],
];
/** The convention offices that file papers of their own: an independent's petition and a write-in. */
export const CONVENTION_FILERS: Named = [
  ['secretary-of-state', SECRETARY_OF_STATE],
  ['attorney-general', ATTORNEY_GENERAL],
];
export const CONVENTION_OFFICES: Named = [
  ['lieutenant-governor', LIEUTENANT_GOVERNOR],
  ...CONVENTION_FILERS,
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
