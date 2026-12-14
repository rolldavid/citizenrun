// The state results exports (PIPE-results-state, D-322): sources per state, each a fetch into the
// export store and a pure parse of a stored export into contest tallies.
import type { StateCode } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';

/** The states with a statewide results source. */
export type StatewideResultsState =
  'NC' | 'WA' | 'LA' | 'VA' | 'MN' | 'NE' | 'CO' | 'FL' | 'WI' | 'OH' | 'PA';

/** A state with a results source: a statewide one, or county Clarity exports in any state. */
export type ResultsState = StatewideResultsState | StateCode;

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
  }[]; // summed over precincts and voting modes; writeIn true for a named write-in candidate
  readonly writeInTotal: number; // votes of the export's aggregated write-in lines, summed; never a candidate
};

export type StoredExport = {
  readonly date: string;
  readonly objectKey: string;
  readonly url: string;
  readonly sha256: string;
  readonly etag: string | null;
  readonly lastModified: string | null;
  readonly fetchedAt: string;
};

export type ResultsSourceId =
  | 'nc-enrs'
  | 'wa-results'
  | 'la-results'
  | 'va-results'
  | 'mn-sos-results'
  | 'ne-sos-results'
  | 'co-sos-results'
  | 'fl-dos-results'
  | 'wi-wec-results'
  | 'oh-sos-results'
  | 'pa-dos-results'
  | 'clarity-enr'
  | 'ca-sos-results'
  | 'ny-sboe-results'
  | 'ks-sos-results'
  | 'ia-sos-results'
  | 'mt-results'
  | 'me-sos-results'
  | 'dc-boe-certified-results';

/** How a source's contests reach offices: the state's filing contest map, or the contest inventory. */
export type ResultsResolver = 'filing_map' | 'inventory';

export interface StateResultsSource {
  readonly id: ResultsSourceId;
  readonly state: ResultsState;
  /** 'robots' or 'terms' when no allowed machine-readable path exists: no request is made. */
  readonly status: 'export' | 'robots' | 'terms';
  /** Absent: 'filing_map' (the four sources written before the contest inventory). */
  readonly resolver?: ResultsResolver;
  /** The text that marks the certified canvass (data/sources.yaml `certified_label`); absent or null: none recorded. */
  readonly certifiedLabel?: string | null;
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

  constructor(source: string, reason: string) {
    super(`${source}: ${reason}`);
    this.source = source;
    this.reason = reason;
  }
}
