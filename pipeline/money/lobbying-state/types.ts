// PIPE-money-lobbying-state: the state lobbying adapter contract. An adapter reads one state's
// employer-years, the records of an official employed or paid by a lobbying employer, and, where
// the state publishes one, a second source of the same totals. Lobbyists' and firms' names,
// addresses and the names of employees who are not officials are dropped inside the adapter, in
// memory (INV-75); an official's filed name stays in memory for the reviewed match (R3).
import type { RunContext, StageResult, StateCode } from '../../lib/runner.ts';

export type LobbyEmployerYear = {
  readonly employerId: string; // the source's stable employer or client id
  readonly employerNameAsFiled: string;
  readonly year: number;
  readonly compensationCents: number | null;
  readonly expensesCents: number | null;
  readonly sourceUrl: string; // https; the employer's or report's public page
};

export type LobbyBenefitKind = 'employment' | 'entertainment' | 'gift' | 'travel' | 'other';

export type LobbyOfficialRecord = {
  readonly recordId: string; // the source's row id, latest amendment only
  readonly kind: 'official_employment' | 'official_benefit';
  readonly employerId: string;
  readonly employerNameAsFiled: string;
  readonly officialNameAsFiled: string; // memory only (R3); never written to an output
  readonly roleText: string | null; // verbatim, at most 200 characters
  readonly year: number;
  readonly amountText: string | null; // verbatim, at most 300 characters
  readonly benefitKind: LobbyBenefitKind;
  readonly sourceUrl: string;
};

export type LobbyCrossCheck = {
  readonly employerId: string;
  readonly year: number;
  readonly totalCents: number;
};

export type LobbyDroppedCount = { readonly reason: string; readonly count: number };

export type LobbyAdapterReport = {
  readonly datasets: StageResult['datasets'];
  readonly rowsRead: number;
  readonly requests: number;
  readonly rowsDropped: readonly LobbyDroppedCount[];
};

export interface StateLobbyingAdapter {
  readonly id: string; // '<st>-lobby', e.g. 'wa-pdc-lobby'
  readonly state: StateCode;
  readonly datasets: readonly string[]; // data/sources.yaml ids
  /** The dataset id each record kind's source key names (`lobby:<ST>:<dataset id>:<record id>`). */
  readonly keyDatasets: { readonly employerYears: string; readonly officialRecords: string };
  employerYears(ctx: RunContext, years: readonly number[]): AsyncIterable<LobbyEmployerYear>;
  officialRecords(ctx: RunContext, years: readonly number[]): AsyncIterable<LobbyOfficialRecord>;
  /** A second source of the same totals (D-944). */
  crossCheck?(ctx: RunContext, years: readonly number[]): AsyncIterable<LobbyCrossCheck>;
  /**
   * D-945: true when any dataset's edition, or the text_sha256 of the agency's download page,
   * differs from pipeline-state/funding/lobbying-editions.json, or the state has no entry there.
   */
  changed(ctx: RunContext): Promise<boolean>;
  report(): LobbyAdapterReport;
}

export type StateLobbyingAdapterEntry = {
  readonly id: string;
  readonly state: StateCode;
  create(): StateLobbyingAdapter;
};

/** A dataset the adapter could not read whole: the state keeps its last good output. */
export class LobbyDatasetError extends Error {
  override readonly name = 'LobbyDatasetError';
  readonly dataset: string;
  readonly reason: string;

  constructor(dataset: string, reason: string) {
    super(`dataset ${dataset} failed: ${reason}`);
    this.dataset = dataset;
    this.reason = reason;
  }
}
