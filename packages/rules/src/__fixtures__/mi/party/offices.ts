// The Michigan party office the party family's fixtures run the rules on, with every OfficeRef key
// the part reads, and the Bureau of Elections calendars, as Michigan county clerks publish them on
// their own hosts, that the fixtures reproduce.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['contests'][number]['office'];
export type FixtureSource = RulesFixture['source'];

/** Wayne County's precinct delegates; Wayne County (26163) is on Eastern time. */
export const PRECINCT_DELEGATE: FixtureOffice = {
  templateKey: 'precinct-delegate',
  officeTypeId: 'party-precinct-committee',
  jurisdictionKind: 'party',
  schedule: 'mi_party_precinct_delegate',
  trackSet: 'mi_party_precinct_delegate',
  termYears: null,
  staggerGroup: null,
  countyGeoid: '26163',
  partisan: true,
  payAnnualCents: null,
  population: null,
};

export const CALENDAR_2022: FixtureSource = {
  title:
    'Michigan Bureau of Elections, 2022 Michigan Election Dates booklet (published on the Cheboygan County website)',
  url: 'https://www.cheboygancounty.net/wp-content/uploads/2021/12/2022-Election-Dates-Booklet.pdf',
  retrievedOn: '2026-12-14',
  sha256: '98eaaedb4fe834e37c0abc9363c374716e5250a02d4069ba1d6c350c5a0fa5bf',
};

export const CALENDAR_2024: FixtureSource = {
  title: 'August - November 2024 Election Dates (published on the Montcalm County website)',
  url: 'https://montcalmcountymi.gov/DocumentCenter/View/4411',
  retrievedOn: '2026-12-14',
  sha256: 'ef5425afe323382d1570ffd84e62960f5ec5f731a0300bdc7fbe0dc4fa009a52',
};

export const CALENDAR_2026: FixtureSource = {
  title: 'August – November 2026 Election Dates (Wayne County Clerk)',
  url: 'https://www.waynecountymi.gov/files/assets/mainsite/v/1/clerk/documents/elections/aug-nov-election-dates-2026.pdf',
  retrievedOn: '2026-12-14',
  sha256: '36655cf5ace98129dfefcb83567221c605d14bfa852f05c544ebc560b44136d3',
};
