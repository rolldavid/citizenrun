// The Secretary of State's published administrative calendars of the statewide elections the
// school family's fixtures reproduce, each downloaded once and hashed (PIPE-rules-fixtures rule 1),
// the contests of a partisan school office in its election year (the Democratic and Republican
// primaries, their runoffs and the November general election), and its two filer cases.
import type { ContestRef, RulesFixture } from '../../../types.ts';

export type FixtureSource = RulesFixture['source'];
type FixtureCase = RulesFixture['cases'][number];
type FixtureOffice = FixtureCase['office'];

export const SOS_2022: FixtureSource = {
  title:
    'Alabama Secretary of State, Administrative Calendar, 2022 Statewide Election (revised 6/3/2022)',
  url: 'https://www.sos.alabama.gov/sites/default/files/Admin%20Calendar%20-2022%20-%2020220603.pdf',
  retrievedOn: '2026-12-10',
  sha256: '012331a62624d8525ee5f3ce3e6287063faaa48edff6e120de71abafae46ff36',
};

export const SOS_2024: FixtureSource = {
  title:
    'Alabama Secretary of State, Administrative Calendar, 2024 Statewide Election (revised 06/28/2023)',
  url: 'https://www.sos.alabama.gov/sites/default/files/election-2024/2024AdminCalendar.pdf',
  retrievedOn: '2026-12-10',
  sha256: '10cf706ccc57ca4abdcce618610d2f8be9533b738428d3e65764fe8d30e70dad',
};

export const SOS_2026: FixtureSource = {
  title:
    'Alabama Secretary of State, Administrative Calendar, 2026 Statewide Election (revised 12/29/2025)',
  url: 'https://www.sos.alabama.gov/sites/default/files/election-2026/AdminCalendar%20-2026.pdf',
  retrievedOn: '2026-12-10',
  sha256: 'd76a84de83afdeb3046273fa615f3c3ccef9ba0445c56cc921df0b3f22cff3fa',
};

/** The primaries of both parties, their runoffs and the general election of one year. */
export function electionYear(
  primary: string,
  runoff: string,
  general: string,
): readonly ContestRef[] {
  return [
    { date: primary, kind: 'primary', party: 'democratic' },
    { date: primary, kind: 'primary', party: 'republican' },
    { date: runoff, kind: 'primary_runoff', party: 'democratic' },
    { date: runoff, kind: 'primary_runoff', party: 'republican' },
    { date: general, kind: 'general', party: null },
  ];
}

export type FilerInput = {
  readonly year: number;
  readonly name: string; // the office's name in case ids
  readonly office: FixtureOffice;
  readonly primary: string;
  readonly general: string;
  readonly declaration: string; // the declaration of candidacy's last day
  readonly declarationQuote: string;
  readonly petitionQuote: string; // the independent petition is due on the primary
};

/** A party-primary filer's case and an independent filer's case for one office and year. */
export function filerCases(input: FilerInput): readonly FixtureCase[] {
  const id = `al-${String(input.year)}-school-${input.name}`;
  return [
    {
      id: `${id}-party`,
      office: input.office,
      contest: { date: input.primary, kind: 'primary', party: 'republican' },
      expect: [
        {
          track: 'party_primary',
          opensOn: 'not_set_by_law',
          closesOn: input.declaration,
          closesTime: '17:00',
        },
      ],
      quote: input.declarationQuote,
    },
    {
      id: `${id}-independent`,
      office: input.office,
      contest: { date: input.general, kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          opensOn: 'not_set_by_law',
          closesOn: input.primary,
          closesTime: '17:00',
        },
      ],
      quote: input.petitionQuote,
    },
  ];
}
