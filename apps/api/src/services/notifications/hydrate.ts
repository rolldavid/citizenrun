import {
  AccountNoticeTargetSchema,
  DeadlineChangedTargetSchema,
  DeadlineReminderTargetSchema,
  PublicDeclarationTargetSchema,
} from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import type { ActivityOfficeRef, Logger, NotificationView, UserSummary } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { MediaBucket } from '../../lib/media.ts';
import { loadUserSummaries } from '../users/user-summary.ts';
import { dayFloors } from './groups.ts';
import type { GroupDescriptor } from './groups.ts';

// L-notification-groups step 5 and E-NOTIF-01 step 2: one NotificationView per group, with a fixed
// number of statements for the whole set (00 section 6.10). The deadline dates come from the stored
// target, never from `elections`; only the office's time zone is read now.

const ACTORS_SHOWN = 3;

type HeadDbRow = {
  id: string;
  type: string;
  actorId: string | null;
  target: unknown;
  pinned: boolean;
  createdAt: Date;
};

type ActorDbRow = { gk: string; lo: string; actorId: string; lastId: string };

type OfficeDbRow = {
  id: string;
  slug: string;
  title: string;
  officeTypeId: string;
  retiredAt: Date | null;
  jurisdictionName: string;
  timezone: string | null;
};

type DeclarationDbRow = {
  id: string;
  isPublic: boolean;
  endedAt: Date | null;
  hiddenAt: Date | null;
};

/** What hydration needs besides the database: the avatar bucket and clock, and the logger. */
export type HydrateContext = { media: MediaBucket; now: Date; logger: Logger };

function groupId(groupKey: string, lo: string): string {
  return `${groupKey}|${lo}`;
}

function officeRefOf(office: OfficeDbRow): ActivityOfficeRef {
  return {
    id: office.id,
    slug: office.slug,
    title: office.title,
    jurisdictionName: office.jurisdictionName,
    officeTypeId: office.officeTypeId,
  };
}

/** The target's `office_id` when the type's stored target names an office. */
function officeIdOf(type: string, target: unknown): string | null {
  switch (type) {
    case 'public_declaration': {
      const parsed = PublicDeclarationTargetSchema.safeParse(target);
      return parsed.success ? parsed.data.office_id : null;
    }
    case 'deadline_reminder': {
      const parsed = DeadlineReminderTargetSchema.safeParse(target);
      return parsed.success ? parsed.data.office_id : null;
    }
    case 'deadline_changed': {
      const parsed = DeadlineChangedTargetSchema.safeParse(target);
      return parsed.success ? parsed.data.office_id : null;
    }
    default:
      return null;
  }
}

async function readHeads(db: Db | Tx, heads: readonly string[]): Promise<Map<string, HeadDbRow>> {
  // index: notifications_pkey
  const rows = await db.execute<HeadDbRow>(
    sql`select id, type, actor_id as "actorId", target, pinned, created_at as "createdAt"
        from notifications where id = any(${sql.param(heads)}::uuid[])`,
    'objects',
  );
  return new Map(rows.map((row) => [row.id, { ...row, createdAt: new Date(row.createdAt) }]));
}

/** Each group's active actors, newest first, keyed by group. */
async function readActors(
  db: Db | Tx,
  viewerId: string,
  groups: readonly GroupDescriptor[],
): Promise<Map<string, string[]>> {
  const bounds = groups.map((group) => dayFloors(group.day));
  // index: notifications_user
  const rows = await db.execute<ActorDbRow>(
    sql`with g(gk, lo, hi) as (
          select * from unnest(${sql.param(groups.map((group) => group.groupKey))}::text[],
                               ${sql.param(bounds.map((bound) => bound.lo))}::uuid[],
                               ${sql.param(bounds.map((bound) => bound.hi))}::uuid[])
        )
        select g.gk, g.lo::text as lo, n.actor_id as "actorId",
               max(n.id::text collate "C") as "lastId"
        from g
        join notifications n on n.user_id = ${viewerId}::uuid
                            and coalesce(n.group_key, 'id:' || n.id::text) = g.gk
                            and n.id >= g.lo and n.id < g.hi
        join users au on au.id = n.actor_id and au.status = 'active'
        group by g.gk, g.lo, n.actor_id`,
    'objects',
  );
  const sorted = [...rows].sort((a, b) => (a.lastId < b.lastId ? 1 : a.lastId > b.lastId ? -1 : 0));
  const actors = new Map<string, string[]>();
  for (const row of sorted) {
    const key = groupId(row.gk, row.lo);
    const list = actors.get(key) ?? [];
    list.push(row.actorId);
    actors.set(key, list);
  }
  return actors;
}

async function readOffices(db: Db | Tx, ids: readonly string[]): Promise<Map<string, OfficeDbRow>> {
  if (ids.length === 0) {
    return new Map();
  }
  // index: offices_pkey; jurisdictions_pkey
  const rows = await db.execute<OfficeDbRow>(
    sql`select o.id, o.slug, o.title, o.office_type_id as "officeTypeId",
               o.retired_at as "retiredAt", j.name as "jurisdictionName", j.timezone
        from offices o join jurisdictions j on j.id = o.jurisdiction_id
        where o.id = any(${sql.param([...new Set(ids)])}::uuid[])`,
    'objects',
  );
  return new Map(rows.map((row) => [row.id, row]));
}

