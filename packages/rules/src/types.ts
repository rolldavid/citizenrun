// The interface every state rules module implements (PIPE-rules-api, PIPE-rules-fixtures).
import type { ElectionKind, RunPlanTemplate } from '@citizenrun/shared';
import type { HolidayCalendar } from './dates.ts';

export type { ElectionKind } from '@citizenrun/shared';

export type IsoDate = string; // 'YYYY-MM-DD', a calendar date with no zone
export type LocalTime = string; // 'HH:MM', local to the jurisdiction's IANA zone (LR-2)
export type TrackKind = 'party_primary' | 'independent' | 'nonpartisan' | 'write_in' | 'incumbent';

/** Every rule output carries the statute it implements (D-330). */
export type Citation = {
  readonly citation: string; // 'RCW 29A.24.050'
  readonly sourceUrl: string; // https
  readonly quote: string; // exact statute or calendar text
  readonly validFrom: IsoDate; // applies to contests on or after this date (D-330)
  readonly validTo: IsoDate | null;
};
export type Computed<T> = { readonly value: T; readonly citation: Citation };

/**
 * The years `first + k × every` an office is elected in, anchored on its newest certified regular
 * general result, which is the cycle's citation (D-923, D-942). Read through `cycleOf`: a cited
 * cycle always wins.
 */
export type DerivedCycle = {
  readonly first: number;
  readonly every: number;
  readonly citation: Citation;
};

export type OfficeRef = {
  readonly state: string;
  readonly templateKey: string;
  readonly officeTypeId: string;
  readonly jurisdictionKind:
    | 'state'
    | 'county'
    | 'city'
    | 'township'
    | 'school_district'
    | 'special_district'
    | 'coop'
    | 'party';
  /** The office's jurisdiction key (e.g. `census:123456`) when supplied for place-keyed rules. */
  readonly jurisdictionKey?: string | null;
  /** The office's district key when supplied. A unit boundary alone never establishes a subdistrict seat. */
  readonly districtKey?: string | null;
  readonly countyGeoid: string | null;
  readonly partisan: boolean | null;
  readonly schedule: string;
  readonly trackSet: string;
  readonly staggerGroup: string | null;
  readonly termYears: number | null;
  readonly payAnnualCents: number | null;
  readonly population: number | null;
  readonly derivedCycle: DerivedCycle | null;
};

/** What evaluateSignatures reads; no signature rule reads more at launch. */
export type SignatureInputs = { readonly office: OfficeRef };

export type ContestRef = {
  readonly date: IsoDate;
  readonly kind: ElectionKind;
  readonly party: string | null;
};

export type ContestOut = ContestRef & {
  readonly dateCitation: Citation;
  readonly electsOutright: boolean; // a primary that can elect (Louisiana), D-329
  /** Month-only precision when statute fixes the month and the local body sets the exact day. */
  readonly datePrecision?: 'day' | 'month';
  readonly localDayNote?: string;
};

export type FeeRule =
  | { readonly kind: 'fixed'; readonly cents: number }
  | {
      readonly kind: 'percent_of_annual_pay';
      readonly percent: number;
      readonly minimumCents?: number;
    }
  | { readonly kind: 'none' };

export type SignatureRule =
  | { readonly kind: 'fixed'; readonly count: number }
  | { readonly kind: 'range'; readonly min: number; readonly max: number } // a statutory range
  | { readonly kind: 'percent_of_registered'; readonly percent: number }
  | {
      readonly kind: 'percent_of_votes';
      readonly percent: number;
      readonly base: 'last_same_office' | 'last_governor';
    }
  | { readonly kind: 'none' };

/** Statute establishes a filing deadline without setting a first day to file. */
export type OpeningNotSet = {
  readonly kind: 'not_set_by_law';
  readonly value: null;
  readonly citation: Citation;
  readonly readOn: IsoDate;
  readonly sectionsRead: readonly string[];
};
export type OpeningOut = Computed<IsoDate> | OpeningNotSet;

export type TrackOut = {
  readonly track: TrackKind;
  readonly opensOn: OpeningOut | null;
  readonly closesOn: Computed<IsoDate>;
  readonly closesTime: Computed<LocalTime> | null; // only when the cited text states the hour (LR-2)
  readonly petitionOpens: Computed<IsoDate> | null;
  readonly petitionDue: Computed<IsoDate> | null;
  readonly fee: Computed<FeeRule> | null;
  readonly signatures: Computed<SignatureRule> | null;
  readonly alternatives: readonly {
    readonly kind: 'petition_in_lieu_of_fee';
    readonly signatures: Computed<SignatureRule>;
  }[];
  readonly whereToFile: Computed<string> | null;
  readonly withdrawalDeadline: Computed<IsoDate> | null;
  readonly objectionDeadline?: Computed<IsoDate> | null;
};

