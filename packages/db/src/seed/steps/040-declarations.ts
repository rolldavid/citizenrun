import {
  GENERIC_RUN_PLAN_STEPS,
  FALLBACK_TIME_ZONE,
  PlanStateSchema,
  localDateTimeIn,
  nonpartisanTrackServesLine,
  partisanStepHolds,
} from '@citizenrun/shared';
import type { PlanState, RunPlanTemplateStep } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { Tx } from '../../client.ts';
import {
  accountNoticeRow,
  deadlineChangedRow,
  deadlineReminderRow,
  publicDeclarationRow,
} from '../../notifications/storage.ts';
import type { NotificationRowInput } from '../../notifications/storage.ts';
import { SEED_USER_IDS, seedId } from '../ids.ts';
import type { SeedUserKey } from '../ids.ts';
import type { SeedContext, SeedStep } from '../index.ts';

// Seed step 040-declarations (TEST-seed-declarations): users 01 to 10 run for their first
// followed office that Run accepts, users 01 to 04 in public; seed_user_02 opts in to reminder
// email; seed_user_01 gets one notification of each Run kind. Rows are written directly: no job
// is enqueued and no fan-out rule is replayed. Logs carry counts only, never a ballot line.

/** The users who declare. */
export const DECLARING_USERS = 10;
/** Users 01 to PUBLIC_USERS declare in public. */
export const PUBLIC_USERS = 4;
/** The notification types this step owns for the seed users. */
export const DECLARATION_NOTIFICATION_TYPES = [
  'deadline_reminder',
  'deadline_changed',
  'public_declaration',
  'account_notice',
] as const;
/** The setting seed_user_02 stores: deadline reminders by push and by email (email is opt-in). */
export const REMINDER_EMAIL_SETTING = { deadline_reminder: { push: true, email: true } } as const;
/** The party line odd users take on a partisan office with such a primary. */
export const SEED_PARTY = 'democratic';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const REMINDER_DAYS = 30;
const REMINDER_THRESHOLD = 30;
const STEPS_DONE = 2;

function userKey(n: number): SeedUserKey {
  return String(n).padStart(2, '0') as SeedUserKey;
}

function userId(n: number): string {
  return SEED_USER_IDS[userKey(n)];
}

function at(anchor: Date, offsetMs: number): Date {
  return new Date(anchor.getTime() + offsetMs);
}

function utcDate(when: Date): string {
  return when.toISOString().slice(0, 10);
}

type OfficeRow = {
  id: string;
  partisan: boolean | null;
  signatures_required: number | null;
  filing_fee_cents: string | null;
  timezone: string | null;
};

type ElectionRow = {
  id: string;
  filing_deadline: string | null;
  filing_deadline_time: string | null;
};

type TrackRow = {
  id: string;
  signatures: number | null;
  fee_cents: string | null;
  closes_on: string | null;
  closes_time: string | null;
};

/** One declaration as the step wrote it. */
export type SeedDeclaration = {
  readonly n: number;
  readonly id: string;
  readonly officeId: string;
  readonly election: ElectionRow | null;
  readonly track: TrackRow | null;
  readonly ballotLine: string | null;
  readonly announcedAt: Date | null;
};

/**
 * The user's first followed office by slug that Run accepts: not retired, not a placeholder. When
 * no follow qualifies, the first such office of the user's districts by slug.
 */
async function firstOffice(tx: Tx, user: string): Promise<OfficeRow | undefined> {
  const [row] = await tx.execute<OfficeRow>(
    sql`select o.id, o.partisan, o.signatures_required, o.filing_fee_cents::text as filing_fee_cents,
               j.timezone
        from follows f
        join offices o on o.id = f.target_id
        join jurisdictions j on j.id = o.jurisdiction_id
        where f.follower_id = ${user}::uuid and f.target_type = 'office'
          and o.retired_at is null and o.placeholder = false
        order by o.slug collate "C"
        limit 1`,
    'objects',
  );
  if (row !== undefined) {
    return row;
  }
  // Every follow is a placeholder or retired: the first such office of the user's districts.
  const [fallback] = await tx.execute<OfficeRow>(
    sql`select o.id, o.partisan, o.signatures_required, o.filing_fee_cents::text as filing_fee_cents,
               j.timezone
        from user_districts ud
        join offices o on o.district_id = ud.district_id
        join jurisdictions j on j.id = o.jurisdiction_id
        where ud.user_id = ${user}::uuid
          and o.retired_at is null and o.placeholder = false
        order by o.slug collate "C"
        limit 1`,
    'objects',
  );
  return fallback;
}

