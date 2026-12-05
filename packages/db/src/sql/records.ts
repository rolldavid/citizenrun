import { overrideValueFromStored } from '@citizenrun/shared/record';
import type { OverrideValue } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';

// The holds and overrides in force, read on every request through their one-target indexes and
// never cached (PC12C-01).

export type TargetRef = { targetType: string; targetKey: string };

export type ActiveHoldRow = {
  id: string;
  targetType: string;
  targetKey: string;
  targetId: string | null;
  personId: string | null;
  placedBy: 'report' | 'admin' | 'split';
  placedByUser: string | null;
  reportId: string | null;
  createdAt: Date;
};

export type ActiveOverrideRow = {
  id: string;
  targetType: string;
  targetKey: string;
  targetId: string | null;
  personId: string | null;
  value: OverrideValue;
  sourceUrl: string | null;
  reportId: string | null;
  createdBy: string | null;
  exportedAt: Date | null;
  createdAt: Date;
};

type HoldDbRow = {
  id: string;
  target_type: string;
  target_key: string;
  target_id: string | null;
  person_id: string | null;
  placed_by: 'report' | 'admin' | 'split';
  placed_by_user: string | null;
  report_id: string | null;
  created_at: Date | string;
};

type OverrideDbRow = {
  id: string;
  target_type: string;
  target_key: string;
  target_id: string | null;
  person_id: string | null;
  value: unknown;
  source_url: string | null;
  report_id: string | null;
  created_by: string | null;
  exported_at: Date | string | null;
  created_at: Date | string;
};

function instant(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

function targetArrays(targets: readonly TargetRef[]): { types: string[]; keys: string[] } {
  return {
    types: targets.map((target) => target.targetType),
    keys: targets.map((target) => target.targetKey),
  };
}

/** The active holds on any of `targets`; no statement for an empty list. */
export async function activeHoldsFor(
  db: Db | Tx,
  targets: readonly TargetRef[],
): Promise<ActiveHoldRow[]> {
  if (targets.length === 0) {
    return [];
  }
  const { types, keys } = targetArrays(targets);
  // index: record_holds_one_target
  const rows = await db.execute<HoldDbRow>(
    sql`select id, target_type, target_key, target_id, person_id, placed_by, placed_by_user,
               report_id, created_at
        from record_holds
        where status = 'active'
          and (target_type, target_key) in (
            select t, k from unnest(${sql.param(types)}::text[], ${sql.param(keys)}::text[]) as u(t, k))`,
    'objects',
  );
  return rows.map((row) => ({
    id: row.id,
    targetType: row.target_type,
    targetKey: row.target_key,
    targetId: row.target_id,
    personId: row.person_id,
    placedBy: row.placed_by,
    placedByUser: row.placed_by_user,
    reportId: row.report_id,
    createdAt: instant(row.created_at),
  }));
}

/** The active overrides on any of `targets`, each value in its wire form; no statement for an empty list. */
export async function activeOverridesFor(
  db: Db | Tx,
  targets: readonly TargetRef[],
): Promise<ActiveOverrideRow[]> {
  if (targets.length === 0) {
    return [];
  }
  const { types, keys } = targetArrays(targets);
  // index: record_overrides_one_target
  const rows = await db.execute<OverrideDbRow>(
    sql`select id, target_type, target_key, target_id, person_id, value, source_url, report_id,
               created_by, exported_at, created_at
        from record_overrides
        where status = 'active'
          and (target_type, target_key) in (
            select t, k from unnest(${sql.param(types)}::text[], ${sql.param(keys)}::text[]) as u(t, k))`,
    'objects',
  );
  return rows.map((row) => ({
    id: row.id,
    targetType: row.target_type,
    targetKey: row.target_key,
    targetId: row.target_id,
    personId: row.person_id,
    value: overrideValueFromStored(row.value),
    sourceUrl: row.source_url,
    reportId: row.report_id,
    createdBy: row.created_by,
    exportedAt: row.exported_at === null ? null : instant(row.exported_at),
    createdAt: instant(row.created_at),
  }));
}

/** The active hold on one target, or null. */
export async function activeHoldOn(db: Db | Tx, target: TargetRef): Promise<ActiveHoldRow | null> {
  const [hold] = await activeHoldsFor(db, [target]);
  return hold ?? null;
}
