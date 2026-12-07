import type { Db, Tx } from '@citizenrun/db';
import { activeOverridesFor } from '@citizenrun/db/records';
import type { ActiveOverrideRow } from '@citizenrun/db/records';
import { LabelChangeReasonSchema, MONEY_TARGET_TYPES } from '@citizenrun/shared';
import type { CorrectionItem, LabelChangeReason, MoneyTargetType } from '@citizenrun/shared';
import {
  correctionInForceLine,
  fundingShown,
  itemUrl,
  labelChangeLine,
} from '@citizenrun/shared/record';
import type { RecordContext } from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';

// The change-log items of the money feature: logged label changes and the corrections in force.
// Every subject is loaded in batched statements, never one per item; no reporter, note or
// requester is part of an item.

type LabelSubjectType = 'entity_link' | 'entity_platform' | 'entity_display_name';

export type LabelChangeSource = {
  kind: 'label_change';
  id: string;
  subjectType: LabelSubjectType;
  entityId: string;
  oldValue: Record<string, unknown> | null;
  newValue: Record<string, unknown> | null;
  reason: LabelChangeReason;
  changedOn: string;
};

export type CorrectionSource = { kind: 'correction'; row: ActiveOverrideRow };

type Subject = CorrectionItem['subject'];

type EntityRow = {
  id: string;
  source_key: string;
  fec_committee_id: string | null;
  display_name: string | null;
  name_as_filed: string;
  link_key: string | null;
};
type PersonRow = { id: string; source_key: string; name: string; slug: string };
type MoneyRowSubject = { row_key: string; entity_id: string; person_id: string | null };

const FEDERAL = 'federal';
const PERSON_TARGETS: ReadonlySet<string> = new Set(['money_row', 'finance_link', 'funding_none']);

/** The first person each money row reaches through its finance links, and its giving entity. */
async function moneyRowSubjects(
  tx: Db | Tx,
  rowKeys: readonly string[],
): Promise<Map<string, MoneyRowSubject>> {
  if (rowKeys.length === 0) {
    return new Map();
  }
  // index: money_receipts_source_key_key, finance_filer_links_committee, finance_filer_links_candidate
  const rows = await tx.execute<MoneyRowSubject>(
    sql`select distinct on (r.source_key) r.source_key as row_key, r.entity_id, p.id as person_id
        from money_receipts r
        left join finance_filer_links l
          on l.scope = r.scope and l.cycle = r.cycle
         and (l.fec_committee_id = r.recipient_committee_id
           or (r.candidate_id is not null and l.filer_kind = 'fec_candidate'
               and l.fec_candidate_id = r.candidate_id))
        left join people p on p.id = l.person_id
        where r.source_key = any(${sql.param([...rowKeys])}::text[])
        order by r.source_key, p.source_key nulls last`,
    'objects',
  );
  return new Map(rows.map((row) => [row.row_key, row]));
}

/** The entities named by id, by entity key, or as the giver of an entity link. */
async function entitiesOf(
  tx: Db | Tx,
  ids: readonly string[],
  keys: readonly string[],
  linkKeys: readonly string[],
): Promise<EntityRow[]> {
  if (ids.length === 0 && keys.length === 0 && linkKeys.length === 0) {
    return [];
  }
  // index: donor_entities_pkey, donor_entities_source_key_key, entity_links_source_key_key
  return tx.execute<EntityRow>(
    sql`select e.id, e.source_key, e.fec_committee_id, e.display_name, e.name_as_filed,
               null::text as link_key
        from donor_entities e
        where e.id = any(${sql.param([...ids])}::uuid[])
           or e.source_key = any(${sql.param([...keys])}::text[])
        union all
        select e.id, e.source_key, e.fec_committee_id, e.display_name, e.name_as_filed,
               l.source_key as link_key
        from entity_links l
        join donor_entities e on e.id = l.from_entity_id
        where l.source_key = any(${sql.param([...linkKeys])}::text[])`,
    'objects',
  );
}

