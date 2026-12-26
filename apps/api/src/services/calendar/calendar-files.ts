import { declarations, users } from '@citizenrun/db';
import { ApiError, brandVariant, variantForAppEnv } from '@citizenrun/shared';
import { and, asc, eq, isNull } from 'drizzle-orm';
import type { Deps } from '../../deps.ts';
import { civicReadContextOf } from '../civic/loaders.ts';
import { loadOwnDeclaration } from '../run/own-declaration.ts';
import type { DeclarationRow } from '../run/own-declaration.ts';
import { buildCalendarBody } from './build-calendar.ts';
import { CALENDAR_FEED_FILE, calendarTokenHash } from './calendar-token.ts';
import { calendarEtag } from './etag.ts';
import { checkFeedTokenLimit } from './feed-limit.ts';

// E-CAL-01 and E-CAL-02: the two calendar files. Nothing here logs, and no error carries the
// token or its hash (INV-40).

/** A calendar body with its ETag, and the download's file name (E-CAL-01) or null (the feed). */
export type CalendarFile = { body: string; etag: string; filename: string | null };

const FILE_SUFFIX = '.ics';
const FALLBACK_LOCALE = 'en';

async function fileOf(
  deps: Deps,
  rows: readonly DeclarationRow[],
  followerId: string | null,
  locale: string,
  now: Date,
): Promise<{ body: string; etag: string; officeSlugs: ReadonlyMap<string, string> }> {
  const { body, officeSlugs } = await buildCalendarBody(deps.db, {
    declarations: rows,
    followerId,
    locale,
    publicUrl: deps.env.PUBLIC_URL,
    appName: brandVariant(variantForAppEnv(deps.env.APP_ENV)).displayName,
    now,
    ctx: civicReadContextOf(deps),
  });
  return { body, etag: calendarEtag(body), officeSlugs };
}

/** E-CAL-01: the viewer's one declaration, ended ones included; another user's is 404. */
export async function getDeclarationCalendar(
  deps: Deps,
  viewerId: string,
  declarationId: string,
  now: Date,
): Promise<CalendarFile> {
  const row = await loadOwnDeclaration(deps.db, viewerId, declarationId);
  // index: users_pkey
  const [user] = await deps.db
    .select({ locale: users.locale })
    .from(users)
    .where(eq(users.id, viewerId));
  const { body, etag, officeSlugs } = await fileOf(
    deps,
    [row],
    null,
    user?.locale ?? FALLBACK_LOCALE,
    now,
  );
  const slug = officeSlugs.get(row.officeId);
  if (slug === undefined) {
    throw new ApiError('not_found');
  }
  return { body, etag, filename: `${slug}${FILE_SUFFIX}` };
}

/** E-CAL-02: every open declaration of the token's user and the offices they follow, the per-token limit before any lookup. */
export async function getCalendarFeed(deps: Deps, file: string, now: Date): Promise<CalendarFile> {
  const token = CALENDAR_FEED_FILE.exec(file)?.[1];
  if (token === undefined) {
    throw new ApiError('not_found');
  }
  const hash = calendarTokenHash(token);
  checkFeedTokenLimit(deps, hash, now);
  // index: users_calendar_token_hash_key
  const [user] = await deps.db
    .select({ id: users.id, status: users.status, locale: users.locale })
    .from(users)
    .where(eq(users.calendarTokenHash, hash));
  // A suspended user's feed still answers: a suspended account can read.
  if (user === undefined || user.status === 'deleting') {
    throw new ApiError('not_found');
  }
  // index: declarations_user; open declarations only (D-481)
  const rows = await deps.db
    .select()
    .from(declarations)
    .where(and(eq(declarations.userId, user.id), isNull(declarations.endedAt)))
    .orderBy(asc(declarations.id));
  const { body, etag } = await fileOf(deps, rows, user.id, user.locale, now);
  return { body, etag, filename: null };
}
