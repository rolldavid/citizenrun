import { declaredRunnerCounts, declaredRunnerRows } from '@citizenrun/db';
import type { Db, DeclaredRunnerRow } from '@citizenrun/db';
import { isListedPublicly, localDateTimeIn } from '@citizenrun/shared';
import type { OfficeRef, Page, PublicDeclarationView } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { decodeCursor, encodeCursor } from '../../lib/cursor.ts';
import type { MediaBucket } from '../../lib/media.ts';
import { loadUserSummaries } from '../users/user-summary.ts';

// The public declared runners of an office (E-OFF-10, and E-OFF-01's first 20 and its count):
// "says they're running, not verified". The SQL is a prefilter that also applies the block rule
// for the viewer (visibleUser, D-236); each row then passes isListedPublicly with the exact day
// count in the jurisdiction's zone (D-477). The ballot line, election, plan_state and
// name_in_alerts are never selected.

/** The declared runners the office page lists before the full list (E-OFF-01). */
export const DECLARED_RUNNERS_ON_OFFICE_PAGE = 20;

// The earliest US date: every jurisdiction's today is this date or at most two dates later.
const PREFILTER_ZONE = 'Pacific/Pago_Pago';

// `YYYY-MM-DDTHH:MM:SS.ffffff`, the text the prefilter writes for announced_at.
const KEY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})\.\d{6}$/;

/** Whether `key` is a real instant in the keyset form, which the database casts to a timestamp. */
function isInstantKey(key: string): boolean {
  const match = KEY_PATTERN.exec(key);
  if (match === null) {
    return false;
  }
  const [year, month, day, hour, minute, second] = match.slice(1).map(Number);
  if (
    year === undefined ||
    month === undefined ||
    day === undefined ||
    hour === undefined ||
    minute === undefined ||
    second === undefined ||
    year < 1000 ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  ) {
    return false;
  }
  const instant = new Date(Date.UTC(year, month - 1, day));
  return (
    instant.getUTCFullYear() === year &&
    instant.getUTCMonth() === month - 1 &&
    instant.getUTCDate() === day
  );
}

/** The `{ s, i }` cursor of a list ordered by an instant to the microsecond, then by a uuid (L-cursor). */
export const InstantKeyCursorSchema = z.object({
  s: z.tuple([z.string().max(40).refine(isInstantKey)]),
  i: z.uuid(),
});

// The declaration fields isListedPublicly reads, as the prefilter guarantees them.
const LISTED_ROW = { isPublic: true, endedAt: null, hiddenAt: null, candidacyId: null } as const;
// The declarer test: the prefilter kept only declarers the viewer may see, active and not blocked
// either way (L-declaration-visibility).
const ACTIVE_DECLARER = { status: 'active', blockedWithViewer: false } as const;

function listedNow(
  election: { filingDeadline: string | null; zone: string | null } | null,
  now: Date,
): boolean {
  return isListedPublicly(LISTED_ROW, election, ACTIVE_DECLARER, now);
}

function electionOf(
  row: DeclaredRunnerRow,
): { filingDeadline: string | null; zone: string | null } | null {
  return row.electionId === null
    ? null
    : { filingDeadline: row.filingDeadline, zone: row.timezone };
}

type OfficeRefDbRow = {
  id: string;
  slug: string;
  title: string;
  state: string;
  jurisdictionName: string;
  retiredAt: string | null;
};

async function readOfficeRef(db: Db, officeId: string): Promise<OfficeRef | null> {
  // index: offices_pkey, jurisdictions_pkey
  const rows = await db.execute<OfficeRefDbRow>(
    sql`select o.id, o.slug, o.title, o.state::text as state, j.name as "jurisdictionName",
               to_char(o.retired_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "retiredAt"
        from offices o
        join jurisdictions j on j.id = o.jurisdiction_id
        where o.id = ${officeId}::uuid`,
    'objects',
  );
  return rows[0] ?? null;
}

/** One page of the office's public declared runners with the viewer's flags; a bad cursor is 400 `invalid_cursor`. */
export async function listDeclaredRunners(
  db: Db,
  input: {
    officeId: string;
    viewerId: string | null;
    cursor: string | null;
    limit: number;
    media: MediaBucket;
    now: Date;
  },
): Promise<Page<PublicDeclarationView>> {
  const after = input.cursor === null ? null : decodeCursor(InstantKeyCursorSchema, input.cursor);
  const rows = await declaredRunnerRows(db, {
    officeId: input.officeId,
    viewerId: input.viewerId,
    todayPagoPago: localDateTimeIn(PREFILTER_ZONE, input.now).date,
    after: after === null ? null : { announcedAtKey: after.s[0], id: after.i },
    take: input.limit + 1,
  });
  const page = rows.slice(0, input.limit);
  const last = page.at(-1);
  // The cursor is the page's last SQL row, so a row dropped below is never skipped past.
  const nextCursor =
    rows.length > input.limit && last !== undefined
      ? encodeCursor(InstantKeyCursorSchema, { s: [last.announcedAtKey], i: last.id })
      : null;
  const listed = page.filter((row) => listedNow(electionOf(row), input.now));
  if (listed.length === 0) {
    return { items: [], nextCursor };
  }
  const [users, office] = await Promise.all([
    loadUserSummaries(
      db,
      input.viewerId,
      listed.map((row) => row.userId),
      { media: input.media, now: input.now },
    ),
    readOfficeRef(db, input.officeId),
  ]);
  if (office === null) {
    return { items: [], nextCursor };
  }
  const items = listed.flatMap((row) => {
    const user = users.get(row.userId);
    return user === undefined
      ? []
      : [{ id: row.id, user, office, declaredAt: row.announcedAt.toISOString() }];
  });
  return { items, nextCursor };
}

/** How many public declared runners the office lists now for the viewer, exact in each jurisdiction's zone. */
export async function countDeclaredRunners(
  db: Db,
  input: { officeId: string; viewerId: string | null; now: Date },
): Promise<number> {
  const { sure, edge } = await declaredRunnerCounts(db, {
    officeId: input.officeId,
    viewerId: input.viewerId,
    todayPagoPago: localDateTimeIn(PREFILTER_ZONE, input.now).date,
  });
  return (
    sure +
    edge.filter((row) =>
      listedNow({ filingDeadline: row.filingDeadline, zone: row.timezone }, input.now),
    ).length
  );
}