export type NoFilerOutcomeKind =
  | 'incumbent_holds_over'
  | 'incumbent_holds_over_until_filled'
  | 'vacant_at_term_end'
  | 'board_appoints';

export type CountyPaySchedule = {
  readonly label: string;
  readonly amountCents: number;
  readonly citation: Citation;
};

export type CountyPayValue = {
  readonly amountCents: number;
  readonly period: 'year' | 'month';
  /** Upper statutory amount when staggered seats of one office hold two active statutory schedules. */
  readonly maxAmountCents?: number;
  /** Distinct statutory schedules when staggered seats of one office hold different active rates. */
  readonly schedules?: readonly CountyPaySchedule[];
};

export type NoFilerRule = {
  readonly outcome: NoFilerOutcomeKind;
  /** False when the sitting incumbent continues in office rather than creating an open vacancy. */
  readonly createsVacancy: boolean;
  /** False when the statute cancels or lapses the election because nobody filed. */
  readonly electionHeld: boolean;
  /** Additional statutory citation when two sections jointly govern the outcome. */
  readonly secondaryCitation?: Citation;
};

export interface StateRules {
  readonly state: string;
  readonly schedules: readonly string[]; // ids the template may name in `schedule`
  readonly trackSets: readonly string[]; // ids the template may name in `track_set`
  holidays(year: number): HolidayCalendar;
  /** The contests an office has in a year: election dates, kinds and parties (template election timing). */
  contests(input: { readonly office: OfficeRef; readonly year: number }): readonly ContestOut[];
  /** Filing tracks of one contest. Empty when the office files no papers for it. */
  filingTracks(input: {
    readonly office: OfficeRef;
    readonly contest: ContestRef;
  }): readonly TrackOut[];
  /** The date after which results of the contest are final (D-322). */
  certificationDate(input: {
    readonly office: OfficeRef;
    readonly contest: ContestRef;
  }): Computed<IsoDate> | null;
  /** Statutory county officer pay where the template says county_pay is statute or mixed (D-317). */
  countyPay(input: {
    /** Current pay uses the actual day for schedules with multiple rates in a year. */
    readonly asOf?: IsoDate;
    readonly office: OfficeRef;
    readonly year: number;
  }): Computed<CountyPayValue> | null;
  /** The run-plan template in force on `on` for an office type and track, or null. */
  runPlan(officeTypeId: string, track: TrackKind | null, on: IsoDate): RunPlanTemplate | null;
  /**
   * The ways onto the state's ballot for President and Vice President at the presidential general
   * election of `electionDate`: party nominee certification and independent petition, each with its
   * deadlines, fee and signatures, cited like any filing track (D-943). Optional: a module that does
   * not define it leaves the state's presidential ballot access "not known yet".
   */
  presidentialTracks?(input: {
    readonly state: string;
    readonly electionDate: IsoDate;
  }): readonly TrackOut[];
  /**
   * Statutory outcome when no candidate files for an office (e.g. incumbent holds over with no
   * vacancy vs. vacant at term end). Optional; returns null when no rule is encoded for the office.
   */
  noFilerOutcome?(input: { readonly office: OfficeRef }): Computed<NoFilerRule> | null;
}

export type RulesFixture = {
  readonly state: string;
  readonly source: {
    readonly title: string;
    readonly url: string;
    readonly retrievedOn: IsoDate;
    readonly sha256: string;
  };
  readonly contests: readonly {
    readonly id: string;
    readonly office: Partial<OfficeRef> &
      Pick<OfficeRef, 'templateKey' | 'officeTypeId' | 'schedule' | 'trackSet'>;
    readonly year: number;
    readonly expect: readonly ContestRef[]; // exact list, in date order
    readonly quote: string; // the text in the official document that states the dates
  }[];
  readonly cases: readonly {
    readonly id: string;
    readonly office: Partial<OfficeRef> &
      Pick<OfficeRef, 'templateKey' | 'officeTypeId' | 'schedule' | 'trackSet'>;
    readonly contest: ContestRef;
    readonly expect: readonly FixtureTrackExpect[];
    readonly quote: string;
  }[];
};

/** Only the keys present are compared; a key present with null must be null. */
export type FixtureTrackExpect = {
  readonly track: TrackKind;
  /** ISO date, `'not_set_by_law'` when statute sets no opening date, or null when unknown. */
  readonly opensOn?: IsoDate | null;
  readonly closesOn?: IsoDate | null;
  readonly closesTime?: LocalTime | null;
  readonly petitionOpens?: IsoDate | null;
  readonly petitionDue?: IsoDate | null;
  readonly withdrawalDeadline?: IsoDate | null;
};
