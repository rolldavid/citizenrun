// The readers of the states' voter registration statistics (PIPE-registration step 3), each
// registered here under the id of its entry in data/registration/state-statistics.yaml.
import type { RunContext, StageResult } from '../../lib/runner.ts';
import type { RegistrationLevel, StateStatisticsEntry } from './schema.ts';
import { SOURCE_IDS, readStateStatistics } from './state-statistics.ts';

/** One count of a state's file, its label already mapped to a stage 1 district key. */
export type StateStatisticsRow = {
  readonly level: RegistrationLevel;
  /** The row's label as the file prints it (a county, district number or name). */
  readonly label: string;
  /** `tiger:county:`, `tiger:cd:`, `tiger:sldu:` or `tiger:sldl:`, a district stage 1 wrote. */
  readonly districtKey: string;
  /** The file's total of registrations (active and inactive) for the district. */
  readonly registered: number;
  /** The file's active count, or null when it has none. */
  readonly active: number | null;
  /**
   * The registrations of each party the level's `party_columns` name, by party key, where the
   * file gives a count; absent when the level names no party columns.
   */
  readonly parties?: Readonly<Record<string, number>>;
  /** The date the count is for, `YYYY-MM-DD`, by the entry's `as_of` rule. */
  readonly asOf: string;
  /** The https URL of the file the count was read from. */
  readonly sourceUrl: string;
  /** When the file was read or confirmed unchanged, an ISO instant. */
  readonly checkedAt: string;
};

/** What a reader gives the stage for one entry. */
export type StateStatisticsResult = {
  readonly rows: readonly StateStatisticsRow[];
  /** The labels of each level that mapped to no district of stage 1. */
  readonly unmapped: Readonly<Partial<Record<RegistrationLevel, number>>>;
  /** The datasets the reader read, for the stage's `_meta.json`. */
  readonly datasets: StageResult['datasets'];
  /** Why a file or a level gave no rows: unavailable, or not as the entry describes it. */
  readonly mismatches?: readonly string[];
};

/**
 * Reads one entry of the register for its state: with `fetch`, a conditional request of the
 * file first; otherwise the stored copy. `districts` holds the state's stage 1 district keys and
 * `stateFips` its two-digit FIPS code.
 */
export type StateStatisticsReader = (
  ctx: RunContext,
  entry: StateStatisticsEntry,
  input: {
    readonly districts: ReadonlySet<string>;
    readonly stateFips: string;
    readonly fetch: boolean;
  },
) => Promise<StateStatisticsResult>;

/**
 * The registered readers, by the id of their entry in the register: the one configuration reader
 * for every entry it reads (`SOURCE_IDS`).
 */
export const STATE_STATISTICS_READERS: Record<string, StateStatisticsReader> = Object.fromEntries(
  SOURCE_IDS.map((id) => [id, readStateStatistics]),
);
