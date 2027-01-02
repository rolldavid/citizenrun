// The state results exports (PIPE-results-state, D-322): sources per state, each a fetch into the
// export store and a pure parse of a stored export into contest tallies.
import type { BResultNoVote, StateCode } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';

/** The states with a statewide results source. */
export type StatewideResultsState =
  'NC' | 'WA' | 'LA' | 'VA' | 'MN' | 'NE' | 'CO' | 'FL' | 'WI' | 'OH' | 'PA';

/** A state with a results source: a statewide one, or county Clarity exports in any state. */
export type ResultsState = StatewideResultsState | StateCode;

/** The first number of a contest that contradicts the others: `printed` stands in the export, `added` is their sum. */
export type Disagreement = {
  readonly row: string;
  readonly column: string;
  readonly printed: number;
  readonly added: number;
};

export type CountyVotes = {
  readonly county: string; // as written in the table
  readonly candidates: readonly { readonly name: string; readonly votes: number }[]; // no write-ins
};

export type ContestTally = {
  readonly contestName: string; // as written in the export
  readonly jurisdictionText: string | null; // the county, parish or locality when the contest occurs in exactly one
  readonly districtText: string | null;
  readonly partyText: string | null; // the contest's party label for a party primary, as written
  readonly electionLabel: string | null; // the source's own name for the election when it gives one
  readonly magnitude: number | null; // the export's "vote for" count when it has one
  readonly candidates: readonly {
    readonly name: string;
    readonly partyText: string | null;
    readonly votes: number;
    readonly writeIn: boolean;
    readonly isWinner?: boolean | undefined;
    /**
     * Raw publisher ballot lines preserved prior to fusion-vote reduction (e.g. CTEMS cross-endorsed
     * party lines). Carries publisher candidate ID, party code/name, and per-line vote count
     * without implying personal civic party affiliation.
     */
    readonly ballotLines?:
      | readonly {
          readonly candidateId: string;
          readonly partyCode: string | null;
          readonly partyName: string | null;
          readonly votes: number;
          readonly writeIn: boolean;
        }[]
      | undefined;
  }[]; // summed over precincts and voting modes; writeIn true for a named write-in candidate
  readonly writeInTotal: number; // votes of the export's aggregated write-in lines, summed; never a candidate
  /** True when the numbers the export prints for the contest contradict each other: it is left out. */
  readonly totalsDisagree?: boolean | undefined;
  readonly disagreement?: Disagreement | undefined;
  /** The votes each county gave the columns of a statewide table, against which its own sheet is checked. */
  readonly countyVotes?: readonly CountyVotes[] | undefined;
  /** Judge or official named on a Yes/No retention ballot question, when the export states it. */
  readonly retentionCandidate?: string | null | undefined;
  /** True when the contest is a verified unopposed winner with no published vote total. */
  readonly unopposedNoVotes?: boolean | undefined;
  /** Optional statutory no-vote proof (`{ seats, law, law_url }`) for cancelled / off-ballot contests. */
  readonly noVote?: BResultNoVote | null | undefined;
  /** Original joined ballot heading when one multi-post contest is expanded into separate office tallies. */
  readonly jointContestKey?: string | null | undefined;
  /** Official certified winner names (e.g. RCV final round or certified write-in) that beat the first-round count. */
  readonly certifiedWinners?: readonly string[] | undefined;
  /** True when winners must be withheld (e.g. unresolved RCV multi-round, recount tie, or unverified city runoff). */
  readonly holdWinner?: boolean | undefined;
  /** True when the official canvass prints no ballot candidate for the contest (write-in or empty filing only). */
  readonly noBallotCandidate?: boolean | undefined;
  /** State unit code (e.g. 5-digit MCD/place code or 4-digit school/SWCD code) kept separate from `districtText`. */
  readonly unitCode?: string | null | undefined;
  /** Optional contest group heading from the source export (e.g. town heading on county ballots). */
  readonly contestGroupText?: string | null | undefined;
  /** Optional certification note (e.g. county-declared local results while statewide mark is pending). */
  readonly certificationNote?: string | undefined;
  /** Statutory appointing-authority annotation when one or more seats on the ballot had no candidate. */
  readonly vacancyAnnotation?:
    | {
        readonly status: 'not_known_yet';
        readonly vacantSeats: number;
        readonly appointingAuthority: string;
        readonly citation: string;
        readonly note: string;
      }
    | undefined;
};

export type StoredExport = {
  readonly date: string;
  readonly objectKey: string;
  readonly url: string;
  readonly sha256: string;
  readonly etag: string | null;
  readonly lastModified: string | null;
  readonly fetchedAt: string;
  /** Most recent instant the stored copy was verified unchanged on the host (e.g. HTTP 304). */
  readonly verifiedAt?: string;
};

