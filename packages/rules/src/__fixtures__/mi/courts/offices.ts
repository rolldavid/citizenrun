// The fixture offices of Michigan's courts family, the calendars they come from, and the helpers
// that write one case per office: only the keys the part reads.
import type { RulesFixture } from '../../../types.ts';

type Case = RulesFixture['cases'][number];
export type Office = Case['office'];
type Contests = RulesFixture['contests'][number]['expect'];

const JUDGE = {
  jurisdictionKind: 'state',
  partisan: false,
  staggerGroup: null,
  termYears: 6,
  population: null,
} as const;

/** A justice of the Supreme Court: convention nominees and incumbents at the general (MCL 168.392). */
export const JUSTICE: Office = {
  ...JUDGE,
  templateKey: 'supreme-court-justice',
  officeTypeId: 'state-appellate-judge',
  schedule: 'mi_court_supreme',
  trackSet: 'mi_court_supreme',
  termYears: 8,
};
/** A judge of the Court of Appeals, First District (MCL 600.302(a)). */
export const APPEALS: Office = {
  ...JUDGE,
  templateKey: 'court-of-appeals-judge-district-1',
  officeTypeId: 'state-appellate-judge',
  schedule: 'mi_court_appeals',
  trackSet: 'mi_court_appeals',
};
/** A judge of the second judicial circuit, Berrien County (MCL 600.503). */
export const CIRCUIT: Office = {
  ...JUDGE,
  templateKey: 'circuit-judge-circuit-2',
  officeTypeId: 'trial-judge',
  schedule: 'mi_court_circuit',
  trackSet: 'mi_court_circuit',
};
/** A judge of probate of Berrien County (MCL 600.803(6)). */
export const PROBATE: Office = {
  ...JUDGE,
  templateKey: 'probate-judge-berrien',
  officeTypeId: 'trial-judge',
  schedule: 'mi_court_probate',
  trackSet: 'mi_court_probate',
};
/** The judge of probate of the sixth probate court district, Mackinac and Luce (MCL 600.807(c)). */
export const PROBATE_DISTRICT: Office = {
  ...JUDGE,
  templateKey: 'probate-judge-district-6',
  officeTypeId: 'trial-judge',
  schedule: 'mi_court_probate_district',
  trackSet: 'mi_court_probate_district',
};
/** A judge of the fifth district, Berrien County (MCL 600.8115). */
export const DISTRICT: Office = {
  ...JUDGE,
  templateKey: 'district-judge-district-5',
  officeTypeId: 'trial-judge',
  schedule: 'mi_court_district',
  trackSet: 'mi_court_district',
};

type Named = readonly (readonly [string, Office])[];

/** The courts nominated at the August nonpartisan primary. */
export const PRIMARY_COURTS: Named = [
  ['appeals', APPEALS],
  ['circuit', CIRCUIT],
  ['probate', PROBATE],
  ['probate-district', PROBATE_DISTRICT],
  ['district', DISTRICT],
];
export const SUPREME: Named = [['justice', JUSTICE]];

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
    id: `mi-court-${String(year)}-${name}-${suffix}`,
    office,
    contest,
    expect: [expect],
    quote,
  }));
}

/** An even year's contests of a court with a primary: the nonpartisan primary, then the general. */
export function cycle(primary: string, general: string): Contests {
  return [
    { date: primary, kind: 'primary', party: null },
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
    id: `mi-court-${String(year)}-${name}-contests`,
    office,
    year,
    expect,
    quote,
  }));
}

/** The Bureau of Elections' 2020 Michigan Election Dates booklet, as Montcalm County publishes it. */
export const SOURCE_2020: RulesFixture['source'] = {
  title:
    'Michigan Department of State, 2020 Michigan Election Dates (booklet, published on the Montcalm County website)',
  url: 'https://montcalmcountymi.gov/DocumentCenter/View/1323/2020-Michigan-Election-Dates-Booklet-PDF',
  retrievedOn: '2026-12-14',
  sha256: '4dddfebae0fa6d2ba1fe7107cd0438258dea8c201372df125f5e4cea529955ee',
};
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
