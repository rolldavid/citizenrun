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

const LOG_OFFICE_PART_LIMIT = 36;

/**
 * Splits an office slug into hyphen-bounded parts of at most 36 characters so the structured
 * logger's 40-character opaque-token mask never hides long office identifiers. Concatenating the
 * returned parts recovers `officeKey` losslessly.
 */
export function splitLogOfficeSlug(officeKey: string): readonly string[] {
  if (officeKey.length <= LOG_OFFICE_PART_LIMIT) return [officeKey];
  const parts: string[] = [];
  let rest = officeKey;
  while (rest.length > LOG_OFFICE_PART_LIMIT) {
    let cut = rest.lastIndexOf('-', LOG_OFFICE_PART_LIMIT);
    if (cut <= 0) cut = LOG_OFFICE_PART_LIMIT;
    parts.push(rest.slice(0, cut));
    rest = rest.slice(cut);
  }
  if (rest !== '') parts.push(rest);
  return parts;
}

/**
 * Builds structured log fields for `local.overfull_roster_hold` with long office slugs split into
 * short parts so log redaction never replaces the office identifier with `[opaque]`.
 */
export function overfullRosterHoldLogFields(
  state: string,
  hold: OverfullRosterHold,
): {
  readonly state: string;
  readonly office: string;
  readonly office_parts: readonly string[];
  readonly seats: number;
  readonly listed: number;
  readonly held: number;
  readonly stage: OverfullRosterStage;
  readonly sources: readonly string[];
  readonly line: string;
} {
  const officeParts = splitLogOfficeSlug(hold.officeKey);
  const safeOffice = officeParts.join(' ');
  const line = `overfull_roster_hold office=${safeOffice} seats=${String(hold.seats)} listed=${String(hold.listedCount)} held=${String(hold.heldCount)} stage=${hold.stage} sources=${hold.sourceKinds.join(',')}`;
  return {
    state,
    office: safeOffice,
    office_parts: officeParts,
    seats: hold.seats,
    listed: hold.listedCount,
    held: hold.heldCount,
    stage: hold.stage,
    sources: hold.sourceKinds,
    line,
  };
}