export type ResultsSourceId =
  | 'nc-enrs'
  | 'wa-results'
  | 'la-results'
  | 'va-results'
  | 'mn-sos-results'
  | 'ne-canvass-book'
  | 'ne-sos-results'
  | 'co-sos-results'
  | 'co-colorado-springs'
  | 'county-archive-official'
  | 'county-local-vote-papers'
  | 'fl-dos-results'
  | 'wi-wec-results'
  | 'oh-county-canvass'
  | 'oh-sos-results'
  | 'pa-county-results'
  | 'pa-dos-results'
  | 'clarity-enr'
  | 'az-enhanced-county-results'
  | 'civera-archives'
  | 'ca-sos-results'
  | 'ca-ceda-city-results'
  | 'ca-ceda-school-results'
  | 'ny-dutchess-results'
  | 'ny-greene-results'
  | 'ny-monroe-villages'
  | 'ca-county-files'
  | 'ny-nyc-boe-results'
  | 'ny-oswego-results'
  | 'ny-otsego-results'
  | 'ny-sboe-results'
  | 'ny-schoharie-results'
  | 'ny-seneca-results'
  | 'ny-westchester-canvass'
  | 'ks-local-results'
  | 'ks-sos-results'
  | 'ky-sbe-results'
  | 'ky-wkyt-results'
  | 'ia-clarity-results'
  | 'ia-sos-results'
  | 'mt-results'
  | 'me-sos-results'
  | 'dc-boe-certified-results'
  | 'ak-doe-results'
  | 'al-sos-results'
  | 'ar-results'
  | 'as-eo'
  | 'az-sos-results'
  | 'ct-ctems-results'
  | 'ct-sots-results'
  | 'de-sos-results'
  | 'ga-sos-results'
  | 'gu-gec'
  | 'hi-oe-results'
  | 'id-results'
  | 'il-county-results'
  | 'il-electionstats-results'
  | 'il-liberty-txt'
  | 'il-platinum-results'
  | 'il-regional-enr'
  | 'il-sbe-results'
  | 'in-results'
  | 'ma-sos-results'
  | 'ma-town-results'
  | 'md-municipal-results'
  | 'md-sbe-results'
  | 'md-sbe-results-dem'
  | 'md-sbe-results-rep'
  | 'md-sbe-results-np'
  | 'mi-county-pdfs'
  | 'mi-marquette-archive'
  | 'mi-sos-results'
  | 'mo-sos-results'
  | 'mp-cec'
  | 'ms-sos-results'
  | 'nd-results'
  | 'nd-enr-results'
  | 'nh-sos-results'
  | 'nj-dos-results'
  | 'nj-gloucester-civera'
  | 'nm-sos-results'
  | 'nv-sos-results'
  | 'nv-clark-results'
  | 'ok-sos-results'
  | 'openelections-county-officers'
  | 'or-sos-results'
  | 'pr-cee-results'
  | 'ri-boe-results'
  | 'sc-results'
  | 'sd-sos-results'
  | 'sd-sos-results-leg'
  | 'tn-sos-results'
  | 'tn-rutherford'
  | 'tn-county-canvass'
  | 'tx-may-2026-districts'
  | 'tx-sos-results'
  | 'tx-sos-unopposed'
  | 'tx-tlc-results'
  | 'ut-ltgov-results'
  | 'vt-sos-open-results'
  | 'vt-sos-results'
  | 'il-kane-results'
  | 'wi-county-canvass'
  | 'wi-dane-results'
  | 'wv-sos-results'
  | 'wy-november-canvass'
  | 'wy-sos-results'
  | 'enhanced-voting'
  | `${Lowercase<StateCode>}-county-results`;

/** How a source's contests reach offices: the state's filing contest map, or the contest inventory. */
export type ResultsResolver = 'filing_map' | 'inventory';