const ELECTION_COLUMNS = sql`e.id, e.filing_deadline::text as filing_deadline,
  to_char(e.filing_deadline_time, 'HH24:MI') as filing_deadline_time`;

/** The earliest upcoming election of `kind` (and `party` when given), by date then id. */
async function upcoming(
  tx: Tx,
  officeId: string,
  today: string,
  kind: 'primary' | 'general',
  party: string | null,
): Promise<ElectionRow | undefined> {
  const [row] = await tx.execute<ElectionRow>(
    sql`select ${ELECTION_COLUMNS}
        from elections e
        where e.office_id = ${officeId}::uuid and e.retired_at is null and e.kind = ${kind}
          and e.election_date >= ${today}::date
          and (${party}::text is null or e.party = ${party}::text)
        order by e.election_date, e.id
        limit 1`,
    'objects',
  );
  return row;
}

/**
 * The office's next fileable election (L-target-election rules 1 and 2): never a runoff; a
 * deadline today or later, or no deadline and an election after today; the smallest
 * (deadline or date, date, kind order, party, id).
 */
async function nextFileable(
  tx: Tx,
  officeId: string,
  today: string,
): Promise<ElectionRow | undefined> {
  const [row] = await tx.execute<ElectionRow>(
    sql`select ${ELECTION_COLUMNS}
        from elections e
        where e.office_id = ${officeId}::uuid and e.retired_at is null
          and e.kind not in ('primary_runoff', 'general_runoff')
          and (e.filing_deadline >= ${today}::date
            or (e.filing_deadline is null and e.election_date > ${today}::date))
        order by coalesce(e.filing_deadline, e.election_date), e.election_date,
          array_position(array['primary', 'general', 'special']::text[], e.kind),
          coalesce(e.party, '') collate "C", e.id
        limit 1`,
    'objects',
  );
  return row;
}

/** The election's track of kind `track`, the first by id. */
async function trackOf(
  tx: Tx,
  electionId: string,
  track: 'party_primary' | 'independent' | 'nonpartisan',
): Promise<TrackRow | undefined> {
  const [row] = await tx.execute<TrackRow>(
    sql`select t.id, t.signatures, t.fee_cents::text as fee_cents, t.closes_on::text as closes_on,
               to_char(t.closes_time, 'HH24:MI') as closes_time
        from filing_tracks t
        where t.election_id = ${electionId}::uuid and t.track = ${track}
        order by t.id
        limit 1`,
    'objects',
  );
  return row;
}

/**
 * The election's nonpartisan track when it is the election's only filing track and so serves the
 * line (D-959); undefined otherwise.
 */
async function servingNonpartisanTrack(
  tx: Tx,
  electionId: string,
  line: string | null,
): Promise<TrackRow | undefined> {
  return nonpartisanTrackServesLine(line, await trackKindsOf(tx, electionId))
    ? trackOf(tx, electionId, 'nonpartisan')
    : undefined;
}

/** The kinds of the election's filing tracks. */
async function trackKindsOf(tx: Tx, electionId: string): Promise<string[]> {
  const [row] = await tx.execute<{ kinds: string[] | null }>(
    sql`select array_agg(t.track) as kinds from filing_tracks t
        where t.election_id = ${electionId}::uuid`,
    'objects',
  );
  return row?.kinds ?? [];
}

/** The line, election and track (L-ballot-select rules 1, 3 and 5 as amended by D-959; L-ballot-line). */
async function chooseLine(
  tx: Tx,
  n: number,
  office: OfficeRow,
  today: string,
): Promise<{ line: string | null; election: ElectionRow | null; track: TrackRow | null }> {
  if (office.partisan === true && n % 2 === 1) {
    const primary = await upcoming(tx, office.id, today, 'primary', SEED_PARTY);
    if (primary !== undefined) {
      return {
        line: `party:${SEED_PARTY}`,
        election: primary,
        track: (await trackOf(tx, primary.id, 'party_primary')) ?? null,
      };
    }
    // No party primary (a top-two state): the party line is not offered. The null line selects the
    // election's nonpartisan track when that is its only track (D-959).
    const election = (await nextFileable(tx, office.id, today)) ?? null;
    return {
      line: null,
      election,
      track:
        election === null ? null : ((await servingNonpartisanTrack(tx, election.id, null)) ?? null),
    };
  }
  if (office.partisan === true) {
    const general = await upcoming(tx, office.id, today, 'general', null);
    return {
      line: 'independent',
      election: general ?? null,
      track:
        general === undefined
          ? null
          : ((await servingNonpartisanTrack(tx, general.id, 'independent')) ??
            (await trackOf(tx, general.id, 'independent')) ??
            null),
    };
  }
  const election = (await nextFileable(tx, office.id, today)) ?? null;
  return {
    line: null,
    election,
    track: election === null ? null : ((await trackOf(tx, election.id, 'nonpartisan')) ?? null),
  };
}

