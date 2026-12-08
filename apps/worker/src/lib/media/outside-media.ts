import type { Db, FlagReader } from '@citizenrun/db';
import { sql } from 'drizzle-orm';

// The first upload by an account outside the owner's own (D-556): recorded once in app_flags for
// the admin home's standing notice. Nothing else reads the row to decide anything.

/** The upload's user: its role and its email, null when the account has none. */
export type OutsideUploader = { role: string; email: string | null };

// The factory, seed, perf and load accounts all use this domain.
const TEST_ACCOUNT_DOMAIN = '@example.test';

function isOwnAccount(uploader: OutsideUploader): boolean {
  if (uploader.role === 'admin') {
    return true;
  }
  // A user with no email counts as outside.
  return uploader.email !== null && uploader.email.toLowerCase().endsWith(TEST_ACCOUNT_DOMAIN);
}

/**
 * Sets `outside_media_seen` once, on the first upload by an outside account. With `flags`, a
 * cached true saves the statement; without it the statement runs, and changes no row once set.
 * Never logs; the email is read here and goes nowhere.
 */
export async function noteOutsideMedia(
  db: Db,
  uploader: OutsideUploader,
  flags?: Pick<FlagReader, 'outsideMediaSeen'>,
): Promise<void> {
  if (isOwnAccount(uploader)) {
    return;
  }
  if (flags !== undefined && (await flags.outsideMediaSeen())) {
    return;
  }
  // `not enabled` keeps the time of the first outside upload on a retry or a second upload.
  await db.execute(
    sql`update app_flags set enabled = true, updated_by = null, updated_at = now()
        where key = 'outside_media_seen' and not enabled`,
  );
}