async function readDeclarations(
  db: Db | Tx,
  ids: readonly string[],
): Promise<Map<string, DeclarationDbRow>> {
  if (ids.length === 0) {
    return new Map();
  }
  // index: declarations_pkey
  const rows = await db.execute<DeclarationDbRow>(
    sql`select id, is_public as "isPublic", ended_at as "endedAt", hidden_at as "hiddenAt"
        from declarations where id = any(${sql.param([...new Set(ids)])}::uuid[])`,
    'objects',
  );
  return new Map(rows.map((row) => [row.id, row]));
}

/**
 * NotificationView for each group, in the given order; a group whose target fails its test is left
 * out. Five queries for the whole set, whatever its size.
 */
export async function hydrateGroups(
  db: Db | Tx,
  viewerId: string,
  groups: readonly GroupDescriptor[],
  ctx: HydrateContext,
): Promise<NotificationView[]> {
  if (groups.length === 0) {
    return [];
  }
  const [heads, actorsByGroup] = await Promise.all([
    readHeads(
      db,
      groups.map((group) => group.headId),
    ),
    readActors(db, viewerId, groups),
  ]);
  const officeIds: string[] = [];
  const declarationIds: string[] = [];
  for (const head of heads.values()) {
    const officeId = officeIdOf(head.type, head.target);
    if (officeId !== null) {
      officeIds.push(officeId);
    }
    if (head.type === 'public_declaration') {
      const parsed = PublicDeclarationTargetSchema.safeParse(head.target);
      if (parsed.success) {
        declarationIds.push(parsed.data.id);
      }
    }
  }
  const actorIds = [...actorsByGroup.values()].flatMap((ids) => ids.slice(0, ACTORS_SHOWN));
  const [offices, declarations, users] = await Promise.all([
    readOffices(db, officeIds),
    readDeclarations(db, declarationIds),
    loadUserSummaries(db, viewerId, actorIds, { media: ctx.media, now: ctx.now }),
  ]);

  const liveOffice = (id: string): OfficeDbRow | null => {
    const office = offices.get(id);
    return office === undefined || office.retiredAt !== null ? null : office;
  };

  const views: NotificationView[] = [];
  for (const group of groups) {
    const head = heads.get(group.headId);
    if (head === undefined) {
      continue;
    }
    const actorIdsOfGroup =
      actorsByGroup.get(groupId(group.groupKey, dayFloors(group.day).lo)) ?? [];
    const actors = actorIdsOfGroup.slice(0, ACTORS_SHOWN).flatMap((id): UserSummary[] => {
      const summary = users.get(id);
      return summary === undefined ? [] : [summary];
    });
    const common = {
      id: head.id,
      createdAt: head.createdAt.toISOString(),
      read: group.read,
      pinned: head.pinned,
      count: group.count,
      actors,
      actorCount: actorIdsOfGroup.length,
    };
    const invalid = (): void => {
      ctx.logger.warn('notifications.target_invalid');
    };
    switch (head.type) {
      case 'public_declaration': {
        const parsed = PublicDeclarationTargetSchema.safeParse(head.target);
        if (!parsed.success) {
          invalid();
          break;
        }
        const office = liveOffice(parsed.data.office_id);
        const declaration = declarations.get(parsed.data.id);
        if (
          office === null ||
          declaration === undefined ||
          !declaration.isPublic ||
          declaration.endedAt !== null ||
          declaration.hiddenAt !== null
        ) {
          break;
        }
        views.push({
          ...common,
          type: 'public_declaration',
          office: officeRefOf(office),
          declarationId: parsed.data.id,
        });
        break;
      }
      case 'deadline_reminder': {
        const parsed = DeadlineReminderTargetSchema.safeParse(head.target);
        if (!parsed.success) {
          invalid();
          break;
        }
        const office = liveOffice(parsed.data.office_id);
        if (office === null) {
          break;
        }
        views.push({
          ...common,
          type: 'deadline_reminder',
          office: officeRefOf(office),
          electionId: parsed.data.id,
          declarationId: parsed.data.declaration_id,
          days: parsed.data.days,
          closesOn: parsed.data.closes_on,
          closesTime: parsed.data.closes_time,
          timezone: office.timezone,
        });
        break;
      }
      case 'deadline_changed': {
        const parsed = DeadlineChangedTargetSchema.safeParse(head.target);
        if (!parsed.success) {
          invalid();
          break;
        }
        const office = liveOffice(parsed.data.office_id);
        if (office === null) {
          break;
        }
        views.push({
          ...common,
          type: 'deadline_changed',
          office: officeRefOf(office),
          electionId: parsed.data.type === 'office' ? null : parsed.data.id,
          declarationId: parsed.data.declaration_id,
          changedFields: parsed.data.fields,
        });
        break;
      }
      case 'account_notice': {
        const parsed = AccountNoticeTargetSchema.safeParse(head.target);
        if (!parsed.success) {
          invalid();
          break;
        }
        views.push({
          ...common,
          type: 'account_notice',
          notice: parsed.data.notice,
          subjectType: parsed.data.subject_type,
          subjectId: parsed.data.subject_id,
        });
        break;
      }
      default:
        // No producer writes another type before its milestone, which adds its hydration.
        ctx.logger.warn('notifications.type_not_built', { type: head.type });
    }
  }
  return views;
}