function above(value: number | string | null): boolean {
  return value !== null && Number(value) > 0;
}

/**
 * The generic steps whose `when` holds for the office, the track and the kinds of the selected
 * election's tracks, null when no election is selected (L-run-plan step 4).
 */
export function applicableSteps(
  office: Pick<OfficeRow, 'partisan' | 'signatures_required' | 'filing_fee_cents'>,
  track: Pick<TrackRow, 'signatures' | 'fee_cents'> | null,
  electionTrackKinds: readonly string[] | null,
): RunPlanTemplateStep[] {
  const signatures = track?.signatures ?? office.signatures_required;
  const fee = track?.fee_cents ?? office.filing_fee_cents;
  return GENERIC_RUN_PLAN_STEPS.filter((step) => {
    switch (step.when) {
      case 'always':
        return true;
      case 'partisan':
        return partisanStepHolds(office.partisan, electionTrackKinds);
      case 'signatures':
        return above(signatures);
      case 'fee':
        return above(fee);
    }
  });
}

async function insertNotification(
  tx: Tx,
  id: string,
  recipient: string,
  row: NotificationRowInput,
  createdAt: Date,
  readAt: Date | null,
): Promise<void> {
  await tx.execute(
    sql`insert into notifications (id, user_id, type, actor_id, target, group_key, dedupe_key,
                                   pinned, read_at, created_at)
        values (${id}::uuid, ${recipient}::uuid, ${row.type}, ${row.actorId}::uuid,
                ${JSON.stringify(row.target)}::jsonb, ${row.groupKey}, ${row.dedupeKey},
                ${row.pinned}, ${readAt?.toISOString() ?? null}::timestamptz,
                ${createdAt.toISOString()}::timestamptz)`,
  );
}

