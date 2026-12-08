// The court offices Idaho's courts fixtures run the module on, as data/templates/id/courts.yaml writes them.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

export const CALENDAR_2022_URL = 'https://sos.idaho.gov/elections/publications/2022ElectionCalendar.pdf';
export const CALENDAR_2024_URL = 'https://sos.idaho.gov/elections/publications/2024ElectionCalendar.pdf';
export const CALENDAR_2026_URL = 'https://archive.voteidaho.gov/download/2026-election-calendar.pdf';

/** The justices of the supreme court, part of whom are elected at every even-year primary. */
export const SUPREME_COURT_JUSTICE: FixtureOffice = {
  templateKey: 'supreme-court-justice',
  officeTypeId: 'state-appellate-judge',
  jurisdictionKind: 'state',
  countyGeoid: null,
  partisan: false,
  population: null,
  termYears: 6,
  schedule: 'id_court_appellate',
  trackSet: 'id_court_judicial',
};

/** The district judges of the fourth judicial district (Ada, Boise, Elmore and Valley counties). */
export const DISTRICT_JUDGE_4: FixtureOffice = {
  templateKey: 'district-judge-4',
  officeTypeId: 'trial-judge',
  jurisdictionKind: 'state',
  countyGeoid: null,
  partisan: false,
  population: null,
  termYears: 4,
  schedule: 'id_court_district',
  trackSet: 'id_court_judicial',
};

/**
 * Ada County's magistrate judge standing for retention at the general election of `year`: the
 * Secretary of State's calendar of that year lists the magistrates' filing for retention, which
 * stands here for the office's derived cycle of four-year terms (Idaho Code 1-2207(1); D-942).
 */
export function magistrateAda(year: number, url: string, quote: string): FixtureOffice {
  return {
    templateKey: 'magistrate-judge',
    officeTypeId: 'trial-judge',
    jurisdictionKind: 'county',
    countyGeoid: '16001',
    partisan: false,
    population: null,
    termYears: 4,
    schedule: 'id_court_magistrate',
    trackSet: 'id_court_magistrate',
    derivedCycle: {
      first: year,
      every: 4,
      citation: {
        citation: `Idaho Secretary of State, ${String(year)} Election Calendar`,
        sourceUrl: url,
        quote,
        validFrom: '2022-01-01',
        validTo: null,
      },
    },
  };
}
