// The reproducible queue of local cycle gaps: the by-district seats of local offices that have a
// schedule yet no election in a projection of stage 4, because no cited cycle row names them or
// their row is not grounded. An office on its unit's own district is left out: the cited cycle
// rows exist for seats staggered by district. Grouped by unit and office type, county bodies first, then by population, each marked
// ready or blocked with the recorded reason, retry trigger and next owner.
import { IsoDateSchema, RefIdSchema, SourceKeySchema, StateCodeSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { localCycleKey, seatKeyOf } from '../../../stages/expand/local-cycles.ts';
import type { LocalCycleChecksFile, LocalCycleRow } from '../../../stages/expand/local-cycles.ts';
import type { OfficeRefRow } from '../../../stages/shared/office-ref.ts';
import { RESPONSIBLE_ROLES } from '../discovery/schema.ts';
import type { ResponsibleRole } from '../discovery/schema.ts';
import type { Projection } from './replay.ts';

/** Why a source could not be read: a challenge page, a refusal, a maintenance page, or terms. */
export const BLOCK_REASONS = ['challenge', 'refused', 'maintenance', 'terms'] as const;

export const BlockedSourceSchema = z.strictObject({
  state: StateCodeSchema,
  unit_key: SourceKeySchema,
  office_type_id: RefIdSchema,
  host: z.string().regex(/^[a-z0-9.-]+$/),
  reason: z.enum(BLOCK_REASONS),
  observed_on: IsoDateSchema,
  /** What has to happen before the source is tried again. */
  retry_trigger: z.string().min(1).max(300),
  next_owner: z.enum(RESPONSIBLE_ROLES),
});
export type BlockedSource = z.infer<typeof BlockedSourceSchema>;

export const BlockedFileSchema = z.strictObject({
  schema_version: z.literal(1),
  sources: z.array(BlockedSourceSchema).max(2000),
});

/** The local kinds, in the order the queue ranks them. */
const KIND_ORDER = ['county', 'city', 'township', 'school_district', 'special_district'] as const;

/** Grounding reasons that mean the page could not be read, not that the quote is wrong. */
const REFUSALS: ReadonlySet<string> = new Set(['challenge', 'refused', 'fetch_error']);

export type GapSeat = {
  /** The seat's kebab label. */
  readonly seat: string;
  readonly gap: 'no_row' | 'row_ungrounded';
  /** For an ungrounded row, its grounding mark's reason, or `never_checked`. */
  readonly reason: string | null;
  readonly office: string;
};

export type QueueRow = {
  readonly rank: number;
  readonly state: string;
  readonly unit_key: string;
  readonly office_type_id: string;
  readonly jurisdiction_kind: string;
  /** The largest population among the group's offices; null when none is known. */
  readonly population: number | null;
  readonly seats: readonly GapSeat[];
  readonly status: 'ready' | 'blocked';
  readonly blocker: {
    readonly host: string | null;
    readonly reason: string;
    readonly observed_on: string | null;
    readonly retry_trigger: string;
    readonly next_owner: ResponsibleRole;
  } | null;
};

function kindRank(kind: string): number {
  const i = (KIND_ORDER as readonly string[]).indexOf(kind);
  return i === -1 ? KIND_ORDER.length : i;
}

function byCodeUnit(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * The gap queue of one projection: `refs` and `rows` are the same state's office references and
 * cited cycle rows, `checks` its grounding marks and `projection` stage 4's projection of them.
 */
export function gapQueue(input: {
  readonly state: string;
  readonly refs: readonly OfficeRefRow[];
  readonly rows: readonly LocalCycleRow[];
  readonly checks: LocalCycleChecksFile | null;
  readonly projection: Projection;
  readonly blocked: readonly BlockedSource[];
}): QueueRow[] {
  const rowsByKey = new Map(input.rows.map((row) => [localCycleKey(row), row]));
  const groups = new Map<
    string,
    { ref: OfficeRefRow; seats: GapSeat[]; population: number | null }
  >();
  const seen = new Set<string>();
  for (const ref of input.refs) {
    if (
      seen.has(ref.slug) ||
      ref.schedule === null ||
      kindRank(ref.jurisdiction_kind) === KIND_ORDER.length ||
      (input.projection.elections.get(ref.slug) ?? []).length > 0
    ) {
      continue;
    }
    seen.add(ref.slug);
    const seat = seatKeyOf(ref);
    if (seat === null) {
      continue;
    }
    const key = [ref.jurisdiction_key, ref.office_type_id, seat].join('|');
    const row = rowsByKey.get(key);
    let gap: GapSeat;
    if (row === undefined) {
      gap = { seat, gap: 'no_row', reason: null, office: ref.slug };
    } else {
      const mark = input.checks?.rows[key];
      gap = {
        seat,
        gap: 'row_ungrounded',
        reason:
          mark === undefined || mark.source_url !== row.source_url ? 'never_checked' : mark.reason,
        office: ref.slug,
      };
    }
    const groupKey = `${ref.jurisdiction_key}|${ref.office_type_id}`;
    const group = groups.get(groupKey) ?? { ref, seats: [], population: null };
    group.seats.push(gap);
    if (
      ref.population !== null &&
      (group.population === null || ref.population > group.population)
    ) {
      group.population = ref.population;
    }
    groups.set(groupKey, group);
  }
  const blocked = new Map(
    input.blocked
      .filter((source) => source.state === input.state)
      .map((source) => [`${source.unit_key}|${source.office_type_id}`, source]),
  );
  const out = [...groups.entries()].map(([groupKey, group]) => {
    const seats = [...group.seats].sort((a, b) => byCodeUnit(a.seat, b.seat));
    const recorded = blocked.get(groupKey);
    let blocker: QueueRow['blocker'] = null;
    if (recorded !== undefined) {
      blocker = {
        host: recorded.host,
        reason: recorded.reason,
        observed_on: recorded.observed_on,
        retry_trigger: recorded.retry_trigger,
        next_owner: recorded.next_owner,
      };
    } else if (
      seats.every((seat) => seat.gap === 'row_ungrounded' && REFUSALS.has(seat.reason ?? ''))
    ) {
      const row = rowsByKey.get(
        [group.ref.jurisdiction_key, group.ref.office_type_id, seats[0]?.seat ?? ''].join('|'),
      );
      blocker = {
        host: row === undefined ? null : hostOf(row.source_url),
        reason: seats[0]?.reason ?? 'refused',
        observed_on: null,
        retry_trigger: 'the page is saved by hand and the grounding reads the save',
        next_owner: 'owner_queue',
      };
    }
    return {
      state: input.state,
      unit_key: group.ref.jurisdiction_key,
      office_type_id: group.ref.office_type_id,
      jurisdiction_kind: group.ref.jurisdiction_kind,
      population: group.population,
      seats,
      status: blocker === null ? ('ready' as const) : ('blocked' as const),
      blocker,
    };
  });
  out.sort(
    (a, b) =>
      kindRank(a.jurisdiction_kind) - kindRank(b.jurisdiction_kind) ||
      (b.population ?? -1) - (a.population ?? -1) ||
      byCodeUnit(a.unit_key, b.unit_key) ||
      byCodeUnit(a.office_type_id, b.office_type_id),
  );
  return out.map((row, i) => ({ rank: i + 1, ...row }));
}