async function seedDeclarations(tx: Tx, ctx: SeedContext): Promise<void> {
  const { anchor } = ctx;
  const ids = `{${Object.values(SEED_USER_IDS).join(',')}}`;
  const first = userId(1);

  // 1. What the step owns, for every seed user.
  await tx.execute(
    sql`delete from notifications
        where user_id = any(${ids}::uuid[])
          and type = any(${`{${DECLARATION_NOTIFICATION_TYPES.join(',')}}`}::text[])`,
  );
  await tx.execute(sql`delete from declarations where user_id = any(${ids}::uuid[])`);
  await tx.execute(sql`delete from data_exports where user_id = ${first}::uuid`);

  // 2 to 6. The declarations of users 01 to 10.
  const declarations = new Map<number, SeedDeclaration>();
  for (let n = 1; n <= DECLARING_USERS; n += 1) {
    const user = userId(n);
    const office = await firstOffice(tx, user);
    if (office === undefined) {
      continue;
    }
    const today = localDateTimeIn(office.timezone ?? FALLBACK_TIME_ZONE, anchor).date;
    const { line, election, track } = await chooseLine(tx, n, office, today);
    const createdAt = at(anchor, -48 * HOUR_MS + n * MINUTE_MS);
    const id = seedId('declaration', n, createdAt);
    const steps: NonNullable<PlanState['steps']> = {};
    const kinds = election === null ? null : await trackKindsOf(tx, election.id);
    applicableSteps(office, track, kinds)
      .slice(0, STEPS_DONE)
      .forEach((step, i) => {
        steps[step.id] = {
          done: true,
          done_at: at(createdAt, (i + 1) * HOUR_MS).toISOString(),
        };
      });
    const planState = PlanStateSchema.parse({ steps, petition: null, filed: false });
    const isPublic = n <= PUBLIC_USERS;
    const announcedAt = isPublic ? at(anchor, -n * HOUR_MS) : null;
    await tx.execute(
      sql`insert into declarations (id, user_id, office_id, election_id, candidacy_id, is_public,
                                    ballot_line, plan_state, name_in_alerts, announced_at,
                                    hidden_at, ended_at, created_at)
          values (${id}::uuid, ${user}::uuid, ${office.id}::uuid, ${election?.id ?? null}::uuid,
                  null, ${isPublic}, ${line}, ${JSON.stringify(planState)}::jsonb, false,
                  ${announcedAt?.toISOString() ?? null}::timestamptz, null, null,
                  ${createdAt.toISOString()}::timestamptz)`,
    );
    declarations.set(n, {
      n,
      id,
      officeId: office.id,
      election,
      track,
      ballotLine: line,
      announcedAt,
    });
  }

  // 7. seed_user_02 opts in to deadline reminder email.
  await tx.execute(
    sql`update users
        set notification_settings = notification_settings || ${JSON.stringify(REMINDER_EMAIL_SETTING)}::jsonb
        where id = ${userId(2)}::uuid`,
  );

  // 8. seed_user_01's notifications, oldest first.
  const written: { k: number; row: NotificationRowInput; createdAt: Date }[] = [];
  const exportReadyAt = at(anchor, -72 * HOUR_MS);
  const exportCreatedAt = at(exportReadyAt, -10 * MINUTE_MS);
  const exportId = seedId('export', 1, exportCreatedAt);
  await tx.execute(
    sql`insert into data_exports (id, user_id, status, object_key, ready_at, expires_at, created_at)
        values (${exportId}::uuid, ${first}::uuid, 'expired', null,
                ${exportReadyAt.toISOString()}::timestamptz,
                ${at(anchor, -48 * HOUR_MS).toISOString()}::timestamptz,
                ${exportCreatedAt.toISOString()}::timestamptz)`,
  );
  written.push({
    k: 1,
    createdAt: exportReadyAt,
    row: accountNoticeRow({
      recipientId: first,
      kind: 'export_ready',
      subjectType: 'export',
      subjectId: exportId,
      utcDate: utcDate(exportReadyAt),
    }),
  });
  for (const [k, n] of [
    [2, 4],
    [3, 3],
    [4, 2],
  ] as const) {
    const declaration = declarations.get(n);
    if (declaration === undefined || declaration.announcedAt === null) {
      continue;
    }
    written.push({
      k,
      createdAt: declaration.announcedAt,
      row: publicDeclarationRow({
        declarationId: declaration.id,
        officeId: declaration.officeId,
        declarerId: userId(n),
      }),
    });
  }
  const own = declarations.get(1);
  if (own !== undefined) {
    // The selected track's closing date and time, else the election's filing deadline.
    const track = own.track?.closes_on === null ? null : own.track;
    const closesOn = track === null ? (own.election?.filing_deadline ?? null) : track.closes_on;
    const closesTime =
      track === null ? (own.election?.filing_deadline_time ?? null) : track.closes_time;
    if (own.election === null || closesOn === null) {
      ctx.log.info('seed.reminder_skipped', { step: '040-declarations' });
    } else {
      written.push({
        k: 5,
        createdAt: at(anchor, -HOUR_MS),
        row: deadlineReminderRow({
          electionId: own.election.id,
          officeId: own.officeId,
          declarationId: own.id,
          days: REMINDER_DAYS,
          threshold: REMINDER_THRESHOLD,
          closesOn,
          closesTime,
        }),
      });
    }
    written.push({
      k: 6,
      createdAt: at(anchor, -10 * MINUTE_MS),
      row: deadlineChangedRow({
        targetType: own.election === null ? 'office' : 'election',
        targetId: own.election?.id ?? own.officeId,
        officeId: own.officeId,
        declarationId: own.id,
        bundleId: null,
        // A field whose notice carries no values: the seed states nothing about a real office.
        changes: [{ field: 'where_to_file', old: null, new: null, formId: null }],
        utcDate: utcDate(anchor),
      }),
    });
  }
  written.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const read = Math.floor(written.length / 2);
  for (const [i, entry] of written.entries()) {
    await insertNotification(
      tx,
      seedId('notification', entry.k, entry.createdAt),
      first,
      entry.row,
      entry.createdAt,
      i < read ? at(entry.createdAt, 5 * MINUTE_MS) : null,
    );
  }

  // 10. Counts only.
  ctx.log.info('seed.step_done', {
    step: '040-declarations',
    declarations: declarations.size,
    public: [...declarations.values()].filter((d) => d.announcedAt !== null).length,
    notifications: written.length,
  });
}

export const step: SeedStep = { name: '040-declarations', run: seedDeclarations };
