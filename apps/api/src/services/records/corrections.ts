import type { Db } from '@citizenrun/db';
import type { ActiveOverrideRow } from '@citizenrun/db/records';
import { LabelChangeReasonSchema } from '@citizenrun/shared';
import type { CorrectionsPage, ListCorrectionsQuery } from '@citizenrun/shared';
import { fundingShown, overrideValueFromStored } from '@citizenrun/shared/record';
import type { RecordContext } from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { decodeCursor, encodeCursor } from '../../lib/cursor.ts';
import { correctionItems } from './correction-items.ts';
import type { CorrectionSource, LabelChangeSource } from './correction-items.ts';

// E-REC-06: the public change log of the money feature, the logged label changes and the
// corrections in force, newest first. No reporter, note or requester is ever part of an item.

const FEDERAL = 'federal';

/** The keyset of the union: the item's date and id (E-REC-06). */
const CorrectionsCursorSchema = z.object({ d: z.iso.date(), i: z.uuid() });

type ItemDbRow = { kind: 'label_change' | 'correction'; id: string; d: string };

type LabelChangeDbRow = {
  id: string;
  subject_type: LabelChangeSource['subjectType'];
  entity_id: string;
  old_value: Record<string, unknown> | null;
  new_value: Record<string, unknown> | null;
  reason: string;
  changed_on: string;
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

/** The label changes of `ids`, keyed by id; no statement for an empty list. */
async function labelChangesOf(
  db: Db,
  ids: readonly string[],
): Promise<Map<string, LabelChangeSource>> {
  if (ids.length === 0) {
    return new Map();
  }
  // index: label_changes_pkey
  const rows = await db.execute<LabelChangeDbRow>(
    sql`select id, subject_type, entity_id, old_value, new_value, reason,
               changed_on::text as changed_on
        from label_changes
        where id = any(${sql.param([...ids])}::uuid[])`,
    'objects',
  );
  return new Map(
    rows.map((row): [string, LabelChangeSource] => [
      row.id,
      {
        kind: 'label_change',
        id: row.id,
        subjectType: row.subject_type,
        entityId: row.entity_id,
        oldValue: row.old_value,
        newValue: row.new_value,
        reason: LabelChangeReasonSchema.parse(row.reason),
        changedOn: row.changed_on,
      },
    ]),
  );
}

/** The overrides of `ids`, each value in its wire form, keyed by id; no statement for an empty list. */
async function overridesOf(db: Db, ids: readonly string[]): Promise<Map<string, CorrectionSource>> {
  if (ids.length === 0) {
    return new Map();
  }
  // index: record_overrides_pkey
  const rows = await db.execute<OverrideDbRow>(
    sql`select id, target_type, target_key, target_id, person_id, value, source_url, report_id,
               created_by, exported_at, created_at
        from record_overrides
        where id = any(${sql.param([...ids])}::uuid[])`,
    'objects',
  );
  return new Map(
    rows.map((row): [string, CorrectionSource] => {
      const override: ActiveOverrideRow = {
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
      };
      return [row.id, { kind: 'correction', row: override }];
    }),
  );
}

/** One page of the change log; `not_found` while Funding does not show (the route answers 404). */
export async function listCorrections(
  db: Db,
  ctx: RecordContext,
  query: ListCorrectionsQuery,
): Promise<CorrectionsPage | 'not_found'> {
  if (!fundingShown(ctx, FEDERAL)) {
    return 'not_found';
  }
  const after =
    query.cursor === undefined ? null : decodeCursor(CorrectionsCursorSchema, query.cursor);
  const targetType = query.targetType ?? null;
  // index: label_changes_recent, record_overrides_one_target
  const listed = await db.execute<ItemDbRow>(
    sql`with items as (
          select 'label_change' as kind, lc.id, lc.changed_on as d
          from label_changes lc
          where lc.bundle_kind = 'money'
            and lc.subject_type in ('entity_link', 'entity_platform', 'entity_display_name')
            and (${targetType}::text is null or lc.subject_type = ${targetType}::text)
          union all
          select 'correction', o.id, (o.created_at at time zone 'UTC')::date
          from record_overrides o
          where o.status = 'active'
            and o.target_type in ('money_row', 'entity_link', 'entity_platform', 'finance_link',
                                  'funding_none')
            and (${targetType}::text is null or o.target_type = ${targetType}::text)
        )
        select kind, id::text as id, d::text as d from items
        where ${after?.d ?? null}::date is null
           or (d, id) < (${after?.d ?? null}::date, ${after?.i ?? null}::uuid)
        order by d desc, id desc
        limit ${query.limit + 1}`,
    'objects',
  );
  const page = listed.slice(0, query.limit);
  const labelIds = page.filter((row) => row.kind === 'label_change').map((row) => row.id);
  const overrideIds = page.filter((row) => row.kind === 'correction').map((row) => row.id);
  const labels = await labelChangesOf(db, labelIds);
  const overrides = await overridesOf(db, overrideIds);
  const sources: Array<LabelChangeSource | CorrectionSource> = [];
  for (const row of page) {
    const source = row.kind === 'label_change' ? labels.get(row.id) : overrides.get(row.id);
    if (source !== undefined) {
      sources.push(source);
    }
  }
  const items = await correctionItems(db, ctx, sources);
  const last = page[page.length - 1];
  return {
    items,
    nextCursor:
      listed.length > query.limit && last !== undefined
        ? encodeCursor(CorrectionsCursorSchema, { d: last.d, i: last.id })
        : null,
  };
}
