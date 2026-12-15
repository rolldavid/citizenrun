// Wisconsin's party offices (D-318, D-950). Each party with a separate partisan primary ballot
// elects its committeemen and committeewomen and its county committee's officers at a combined
// meeting of the county committee and the party's members (Wis. Stat. 8.17(1)(a) and (5)(b)). The
// meeting is the party's, held when its county committee calls it, and a nomination paper the
// county committee may require is filed with that committee on deadlines it sets (8.17(5)(bm)):
// no party office is on a public ballot and no paper for one is filed with an election officer.
// The part's one schedule therefore gives no contest in any year, and its one track set gives no
// track.
import type { StateRulesPart } from '../../compose.ts';
import type { Citation, ContestOut, OfficeRef, TrackOut } from '../../types.ts';

const SECTION_8_17 = 'https://docs.legis.wisconsin.gov/statutes/statutes/8/17';

/** The schedule and track set of a party office filled at the party's combined meeting. */
export const WI_PARTY_MEETING = 'wi_party_meeting';

/** The years the part answers: its answer, no contest, does not depend on the year. */
export const FIRST_SERVED_YEAR = 1900;
export const LAST_SERVED_YEAR = 2100;

/** A statute text the part rests on; the part returns no contest or track that could carry it. */
export type Basis = Pick<Citation, 'citation' | 'sourceUrl' | 'quote'>;

/** The parties that elect committeemen and committeewomen, and where the method is set. */
export const PARTIES_ELECT: Basis = {
  citation: 'Wis. Stat. 8.17(1)(a)',
  sourceUrl: SECTION_8_17,
  quote:
    'Political parties qualifying for a separate ballot under s. 5.62 (1) (b) or (2) shall elect their party committeemen and committeewomen as provided under sub. (5) (b).',
};

/** The combined meeting, held in a window the statute sets and on a day the party chooses. */
export const COMBINED_MEETING: Basis = {
  citation: 'Wis. Stat. 8.17(5)(b)',
  sourceUrl: SECTION_8_17,
  quote:
    'A combined meeting of the county committee and members in good standing of the party in the county shall be held no sooner than 15 days after the partisan primary and no later than April 1 of the following year.',
};

/** The election at the meeting, by the committeemen, committeewomen and party members present. */
export const ELECTION_AT_MEETING: Basis = {
  citation: 'Wis. Stat. 8.17(5)(b)',
  sourceUrl: SECTION_8_17,
  quote:
    'At this meeting, the party committeemen or committeewomen and the county committee offices of chairperson, vice chairperson, secretary and treasurer shall be filled by election by the incumbent committeemen, committeewomen and other party members present and voting, each of whom is entitled to one vote.',
};

/** Nomination papers, when a county committee asks for them, are its own and on its deadlines. */
export const COMMITTEE_PAPERS: Basis = {
  citation: 'Wis. Stat. 8.17(5)(bm)',
  sourceUrl: SECTION_8_17,
  quote:
    'A county committee may require that candidates for party committeemen and committeewomen file nomination papers with the county committee prior to the combined meeting under par. (b). The form, content and circulation and filing deadlines of the nomination papers shall be established by the county committee.',
};

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`WI party: no rules for ${String(year)}`);
  }
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (office.schedule !== WI_PARTY_MEETING) {
    throw new RangeError(`WI party: unknown schedule ${office.schedule}`);
  }
  assertServed(year);
  return [];
}

function filingTracks(office: OfficeRef): readonly TrackOut[] {
  if (office.trackSet !== WI_PARTY_MEETING) {
    throw new RangeError(`WI party: unknown track set ${office.trackSet}`);
  }
  return [];
}

export const wiPartyPart: StateRulesPart = {
  family: 'party',
  schedules: [WI_PARTY_MEETING],
  trackSets: [WI_PARTY_MEETING],
  // No office of the part files a paper with an election officer or runs in a public election,
  // so it answers no run plan.
  runPlanOfficeTypes: [],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office }) => filingTracks(office),
  certificationDate: () => null,
  runPlan: () => null,
};