async function peopleOf(tx: Db | Tx, ids: readonly string[]): Promise<Map<string, PersonRow>> {
  if (ids.length === 0) {
    return new Map();
  }
  // index: people_pkey
  const rows = await tx.execute<PersonRow>(
    sql`select id, source_key, name, slug from people
        where id = any(${sql.param([...ids])}::uuid[])`,
    'objects',
  );
  return new Map(rows.map((row) => [row.id, row]));
}

function committeeSubject(entity: EntityRow | undefined, href?: string): Subject | null {
  if (entity === undefined || entity.fec_committee_id === null) {
    return null;
  }
  return {
    kind: 'committee',
    key: entity.source_key,
    name: entity.display_name ?? entity.name_as_filed,
    href: href ?? `/committees/${entity.fec_committee_id}`,
  };
}

/** The item link of a target, or null when its key does not build one. */
function safeItemUrl(target: Parameters<typeof itemUrl>[0]): string | null {
  try {
    return itemUrl(target);
  } catch {
    return null;
  }
}

function isMoneyTarget(targetType: string): targetType is MoneyTargetType {
  return (MONEY_TARGET_TYPES as readonly string[]).includes(targetType);
}

function utcDate(at: Date): string {
  return at.toISOString().slice(0, 10);
}

/**
 * The change-log items of `sources`, in input order. An item whose subject is no longer stored is
 * left out, and so is every item while Funding does not show.
 */
export async function correctionItems(
  tx: Db | Tx,
  ctx: RecordContext,
  sources: ReadonlyArray<LabelChangeSource | CorrectionSource>,
): Promise<CorrectionItem[]> {
  if (sources.length === 0 || !fundingShown(ctx, FEDERAL)) {
    return [];
  }
  const corrections = sources.flatMap((source) =>
    source.kind === 'correction' ? [source.row] : [],
  );
  const rowSubjects = await moneyRowSubjects(
    tx,
    corrections
      .filter((row) => row.value.targetType === 'money_row' && row.personId === null)
      .map((row) => row.targetKey),
  );

  const entityIds = new Set<string>();
  const entityKeys = new Set<string>();
  const linkKeys = new Set<string>();
  const personIds = new Set<string>();
  for (const source of sources) {
    if (source.kind === 'label_change') {
      entityIds.add(source.entityId);
      continue;
    }
    const { row } = source;
    if (row.value.targetType === 'entity_link') {
      linkKeys.add(row.targetKey);
    } else if (row.value.targetType === 'entity_platform') {
      entityKeys.add(row.targetKey);
    } else if (row.personId !== null) {
      personIds.add(row.personId);
    } else {
      const subject = rowSubjects.get(row.targetKey);
      if (subject?.person_id != null) {
        personIds.add(subject.person_id);
      } else if (subject !== undefined) {
        entityIds.add(subject.entity_id);
      }
    }
  }

  const entities = await entitiesOf(tx, [...entityIds], [...entityKeys], [...linkKeys]);
  const people = await peopleOf(tx, [...personIds]);
  const byId = new Map<string, EntityRow>();
  const byKey = new Map<string, EntityRow>();
  const byLinkKey = new Map<string, EntityRow>();
  for (const entity of entities) {
    byId.set(entity.id, entity);
    byKey.set(entity.source_key, entity);
    if (entity.link_key !== null) {
      byLinkKey.set(entity.link_key, entity);
    }
  }

  const items: CorrectionItem[] = [];
  for (const source of sources) {
    if (source.kind === 'label_change') {
      const subject = committeeSubject(byId.get(source.entityId));
      if (subject !== null) {
        items.push({
          id: source.id,
          kind: 'label_change',
          date: source.changedOn,
          targetType: source.subjectType,
          subject,
          line: labelChangeLine(source),
        });
      }
      continue;
    }
    const { row } = source;
    const subject = correctionSubject(row, { rowSubjects, people, byId, byKey, byLinkKey });
    if (subject !== null) {
      const date = utcDate(row.createdAt);
      items.push({
        id: row.id,
        kind: 'correction',
        date,
        targetType: row.value.targetType,
        subject,
        line: correctionInForceLine(date),
      });
    }
  }
  return items;
}

