// The offices the municipal family's fixtures run its part on, with every OfficeRef key the part
// reads: borough, town and township officers on the general-law forms, and a Paterson council seat
// elected at the May nonpartisan election.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];
type Case = RulesFixture['cases'][number];
type Contest = RulesFixture['contests'][number];

function office(
  templateKey: string,
  officeTypeId: string,
  jurisdictionKind: 'city' | 'township',
  schedule: string,
  trackSet: string,
  partisan: boolean | null,
): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind,
    schedule,
    trackSet,
    termYears: null,
    staggerGroup: null,
    countyGeoid: null,
    partisan,
    payAnnualCents: null,
    population: null,
  };
}

const GENERAL = 'nj_muni_general';
const PARTISAN = 'nj_muni_partisan';

export const OFFICES = {
  boroughCouncil: office('borough-council', 'city-council', 'city', GENERAL, PARTISAN, true),
  boroughMayor: office('borough-mayor', 'mayor', 'city', GENERAL, PARTISAN, true),
  townCouncil: office('town-council-ward', 'city-council', 'city', GENERAL, PARTISAN, true),
  townshipCommittee: office(
    'township-committee',
    'township-board',
    'township',
    GENERAL,
    PARTISAN,
    true,
  ),
  patersonCouncil: office(
    'paterson-council-at-large',
    'city-council',
    'city',
    'nj_muni_nonpartisan',
    'nj_muni_nonpartisan',
    false,
  ),
  trentonCouncil: office(
    'municipal-governing-body-nonpartisan-november',
    'city-council',
    'city',
    'nj_muni_nonpartisan_november',
    'nj_muni_nonpartisan',
    false,
  ),
} as const;

/** The offices nominated at the June primary. */
const PARTISAN_OFFICES = ['boroughCouncil', 'boroughMayor', 'townCouncil', 'townshipCommittee'] as const;

/** The primary petition deadline of one year's Primary Election Timeline, for each partisan office. */
export function primaryPetitionCases(
  year: number,
  primary: string,
  due: string,
  quote: string,
): Case[] {
  return PARTISAN_OFFICES.map((name) => ({
    id: `nj-${String(year)}-muni-primary-petitions-${name}`,
    office: OFFICES[name],
    contest: { date: primary, kind: 'primary', party: 'democratic' },
    expect: [{ track: 'party_primary', closesOn: due, petitionDue: due, closesTime: '16:00' }],
    quote,
  }));
}

/** One year's General Election Timeline: the year's contests, direct-nomination deadline, and November nonpartisan deadline. */
export function generalFixtureParts(
  year: number,
  dates: { readonly primary: string; readonly general: string; readonly nonpartisanDue: string },
  quotes: {
    readonly contests: string;
    readonly petitions: string;
    readonly nonpartisanPetitions: string;
  },
): { contests: Contest[]; cases: Case[] } {
  const y = String(year);
  const contests: Contest[] = [
    {
      id: `nj-${y}-muni-elections`,
      office: OFFICES.boroughCouncil,
      year,
      expect: [
        { date: dates.primary, kind: 'primary', party: 'democratic' },
        { date: dates.primary, kind: 'primary', party: 'republican' },
        { date: dates.general, kind: 'general', party: null },
      ],
      quote: quotes.contests,
    },
    {
      id: `nj-${y}-muni-nov-nonpartisan-election`,
      office: OFFICES.trentonCouncil,
      year,
      expect: [{ date: dates.general, kind: 'general', party: null }],
      quote: quotes.contests,
    },
  ];
  const cases: Case[] = [
    ...PARTISAN_OFFICES.map((name) => ({
      id: `nj-${y}-muni-direct-petitions-${name}`,
      office: OFFICES[name],
      contest: { date: dates.general, kind: 'general' as const, party: null },
      expect: [
        {
          track: 'independent' as const,
          closesOn: dates.primary,
          petitionDue: dates.primary,
          closesTime: '16:00',
        },
      ],
      quote: quotes.petitions,
    })),
    {
      id: `nj-${y}-muni-nov-nonpartisan-petitions-trentonCouncil`,
      office: OFFICES.trentonCouncil,
      contest: { date: dates.general, kind: 'general', party: null },
      expect: [
        {
          track: 'nonpartisan',
          closesOn: dates.nonpartisanDue,
          petitionDue: dates.nonpartisanDue,
        },
      ],
      quote: quotes.nonpartisanPetitions,
    },
  ];
  return { contests, cases };
}

/** One year's May Municipal Non-Partisan Election Timeline: the election and the petition deadline. */
export function mayFixtureParts(
  year: number,
  dates: { readonly election: string; readonly due: string },
  quotes: { readonly election: string; readonly petitions: string },
): { contests: Contest[]; cases: Case[] } {
  const y = String(year);
  return {
    contests: [
      {
        id: `nj-${y}-muni-may-election`,
        office: OFFICES.patersonCouncil,
        year,
        expect: [{ date: dates.election, kind: 'general', party: null }],
        quote: quotes.election,
      },
    ],
    cases: [
      {
        id: `nj-${y}-muni-may-petitions-patersonCouncil`,
        office: OFFICES.patersonCouncil,
        contest: { date: dates.election, kind: 'general', party: null },
        expect: [{ track: 'nonpartisan', closesOn: dates.due, petitionDue: dates.due }],
        quote: quotes.petitions,
      },
    ],
  };
}
