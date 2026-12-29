// Structured hold diagnostic for overfull local rosters (where a list page or directory reports
// more distinct names than an office's modeled seat count). Keeps every name on hold without
// truncating or discarding the list, and emits one zero-PII diagnostic line per overfull office.

export type OverfullRosterStage = 'roster_page' | 'roster_merge';

export type OverfullRosterHold = {
  readonly officeKey: string;
  readonly seats: number;
  readonly listedCount: number;
  readonly heldCount: number;
  readonly stage: OverfullRosterStage;
  readonly sourceKinds: readonly string[];
  /** Optional machine-readable hold cause (e.g. `party_precinct_over_limit`). */
  readonly cause?: string;
  /** Optional zero-PII diagnostic detail (numeric counts/limits only). */
  readonly detail?: string;
  /** Single zero-PII diagnostic line summarizing the overfull hold for this office. */
  readonly line: string;
};

export function buildOverfullRosterHold(input: {
  readonly officeKey: string;
  readonly seats: number;
  readonly listedCount: number;
  readonly heldCount: number;
  readonly stage: OverfullRosterStage;
  readonly sourceKinds: readonly string[];
  readonly cause?: string;
  readonly detail?: string;
}): OverfullRosterHold {
  const sourceKinds = [...new Set(input.sourceKinds)].sort();
  const baseLine = `overfull_roster_hold office=${input.officeKey} seats=${String(input.seats)} listed=${String(input.listedCount)} held=${String(input.heldCount)} stage=${input.stage} sources=${sourceKinds.join(',')}`;
  const causePart = input.cause !== undefined ? ` cause=${input.cause}` : '';
  const detailPart = input.detail !== undefined ? ` ${input.detail}` : '';
  const line = `${baseLine}${causePart}${detailPart}`;
  return {
    officeKey: input.officeKey,
    seats: input.seats,
    listedCount: input.listedCount,
    heldCount: input.heldCount,
    stage: input.stage,
    sourceKinds,
    ...(input.cause !== undefined ? { cause: input.cause } : {}),
    ...(input.detail !== undefined ? { detail: input.detail } : {}),
    line,
  };
}
