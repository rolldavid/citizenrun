import { pushTokens } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import { ApiError } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';

/**
 * E-ME-15: stores this session's Expo push token and the device's zone, or moves a token another
 * account held to this session, with the version of the app, which says what a push may lead to. A web
 * session has no push. The zone was checked by
 * the request schema. Neither the token nor the zone is ever logged.
 */
export async function registerPushToken(
  db: Db,
  viewer: { userId: string; sessionId: string; platform: 'ios' | 'android' | 'web' },
  body: { token: string; timezone: string; clientVersion: string | null },
  now: Date,
): Promise<void> {
  if (viewer.platform === 'web') {
    throw new ApiError('push_not_supported');
  }
  // index: push_tokens_pkey
  await db
    .insert(pushTokens)
    .values({
      token: body.token,
      userId: viewer.userId,
      sessionId: viewer.sessionId,
      platform: viewer.platform,
      timezone: body.timezone,
      clientVersion: body.clientVersion,
      lastSeenAt: now,
    })
    .onConflictDoUpdate({
      target: pushTokens.token,
      set: {
        userId: sql`excluded.user_id`,
        sessionId: sql`excluded.session_id`,
        platform: sql`excluded.platform`,
        timezone: sql`excluded.timezone`,
        clientVersion: sql`excluded.client_version`,
        lastSeenAt: sql`excluded.last_seen_at`,
      },
    });
}
