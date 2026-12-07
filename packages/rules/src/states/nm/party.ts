// New Mexico's party offices (D-318, D-950). The Election Code leaves each party's central committee
// members, officers and convention delegates, and how they are selected, to the rules the party
// files with the Secretary of State (NMSA 1978, § 1-7-3(C), (D)); the meetings that elect party
// officers, delegates included, are held at a public place in the week the state party chair
// specifies (§ 1-7-3(H)). No party office is on a public ballot and no paper for one is filed with an
// election officer, so the part's one schedule gives no contest in any year it serves, and its one
// track set gives no track.
import type { StateRulesPart } from '../../compose.ts';
import type { Citation, ContestOut, OfficeRef, TrackOut } from '../../types.ts';

const CODE = 'https://nmonesource.com/nmos/nmsa-unanno/en/18502/1/document.do';

/** The schedule of a party office elected at a party meeting: no public election. */
export const NM_PARTY_MEETING = 'nm_party_meeting';
/** The track set of a party office whose candidates file no paper with an election officer. */
export const NM_PARTY_NO_FILING = 'nm_party_no_filing';

/** The first year the part serves: the first published cycle the state's fixtures reproduce. */
export const FIRST_SERVED_YEAR = 2024;
const LAST_SERVED_YEAR = 2100;

/** A statute text the part rests on; the part returns no contest or track that could carry it. */
export type Basis = Pick<Citation, 'citation' | 'sourceUrl' | 'quote'>;

/** Party officers, delegates included, are elected at public meetings the party holds. */
export const MEETINGS: Basis = {
  citation: 'NMSA 1978, § 1-7-3(H)',
  sourceUrl: CODE,
  quote:
    'that meetings to elect any party officers, including delegates, shall be held at a public place during the week specified by the state party chairman;',
};

/** The party's filed rules give the method of selecting its committee members and officers. */
export const PARTY_RULES: Basis = {
  citation: 'NMSA 1978, § 1-7-3(D)',
  sourceUrl: CODE,
  quote:
    'a method for selection of state central committee members, a state chairman and other party officers, and all other members of governing bodies of the party;',
};

/** The convention's delegates are elected under the state party rules. */
export const DELEGATES: Basis = {
  citation: 'NMSA 1978, § 1-8-21.1(B)',
  sourceUrl: CODE,
  quote:
    'delegates to the convention shall be elected according to state party rules filed in the office of the secretary of state.',
};

/** The county central committee's members are those the party's rules provide. */
export const CENTRAL_COMMITTEE: Basis = {
  citation: 'NMSA 1978, § 1-8-8(C)',
  sourceUrl: CODE,
  quote:
    'The county or state central committee members making the appointment pursuant to Subsection A of this section shall be as provided for in the rules of the respective party;',
};

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`NM party: no rules for ${String(year)}`);
  }
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (office.schedule !== NM_PARTY_MEETING) {
    throw new RangeError(`NM party: unknown schedule ${office.schedule}`);
  }
  assertServed(year);
  return [];
}

function filingTracks(office: OfficeRef): readonly TrackOut[] {
  if (office.trackSet !== NM_PARTY_NO_FILING) {
    throw new RangeError(`NM party: unknown track set ${office.trackSet}`);
  }
  return [];
}

export const nmPartyPart: StateRulesPart = {
  family: 'party',
  schedules: [NM_PARTY_MEETING],
  trackSets: [NM_PARTY_NO_FILING],
  // No office of the part files a paper or runs in a public election, so it answers no run plan.
  runPlanOfficeTypes: [],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office }) => filingTracks(office),
  certificationDate: () => null,
  runPlan: () => null,
};
