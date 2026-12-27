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
}): OverfullRosterHold {
  const sourceKinds = [...new Set(input.sourceKinds)].sort();
  const line = `overfull_roster_hold office=${input.officeKey} seats=${String(input.seats)} listed=${String(input.listedCount)} held=${String(input.heldCount)} stage=${input.stage} sources=${sourceKinds.join(',')}`;
  return {
    officeKey: input.officeKey,
    seats: input.seats,
    listedCount: input.listedCount,
    heldCount: input.heldCount,
    stage: input.stage,
    sourceKinds,
    line,
  };
}
