// Maine's party offices (D-318, D-950). Title 21-A puts no party office on a public ballot: a
// party's municipal committees are elected at its biennial municipal caucus, held on a day the
// committee calls before March 20th of the general election year (21-A M.R.S. §311), by the method
// and for the terms the party's members in the municipality determine (§315); its county committees
// are elected by its state convention from persons nominated at those caucuses (§321). No paper for
// either is filed with an election officer. The part's one schedule therefore gives no contest in
// any year it serves, and its one track set gives no track.
import type { StateRulesPart } from '../../compose.ts';
import type { Citation, ContestOut, OfficeRef, TrackOut } from '../../types.ts';

const STATUTES = 'https://legislature.maine.gov/statutes/21-A/title21-Asec';

/** The schedule of a party office chosen at a party's own caucus or convention: no public election. */
export const ME_PARTY_NO_PUBLIC_ELECTION = 'me_party_no_public_election';
/** The track set of a party office whose candidates file no paper with an election officer. */
export const ME_PARTY_NO_FILING = 'me_party_no_filing';

/** The first general election year of the Secretary of State's guides the part was read against. */
export const FIRST_SERVED_YEAR = 2024;
const LAST_SERVED_YEAR = 2100;

/** A statute text the part rests on; the part returns no contest or track that could carry it. */
export type Basis = Pick<Citation, 'citation' | 'sourceUrl' | 'quote'>;

/** The biennial municipal caucus a party may hold. */
export const MUNICIPAL_CAUCUS: Basis = {
  citation: '21-A M.R.S. §311',
  sourceUrl: `${STATUTES}311.html`,
  quote:
    'A biennial municipal caucus may be held by any political party for the purpose of electing delegates to a state convention and for any other business governed by the following provisions.',
};

/** The caucus's time: a window the committee calls a day in, never a date the code fixes. */
export const CAUCUS_TIME: Basis = {
  citation: '21-A M.R.S. §311(2)',
  sourceUrl: `${STATUTES}311.html`,
  quote:
    'A biennial municipal caucus of any party must be held during the general election year before March 20th.',
};

/** The municipal committee is elected at a caucus. */
export const CAUCUS_ELECTS_COMMITTEE: Basis = {
  citation: '21-A M.R.S. §311(5)',
  sourceUrl: `${STATUTES}311.html`,
  quote:
    'If there is no municipal committee, any resident voter enrolled in the party may call a special caucus for the purpose of electing the committee following the notice procedure of subsection 3.',
};

/** The party's members in a municipality set the committee's method of election and terms. */
export const PARTY_MEMBERS_GOVERN: Basis = {
  citation: '21-A M.R.S. §315',
  sourceUrl: `${STATUTES}315.html`,
  quote:
    'The members of a party within a municipality shall determine the method of election, the terms of office and the duties of their political committees.',
};

/** The county committee, elected by the state convention from the caucuses' nominees. */
export const COUNTY_COMMITTEE: Basis = {
  citation: '21-A M.R.S. §321(2)(F)',
  sourceUrl: `${STATUTES}321.html`,
  quote:
    'Elect a county committee for each county from persons nominated at municipal caucuses held in the county, unless party rules provide for county committee members to be elected directly by their respective municipalities.',
};

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`ME party: no rules for ${String(year)}`);
  }
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (office.schedule !== ME_PARTY_NO_PUBLIC_ELECTION) {
    throw new RangeError(`ME party: unknown schedule ${office.schedule}`);
  }
  assertServed(year);
  return [];
}

function filingTracks(office: OfficeRef): readonly TrackOut[] {
  if (office.trackSet !== ME_PARTY_NO_FILING) {
    throw new RangeError(`ME party: unknown track set ${office.trackSet}`);
  }
  return [];
}

export const mePartyPart: StateRulesPart = {
  family: 'party',
  schedules: [ME_PARTY_NO_PUBLIC_ELECTION],
  trackSets: [ME_PARTY_NO_FILING],
  // No office of the part files a paper or runs in a public election, so it answers no run plan.
  runPlanOfficeTypes: [],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office }) => filingTracks(office),
  certificationDate: () => null,
  runPlan: () => null,
};
