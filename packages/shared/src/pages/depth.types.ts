import type {
  ElectionView,
  FieldMeta,
  NameProof,
  OfficeDetail,
  OfficeRef,
  PayPeriod,
} from '../schemas/index.ts';

// The depth facts of the office and person pages as raw values with their proof (D-944, D-943
// item 5). The visual layer reads these shapes and never an API field name: depth.ts is the one
// mapper from the API.

/** 03b's MeetingTime, unchanged. */
export type MeetingTimeView = NonNullable<OfficeDetail['meetingTimes']>[number];

/** A derivation rule as the API names it (D-942 O-A). */
export type DerivedRule = NonNullable<FieldMeta['derived']>['rule'];

/** The footing of one value: its source, how it was worked out, who disagrees, and its age (D-945). */
export type Proof = {
  meta: FieldMeta | null;
  derivedFrom: DerivedFrom | null;
  /** How often the source is checked; null where the API says nothing of it. */
  cadence: Cadence | null;
  conflict: readonly ConflictClaim[] | null;
  asOf: string | null;
  stale: boolean;
};

/** How a derived value was worked out (D-942 O-A): the rule as sent, and the kind it reads as. */
export type DerivedFrom = {
  kind: 'result' | 'term_count' | 'candidate_list';
  rule: DerivedRule;
  /** The year of the result or candidate list it was read from; null when the API does not say. */
  year: number | null;
  sourceUrl: string | null;
};

export type Cadence =
  | 'nightly'
  | 'hourly_in_filing_window'
  | 'daily'
  | 'weekly'
  | 'monthly'
  | 'on_publication'
  | 'yearly';

/** What one disagreeing source says (D-944). A source sent with no link has a null `sourceUrl`. */
export type ConflictClaim = {
  value: string | null;
  sourceUrl: string | null;
  checkedAt: string;
  /** The source has an address that is not sent. */
  sourceWithheld?: true | undefined;
};

export type Fact<T> = { value: T | null; proof: Proof | null };

/**
 * A holder's or candidate's party as the seat's ballot reads it (D-944). `disputed` is set when a
 * source disagrees, whether or not the disagreeing values are sent; `sourceUrl` is where the party
 * was read when no full proof is sent.
 */
export type PartyFacts = {
  party: string | null;
  fusion: readonly string[];
  partisan: boolean | null;
  proof: Proof | null;
  disputed: boolean;
  sourceUrl: string | null;
};

/** The proof of a holder's name. `disputed`: another source names somebody else, who is not sent. */
export type HeldName = Proof & {
  disputed: boolean;
  /** The day of the list the name stands on, a year, a month or a day; null where it is not known. */
  statedOn: string | null;
  /** What states that day: the list, or the file it is in. */
  statedBy: NameProof['statedBy'];
};

export type HolderDepth = {
  personId: string;
  /** Where the holder's name was read; null where no proof of it is sent (D-1140). */
  name: HeldName | null;
  party: PartyFacts;
  since: Fact<string>;
  termEndsOn: Fact<string>;
  /** The day the term ended by law while no successor is on file; null in a term (D-1111). */
  termEndedOn: Fact<string>;
  /** The date of the retention election the holder next faces; null when none is known. */
  retentionNext: string | null;
};

/** One official count of the registered voters. */
export type VoterCount = { registered: number; asOf: string | null; sourceUrl: string | null };

export type ResultDepth = {
  resultId: string;
  turnout:
    | ({ basis: 'registered' | 'adults'; base: number; baseYear: number | null } & (
        | { rateBp: number; disputed: null }
        /** Two official counts of the registered voters differ: there is no exact share. */
        | {
            rateBp: null;
            disputed: { ballots: number; counts: readonly [VoterCount, VoterCount] };
          }
      ))
    | null;
  retention: { yes: number | null; no: number | null; retained: boolean | null } | null;
  winnerParty: string | null;
  proof: Proof | null;
};

export type OfficeDepth = {
  /** In OfficeDetail.officeholders order. */
  holders: readonly HolderDepth[];
  candidates: readonly { candidacyId: string; party: PartyFacts }[];
  pay: { amount: Fact<number>; max: Fact<number>; maxPeriod: PayPeriod | null };
  meetings: Fact<readonly MeetingTimeView[]>;
  budget: {
    cents: Fact<number>;
    year: number | null;
    basis: 'census_total_expenditure' | 'school_total_expenditure' | null;
  };
  /** In OfficeDetail.results order. */
  results: readonly ResultDepth[];
  electoral: {
    votesToWin: number;
    total: number;
    proof: Proof | null;
    jointTicketWith: OfficeRef | null;
  } | null;
  partySeat: { party: string; precinctLabel: string; proof: Proof | null } | null;
  /** Every fieldMeta entry of the office, keyed as fieldMeta is. */
  proofs: Readonly<Record<string, Proof>>;
};

export type PersonDepth = {
  party: PartyFacts;
  seats: readonly {
    officeId: string;
    /** As a holder's, for a seat held now; null for every other seat. */
    name: HeldName | null;
    since: Fact<string>;
    termEndsOn: Fact<string>;
    /** The last day of a term that ended with no successor on file; null for every other seat. */
    termEndedOn: Fact<string>;
  }[];
  /** The next vote of the office they hold; `isTheirs` null where it is not known whose seat is in it. */
  nextElection: Fact<string> & { kind: ElectionView['kind'] | null; isTheirs: boolean | null };
};