function correctionSubject(
  row: ActiveOverrideRow,
  found: {
    rowSubjects: ReadonlyMap<string, MoneyRowSubject>;
    people: ReadonlyMap<string, PersonRow>;
    byId: ReadonlyMap<string, EntityRow>;
    byKey: ReadonlyMap<string, EntityRow>;
    byLinkKey: ReadonlyMap<string, EntityRow>;
  },
): Subject | null {
  const targetType = row.value.targetType;
  if (!isMoneyTarget(targetType)) {
    return null;
  }
  const target = { targetType, targetKey: row.targetKey };
  if (PERSON_TARGETS.has(targetType)) {
    const rowSubject = found.rowSubjects.get(row.targetKey);
    const personId = row.personId ?? rowSubject?.person_id ?? null;
    const person = personId === null ? undefined : found.people.get(personId);
    if (person !== undefined) {
      const href = safeItemUrl({ ...target, personSlug: person.slug, committeeFecId: null });
      return href === null
        ? null
        : { kind: 'person', key: person.source_key, name: person.name, href };
    }
    return targetType === 'money_row' && rowSubject !== undefined
      ? committeeSubject(found.byId.get(rowSubject.entity_id))
      : null;
  }
  const entity =
    targetType === 'entity_link'
      ? found.byLinkKey.get(row.targetKey)
      : found.byKey.get(row.targetKey);
  if (entity === undefined || entity.fec_committee_id === null) {
    return null;
  }
  const href = safeItemUrl({
    ...target,
    personSlug: null,
    committeeFecId: entity.fec_committee_id,
  });
  return href === null ? null : committeeSubject(entity, href);
}

type LabelChangeDbRow = {
  id: string;
  subject_type: LabelSubjectType;
  old_value: Record<string, unknown> | null;
  new_value: Record<string, unknown> | null;
  reason: string;
  changed_on: string;
};

/** A committee's change log: its money label changes and the corrections in force on it, newest first. */
export async function committeeCorrectionItems(
  tx: Db | Tx,
  ctx: RecordContext,
  entityId: string,
): Promise<CorrectionItem[]> {
  if (!fundingShown(ctx, FEDERAL)) {
    return [];
  }
  // index: label_changes_entity
  const changes = await tx.execute<LabelChangeDbRow>(
    sql`select id, subject_type, old_value, new_value, reason, changed_on::text as changed_on
        from label_changes
        where entity_id = ${entityId}::uuid and bundle_kind = 'money'
          and subject_type in ('entity_link', 'entity_platform', 'entity_display_name')
        order by changed_on desc, id desc`,
    'objects',
  );
  // index: donor_entities_pkey, entity_links_from
  const [entity] = await tx.execute<{ source_key: string; link_keys: string[] }>(
    sql`select e.source_key,
               coalesce(array_agg(l.source_key order by l.source_key)
                          filter (where l.source_key is not null), '{}') as link_keys
        from donor_entities e
        left join entity_links l on l.from_entity_id = e.id
        where e.id = ${entityId}::uuid
        group by e.source_key`,
    'objects',
  );
  const overrides =
    entity === undefined
      ? []
      : await activeOverridesFor(tx, [
          { targetType: 'entity_platform', targetKey: entity.source_key },
          ...entity.link_keys.map((key) => ({ targetType: 'entity_link', targetKey: key })),
        ]);
  const sources: Array<LabelChangeSource | CorrectionSource> = [
    ...changes.map((change): LabelChangeSource => ({
      kind: 'label_change',
      id: change.id,
      subjectType: change.subject_type,
      entityId,
      oldValue: change.old_value,
      newValue: change.new_value,
      reason: LabelChangeReasonSchema.parse(change.reason),
      changedOn: change.changed_on,
    })),
    ...overrides.map((row): CorrectionSource => ({ kind: 'correction', row })),
  ];
  const items = await correctionItems(tx, ctx, sources);
  return items.sort((a, b) =>
    a.date === b.date ? (a.id < b.id ? 1 : a.id > b.id ? -1 : 0) : a.date < b.date ? 1 : -1,
  );
}
