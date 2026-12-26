// The filings adapter interface (PIPE-filings). An adapter is its fetch, its pure parse and its
// contest and status maps; the runner, the raw snapshots and replay are shared.
import type { AllowedFilingRow, ElectionKind } from '@citizenrun/shared';
import type { Fact } from '../lib/facts.ts';
import type { RunContext } from '../lib/runner.ts';

export type AdapterClass =
  | 'single_file' // (a) one file or page, plain fetch with conditional requests (D-325)
  | 'form_driven' // (b) a scripted page or replayed form post (D-325)
  | 'fragmented'; // (c) no state list for local offices (D-325)

export type RawSnapshot = {
  readonly bodyKey: string; // raw/filings/<ST>/<YYYY-MM-DD>/<source>/<HHMMSS>Z.<ext>
  readonly fetchedAt: string;
  readonly url: string;
  readonly sha256: string;
  readonly etag: string | null;
  readonly lastModified: string | null;
};

/** One file of a source whose current list is several files (VoteWA: one export per election id). */
export type RawPart = {
  readonly url: string;
  readonly label: string | null;
  readonly fetchedAt: string;
  readonly body: Uint8Array;
};

/** A source whose full snapshot is built from several parts; `combineParts` is deterministic. */
export interface MultiPartSource {
  combineParts(parts: readonly RawPart[]): Uint8Array;
}

export type ParsedFiling = {
  readonly row: AllowedFilingRow; // the only fields that leave the parser (D-084)
  readonly electionKind: ElectionKind;
  readonly officeHint: string | null; // office slug from the contest map
  readonly facts: readonly Fact[]; // template cross-checks: seats, term, partisan, not_running (D-325)
};

/** Why a row that was read has no status: no value of CandidacyStatusFromFiling is true of it. */
export const UNSTATED_REASONS = ['deceased', 'not_submitted'] as const;
export type UnstatedReason = (typeof UNSTATED_REASONS)[number];

/** Such a row, by the parts of its filing key. The person stays as they were known, if they were (D-1145). */
export type UnstatedFiling = {
  readonly electionDate: string;
  readonly officeText: string;
  readonly rawName: string;
  readonly reason: UnstatedReason;
};

export interface FilingAdapter {
  readonly id: string; // the `source` value and the data/sources.yaml id
  readonly state: string; // postal code; 'US' for a national source, whose rows carry their own state
  readonly class: AdapterClass;
  readonly conditional: boolean; // the source answers ETag or Last-Modified: eligible for hourly runs (D-083)
  readonly coversLocalOffices: boolean;
  /** Recheck office and ballot placement when an identical list meets an updated inventory. */
  readonly recheckPlacement?: boolean;
  /** Fetch the current list into raw/filings/; null when not modified since the last snapshot. */
  fetch(ctx: AdapterContext): Promise<RawSnapshot | null>;
  /** Pure: bytes of the raw snapshot to parsed rows. Drops every non-allow-listed field. */
  parse(raw: Uint8Array, ctx: ParseContext): ParseResult;
}

export type ParseResult = {
  readonly rows: readonly ParsedFiling[];
  readonly errors: number; // rows that could not be parsed
  readonly partyLabels: readonly string[]; // distinct raw party labels seen
  readonly statusLabels: readonly string[]; // distinct raw status labels seen
  /** Rows that were read and are given no row, because no status is true of them. */
  readonly unstated?: readonly UnstatedFiling[];
  /**
   * Records the snapshot holds that the adapter read and, by its own rules, gives no row (a Form 2
   * whose candidate the candidate master lists; a finance registration with no office): counted,
   * not written. A snapshot of 0 rows with such records is a read list, not an empty one.
   */
  readonly withheld?: number;
  /**
   * True when the body is the source's own list in its known shape with no record in it: the
   * source answering that no one has filed (a list between filing periods), not a broken read. The
   * snapshot is still `none` (`empty`) where P8-47 says so, but it does not fail the run. Only an
   * adapter that has checked the body's shape sets it; a body it does not know is FilingFormatError.
   */
  readonly listedEmpty?: boolean;
};

export type ContestJurisdiction = {
  readonly key: string;
  readonly kind: string;
  readonly name: string;
  readonly parentKey: string | null;
};

export type ContestDistrict = {
  readonly key: string;
  readonly jurisdictionKey: string;
  readonly name: string;
};

export type ContestOffice = {
  readonly slug: string;
  readonly title: string;
  readonly jurisdictionKey: string;
  readonly districtKey: string;
  readonly officeTypeId: string;
  readonly seats: number | null;
  readonly placeholder: boolean;
};

export type ContestElection = {
  readonly key: string;
  readonly officeSlug: string;
  readonly date: string;
  readonly kind: ElectionKind;
  readonly party: string | null;
};

export type ContestTrack = {
  readonly electionKey: string;
  readonly opensOn: string | null;
  readonly closesOn: string | null;
};

export type ContestOfficeholder = {
  readonly key: string;
  readonly officeSlug: string;
  readonly personKey: string;
  readonly seatLabel: string | null;
  readonly seatUpNext: boolean | null;
  readonly until: string | null;
};

/** The state's offices and elections from s04-expand and s02-known (D-1048), tracks from s05-deadlines, holders from s09-people, and today. */
export type ParseContext = {
  readonly state: string;
  readonly today: string;
  readonly checkedAt: string; // the run's `now` as an ISO instant; facts use it as `checked_at`
  readonly jurisdictions: readonly ContestJurisdiction[];
  readonly districts: readonly ContestDistrict[];
  readonly offices: readonly ContestOffice[];
  readonly elections: readonly ContestElection[];
  readonly tracks: readonly ContestTrack[];
  readonly officeholders: readonly ContestOfficeholder[];
};

/** The source's last `full` or not-modified snapshot record, for conditional requests. */
export type PreviousSnapshot = {
  readonly url: string;
  readonly rawKey: string;
  readonly sha256: string;
  readonly etag: string | null;
  readonly lastModified: string | null;
  readonly fetchedAt: string;
};

export type AdapterContext = {
  readonly run: RunContext;
  readonly parse: ParseContext;
  readonly previous: PreviousSnapshot | null;
};

/** True when the adapter builds its snapshot from several parts (VoteWA's exports). */
export function isMultiPartSource(a: FilingAdapter): a is FilingAdapter & MultiPartSource {
  return typeof (a as Partial<MultiPartSource>).combineParts === 'function';
}

/** Thrown by `parse` when the body is not the source's format: a missing or changed header, an HTML error page. */
export class FilingFormatError extends Error {
  override readonly name = 'FilingFormatError';
}

/** Why a fetch gave no body. */
export type FetchFailureReason = 'disallowed' | 'challenge' | 'fetch_failed';

/** Thrown by `fetch` when the fetch layer refused or failed; `reason` becomes the snapshot's `none` reason. */
export class FilingFetchError extends Error {
  override readonly name = 'FilingFetchError';
  readonly reason: FetchFailureReason;

  constructor(reason: FetchFailureReason, message?: string) {
    super(message ?? reason);
    this.reason = reason;
  }
}

/** Why a source's snapshot is `none`. */
export type NoneReason =
  | 'disallowed'
  | 'challenge'
  | 'fetch_failed'
  | 'format'
  | 'parse_failed'
  | 'parse_errors'
  | 'empty'
  | 'personal_data';

/** Every NoneReason, for the state files' schemas. */
export const NONE_REASONS = [
  'disallowed',
  'challenge',
  'fetch_failed',
  'format',
  'parse_failed',
  'parse_errors',
  'empty',
  'personal_data',
] as const satisfies readonly NoneReason[];
