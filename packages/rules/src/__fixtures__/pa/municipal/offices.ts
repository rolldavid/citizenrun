// The offices the municipal family's fixtures run its part on, with every OfficeRef key the part
// reads: borough, township and third class city officers, one of each office type of the family.
import type { ContestRef, FixtureTrackExpect, RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];
type Case = RulesFixture['cases'][number];
type Contest = RulesFixture['contests'][number];

function office(
  templateKey: string,
  officeTypeId: string,
  jurisdictionKind: 'city' | 'township',
  trackSet: string,
): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind,
    schedule: 'pa_muni_regular',
    trackSet,
    termYears: null,
    staggerGroup: null,
    countyGeoid: null,
    partisan: true,
    payAnnualCents: null,
    population: null,
  };
}

export const OFFICES = {
  boroughCouncil: office('borough-council', 'city-council', 'city', 'pa_muni_borough_township'),
  boroughMayor: office('borough-mayor', 'mayor', 'city', 'pa_muni_borough_township'),
  townshipSupervisors: office(
    'township-supervisors',
    'township-board',
    'township',
    'pa_muni_borough_township',
  ),
  townshipTaxCollector: office(
    'township-tax-collector',
    'township-officer',
    'township',
    'pa_muni_borough_township',
  ),
  cityController: office('city-controller', 'city-officer', 'city', 'pa_muni_third_class_city'),
} as const;

type OfficeName = keyof typeof OFFICES;
const ALL = Object.keys(OFFICES) as OfficeName[];

/** The dates one year's calendar publishes for the municipal primary and election. */
export type MunicipalDates = {
  readonly primary: string;
  readonly election: string;
  readonly petitionsOpen: string;
  readonly petitionsClose: string;
  readonly petitionWithdrawal: string;
  readonly papersOpen: string;
  readonly papersClose: string;
  readonly papersWithdrawal: string;
};

/** The quotes of those dates, each the calendar's own text. */
export type MunicipalQuotes = {
  readonly elections: string;
  readonly petitions: string;
  readonly petitionWithdrawal: string;
  readonly papersOpen: string;
  readonly papersClose: string;
  readonly papersWithdrawal: string;
};

function primaryOf(dates: MunicipalDates): ContestRef {
  return { date: dates.primary, kind: 'primary', party: 'democratic' };
}

function electionOf(dates: MunicipalDates): ContestRef {
  return { date: dates.election, kind: 'general', party: null };
}

/** The year's contests of a borough council: each party's primary, then the municipal election. */
export function municipalContests(year: number, dates: MunicipalDates, quote: string): Contest[] {
  return [
    {
      id: `pa-${String(year)}-muni-elections`,
      office: OFFICES.boroughCouncil,
      year,
      expect: [
        { date: dates.primary, kind: 'primary', party: 'democratic' },
        { date: dates.primary, kind: 'primary', party: 'republican' },
        { date: dates.election, kind: 'general', party: null },
      ],
      quote,
    },
  ];
}

function oneCase(
  id: string,
  target: OfficeName,
  contest: ContestRef,
  expect: FixtureTrackExpect,
  quote: string,
): Case {
  return { id, office: OFFICES[target], contest, expect: [expect], quote };
}

/**
 * The year's cases: the petition window and the papers' last day for every office, and the
 * withdrawal deadlines and the papers' first day for a borough council.
 */
export function municipalCases(
  year: number,
  dates: MunicipalDates,
  quotes: MunicipalQuotes,
): Case[] {
  const y = String(year);
  const cases: Case[] = [];
  for (const name of ALL) {
    cases.push(
      oneCase(
        `pa-${y}-muni-petitions-${name}`,
        name,
        primaryOf(dates),
        {
          track: 'party_primary',
          opensOn: dates.petitionsOpen,
          petitionOpens: dates.petitionsOpen,
          closesOn: dates.petitionsClose,
          petitionDue: dates.petitionsClose,
          closesTime: null,
        },
        quotes.petitions,
      ),
      oneCase(
        `pa-${y}-muni-papers-due-${name}`,
        name,
        electionOf(dates),
        {
          track: 'independent',
          closesOn: dates.papersClose,
          petitionDue: dates.papersClose,
          closesTime: null,
        },
        quotes.papersClose,
      ),
    );
  }
  cases.push(
    oneCase(
      `pa-${y}-muni-petition-withdrawal`,
      'boroughCouncil',
      primaryOf(dates),
      { track: 'party_primary', withdrawalDeadline: dates.petitionWithdrawal },
      quotes.petitionWithdrawal,
    ),
    oneCase(
      `pa-${y}-muni-papers-open`,
      'boroughCouncil',
      electionOf(dates),
      { track: 'independent', opensOn: dates.papersOpen, petitionOpens: dates.papersOpen },
      quotes.papersOpen,
    ),
    oneCase(
      `pa-${y}-muni-papers-withdrawal`,
      'boroughCouncil',
      electionOf(dates),
      { track: 'independent', withdrawalDeadline: dates.papersWithdrawal },
      quotes.papersWithdrawal,
    ),
  );
  return cases;
}
