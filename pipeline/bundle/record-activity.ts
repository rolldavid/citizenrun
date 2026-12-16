// The body-level record count of B-offices (D-948): for each office whose body has a
// `record_bodies` row in the newest records outputs, the distinct roll calls of the last
// RECORD_ACTIVITY_DAYS days on measures with a non-withdrawn label of an issue the office has a
// power for. The same number for every seat of a body. It reads no member, vote, option,
// direction or party: its inputs carry none.
import { RECORD_ACTIVITY_DAYS } from '@citizenrun/shared';
import type { BOffice, BOfficePower } from '@citizenrun/shared';

/** Written in every build (D-943). */
export const RECORD_ACTIVITY_ON: boolean = true; // D-943

/** An office, the body its seats sit in (null when none) and the issues its powers move. */
export type RecordActivityOffice = {
  readonly slug: string;
  readonly bodyKey: string | null;
  readonly issueIds: readonly string[];
};

/** One roll call of a body: its date and the measure it was on. */
export type RecordActivityRollCall = {
  readonly bodyKey: string;
  readonly date: string;
  readonly measureKey: string;
};

/** One issue label of a measure; a withdrawn label ties the measure to nothing. */
export type RecordActivityLabel = {
  readonly measureKey: string;
  readonly issueId: string;
  readonly withdrawn: boolean;
};

export type RecordActivityInput = {
  readonly offices: readonly RecordActivityOffice[];
  /** One entry per roll call. */
  readonly rollCalls: readonly RecordActivityRollCall[];
  readonly labels: readonly RecordActivityLabel[];
  /** The build's date, `YYYY-MM-DD` in UTC. */
  readonly today: string;
};

const DAY_MS = 86_400_000;

/** The first date of the window that ends on `today`: RECORD_ACTIVITY_DAYS days before it. */
export function windowStart(today: string): string {
  return new Date(Date.parse(`${today}T00:00:00.000Z`) - RECORD_ACTIVITY_DAYS * DAY_MS)
    .toISOString()
    .slice(0, 10);
}

/**
 * The count of each office whose body is known, by slug; an office with no body is left out (its
 * count is not known). A roll call counts once for an office however many of its issues the
 * measure's labels name, and only when dated from `windowStart(today)` to `today`.
 */
export function recordActivity(input: RecordActivityInput): Map<string, number> {
  const from = windowStart(input.today);
  const issuesOf = new Map<string, Set<string>>();
  for (const label of input.labels) {
    if (label.withdrawn) continue;
    const issues = issuesOf.get(label.measureKey) ?? new Set<string>();
    issues.add(label.issueId);
    issuesOf.set(label.measureKey, issues);
  }
  const callsOf = new Map<string, RecordActivityRollCall[]>();
  for (const call of input.rollCalls) {
    if (call.date < from || call.date > input.today) continue;
    const calls = callsOf.get(call.bodyKey) ?? [];
    calls.push(call);
    callsOf.set(call.bodyKey, calls);
  }
  const out = new Map<string, number>();
  for (const office of input.offices) {
    if (office.bodyKey === null) continue;
    const issueIds = new Set(office.issueIds);
    let count = 0;
    for (const call of callsOf.get(office.bodyKey) ?? []) {
      const issues = issuesOf.get(call.measureKey);
      if (issues !== undefined && [...issues].some((issue) => issueIds.has(issue))) {
        count += 1;
      }
    }
    out.set(office.slug, count);
  }
  return out;
}

/** What the count reads of a `record_bodies` row: which offices sit in the body (PC12A-10). */
export type RecordBodyRef = {
  readonly source_key: string;
  readonly state: string | null;
  readonly office_type_ids: readonly string[];
  readonly jurisdiction_key: string | null;
  readonly sort: number;
};

/** The records the count reads, from every scope's newest complete records output. */
export type RecordActivityRecords = {
  readonly today: string;
  readonly bodies: readonly RecordBodyRef[];
  readonly rollCalls: readonly RecordActivityRollCall[];
  readonly labels: readonly RecordActivityLabel[];
};

/** A power and the issues it moves (data/powers.yaml). */
export type PowerIssues = { readonly id: string; readonly issues: readonly string[] };

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

/**
 * The body an office of `state` sits in, by the office rule of T-record_bodies (PC12A-10): its
 * office type is one of the body's, and the body's state and jurisdiction, where set, are the
 * office's. Of several, the first by `sort`, then key; null when none.
 */
export function bodyOfOffice(
  office: Pick<BOffice, 'office_type_id' | 'jurisdiction_key'>,
  state: string,
  bodies: readonly RecordBodyRef[],
): string | null {
  const found = bodies
    .filter(
      (body) =>
        body.office_type_ids.includes(office.office_type_id) &&
        (body.state === null || body.state === state) &&
        (body.jurisdiction_key === null || body.jurisdiction_key === office.jurisdiction_key),
    )
    .sort((a, b) => a.sort - b.sort || byteOrder(a.source_key, b.source_key));
  return found[0]?.source_key ?? null;
}

/**
 * The offices of one state with `record_activity` set where the office sits in a body; the
 * others are returned as they were. `powers` are the office powers of the state's rows.
 */
export function withRecordActivity(
  offices: readonly BOffice[],
  officePowers: readonly Pick<BOfficePower, 'office_key' | 'power_id'>[],
  state: string,
  records: RecordActivityRecords,
  powers: readonly PowerIssues[],
): BOffice[] {
  const issuesOfPower = new Map(powers.map((power) => [power.id, power.issues]));
  const issuesOfOffice = new Map<string, Set<string>>();
  for (const row of officePowers) {
    const issues = issuesOfOffice.get(row.office_key) ?? new Set<string>();
    for (const issue of issuesOfPower.get(row.power_id) ?? []) issues.add(issue);
    issuesOfOffice.set(row.office_key, issues);
  }
  const bodiesOfType = new Map<string, RecordBodyRef[]>();
  for (const body of records.bodies) {
    for (const type of body.office_type_ids) {
      bodiesOfType.set(type, [...(bodiesOfType.get(type) ?? []), body]);
    }
  }
  const counts = recordActivity({
    offices: offices.map((office) => ({
      slug: office.slug,
      bodyKey: bodyOfOffice(office, state, bodiesOfType.get(office.office_type_id) ?? []),
      issueIds: [...(issuesOfOffice.get(office.slug) ?? [])],
    })),
    rollCalls: records.rollCalls,
    labels: records.labels,
    today: records.today,
  });
  return offices.map((office) => {
    const count = counts.get(office.slug);
    return count === undefined ? office : { ...office, record_activity: count };
  });
}
