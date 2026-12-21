// New Hampshire's party offices (D-318, D-950). The one party office on a public ballot is the
// delegate to a state party convention, elected at every state primary by state representative
// district (RSA 653:6, 662:6); the party block cannot place an office on a legislative district
// (contract gap 12), so this part answers none for it. The office it serves is the county committee
// member: the convention's nominees and elected state delegates determine each county committee, in
// state convention or in county convention on the state chairman's call (RSA 667:22), and the state
// convention meets on a day the chairman calls within a window (RSA 667:21, I). No paper for the
// seat is filed with an election officer. The part's one schedule therefore gives no contest in
// any year it serves, and its one track set gives no track.
import type { StateRulesPart } from '../../compose.ts';
import type { Citation, ContestOut, OfficeRef, TrackOut } from '../../types.ts';

const RSA_653 = 'https://gc.nh.gov/rsa/html/LXIII/653/653-mrg.htm';
const RSA_662_6 = 'https://gc.nh.gov/rsa/html/LXIII/662/662-6.htm';
const RSA_667 = 'https://gc.nh.gov/rsa/html/LXIII/667/667-mrg.htm';

/** The schedule of a party office chosen at a party's own convention: no public election. */
export const NH_PARTY_NO_PUBLIC_ELECTION = 'nh_party_no_public_election';
/** The track set of a party office whose candidates file no paper with an election officer. */
export const NH_PARTY_NO_FILING = 'nh_party_no_filing';

/** The first general election year of the Secretary of State's calendars the state's parts read. */
export const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;

/** A statute text the part rests on; the part returns no contest or track that could carry it. */
export type Basis = Pick<Citation, 'citation' | 'sourceUrl' | 'quote'>;

/** The state convention's day: one the party's state chairman calls in a window, never a fixed date. */
export const CONVENTION_WINDOW: Basis = {
  citation: 'RSA 667:21, I',
  sourceUrl: RSA_667,
  quote:
    'Not earlier than the third Tuesday of September following any primary, and not later than the last Tuesday of October, upon the call of the chairman of the state committee of the party,',
};

/** A party may choose its convention's date, delegates and composition by its own rules. */
export const PARTY_RULES_ALTERNATIVE: Basis = {
  citation: 'RSA 667:21, II',
  sourceUrl: RSA_667,
  quote:
    "Notwithstanding the provisions of paragraph I, a political party may, in accordance with the provisions of the party's constitution or bylaws, provide for an alternative method of determining the date, call and purpose of the party's state convention and the selection of delegates and composition of such convention.",
};

/** The nominees and state delegates determine each county committee at a convention. */
export const COUNTY_COMMITTEE: Basis = {
  citation: 'RSA 667:22',
  sourceUrl: RSA_667,
  quote:
    'The nominees from a party, state delegates of each county, the incumbent United States senator or senators and the incumbent county commissioners serving 4-year terms, if any, if they have met the requirements of RSA 667:21, shall determine the membership of a county committee for their party either in said state convention or in county convention upon call of the chairman of the state committee.',
};

/** Town and ward organization is the party members' own. */
export const LOCAL_ORGANIZATION: Basis = {
  citation: 'RSA 667:22',
  sourceUrl: RSA_667,
  quote:
    'The party members in each town, ward or city may effect such an organization as they may deem expedient for advancing the purposes of their party.',
};

/** The delegates to the state convention, elected at the primary by state representative district. */
export const STATE_DELEGATES: Basis = {
  citation: 'RSA 653:6',
  sourceUrl: RSA_653,
  quote:
    'At every state primary election, the voters in each state representative district shall elect delegates to each state party convention in accordance with the districts laid out in RSA 662:6.',
};

/** Their districts and numbers are those of the state representatives. */
export const DELEGATE_DISTRICTS: Basis = {
  citation: 'RSA 662:6',
  sourceUrl: RSA_662_6,
  quote:
    'At every state primary election, the voters shall elect delegates to each state party convention in the same manner and in the same proportion as state representative districts.',
};

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`NH party: no rules for ${String(year)}`);
  }
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (office.schedule !== NH_PARTY_NO_PUBLIC_ELECTION) {
    throw new RangeError(`NH party: unknown schedule ${office.schedule}`);
  }
  assertServed(year);
  return [];
}

function filingTracks(office: OfficeRef): readonly TrackOut[] {
  if (office.trackSet !== NH_PARTY_NO_FILING) {
    throw new RangeError(`NH party: unknown track set ${office.trackSet}`);
  }
  return [];
}

export const nhPartyPart: StateRulesPart = {
  family: 'party',
  schedules: [NH_PARTY_NO_PUBLIC_ELECTION],
  trackSets: [NH_PARTY_NO_FILING],
  // No office of the part files a paper or runs in a public election, so it answers no run plan.
  runPlanOfficeTypes: [],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office }) => filingTracks(office),
  certificationDate: () => null,
  runPlan: () => null,
};