export interface StateResultsSource {
  readonly id: ResultsSourceId;
  readonly state: ResultsState;
  /**
   * 'robots' or 'terms' when no allowed machine-readable path exists: no request is made. 'robots'
   * is the coverage name of a host that challenges the fetcher or takes no connection; robots.txt
   * itself refuses nothing (D-982).
   */
  readonly status: 'export' | 'robots' | 'terms';
  /** Absent: 'filing_map' (the four sources written before the contest inventory). */
  readonly resolver?: ResultsResolver;
  /** Only contest headings were read. Never send any of these exports to vote resolution. */
  readonly inventoryOnly?: true;
  /** True when the source publishes unofficial local/news results that never mark rows certified. */
  readonly unofficial?: true;
  /**
   * True when the source is a secondary or university archive copy rather than an official
   * election authority canvass: every loaded result stays `certified: false` and
   * `certifiedStated: false` regardless of statutory certification dates or archived rules.
   */
  readonly uncertifiedCopy?: true;
  /** The text that marks the certified canvass (data/sources.yaml `certified_label`); absent or null: none recorded. */
  readonly certifiedLabel?: string | null;
  /** An export-specific certified label when the official heading varies by election year or kind. */
  readonly certifiedLabelFor?: (stored: StoredExport) => string | null;
  /** The authority page carrying the certified label when the export bytes themselves do not. */
  readonly certifiedLabelUrl?: (stored: StoredExport) => string | null;
  /**
   * True for a source that stores one export per site of a date (county sites): every stored file
   * of a date is read. Absent: the newest download of a date is its one export.
   */
  readonly severalPerDate?: boolean;
  /** True when each export holds a single county's slice (guards multi-county shared districts). */
  readonly countyScoped?: boolean;
  /**
   * Allows falling back to the office's full seat count when an export prints no vote-for count
   * (e.g., counties whose summary PDFs omit Vote For or whose ElectionStats contests print 0
   * ballots). Accepts a boolean or a per-tally predicate so fallback stays scoped to affected
   * counties.
   */
  readonly allowOfficeSizeFallback?: boolean | ((tally: ContestTally) => boolean);
  /** True for newly registered sources that should backfill listed past dates a few per run. */
  readonly backfillListedDates?: boolean;
  /** Optional per-run cap on backfilled past dates (e.g. 1 for rate-limited archive hosts). */
  readonly backfillLimit?: number;
  /** For a known set of independent files, resume partial dates even after the due window. */
  expectedExportUrls?: ((date: string) => readonly string[]) | undefined;
  /**
   * For multi-site county sources whose stored URLs carry a dynamic version suffix (such as Clarity
   * ENR `<site_url><version>/...`), returns the expected site URL prefixes on `date` so partial
   * dates resume automatically whenever new county sites are added.
   */
  expectedSitePrefixes?: ((date: string) => Promise<readonly string[]>) | undefined;
  /** One stored export's tallies when the file it was stored as decides how it is read (its county's adapter). */
  parseStored?(stored: StoredExport, raw: Uint8Array): Promise<readonly ContestTally[]>;
  /** True when the stored export itself states its results are certified or official (amendment A1). */
  certifiedStored?(stored: StoredExport, raw: Uint8Array): Promise<boolean>;
  /**
   * Optional day-level aggregation over all stored exports read for one date, run after every
   * export of the date is parsed (e.g. summing multi-county Kentucky city contests across county
   * recap sheets and holding incomplete multi-county cities before winner selection).
   */
  aggregateDateExports?(
    exports: readonly {
      readonly stored: StoredExport;
      readonly tallies: readonly ContestTally[];
      readonly certifiedStated: boolean;
    }[],
    context?: {
      readonly expectedCountiesByCity?: ReadonlyMap<string, readonly string[]>;
      readonly log?: Pick<RunContext['log'], 'info' | 'warn'>;
    },
  ): readonly {
    readonly stored: StoredExport;
    readonly tallies: readonly ContestTally[];
    readonly certifiedStated: boolean;
  }[];
  /** Election dates the host lists, or null when the source has no listing. One request at most. */
  listDates(ctx: RunContext): Promise<readonly string[] | null>;
  /** Fetch one election date's export into the store; null when not modified or not published. */
  fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null>;
  /**
   * One stored export's bytes to tallies; rejects with ResultsFormatError on a header or layout it
   * does not know. Asynchronous because the archive and delimited-file readers stream.
   */
  parse(raw: Uint8Array, date: string): Promise<readonly ContestTally[]>;
  readonly parserVersion: number; // raised when parse changes, so cached tallies are recomputed
}

/** A stored export that is not the source's format: an unknown header, a truncated archive. */
export class ResultsFormatError extends Error {
  override readonly name = 'ResultsFormatError';
  readonly source: string;

  constructor(source: string, message: string) {
    super(message);
    this.source = source;
  }
}

/** The fetch layer refused or failed a request of a results source; the date is tried again next run. */
export class ResultsFetchError extends Error {
  override readonly name = 'ResultsFetchError';
  readonly source: string;
  readonly reason: string;
  readonly host: string | null;

  constructor(source: string, reason: string, host?: string | null) {
    super(`${source}: ${reason}`);
    this.source = source;
    this.reason = reason;
    this.host = host ?? null;
  }
}
