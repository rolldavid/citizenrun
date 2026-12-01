import type { Db } from '@citizenrun/db';
import { sql } from 'drizzle-orm';

// E-NOTIF-03 step 2 (D-246): a bounce or a complaint marks the address, so reminder jobs skip it and
// a later sign-in code to it answers `email_undeliverable`. The addresses are never logged.

const STATUS_BY_EVENT: ReadonlyMap<string, 'bounced' | 'complained'> = new Map([
  ['email.bounced', 'bounced'],
  ['email.complained', 'complained'],
]);

/**
 * Applies one verified Resend event: `email.bounced` and `email.complained` set the matching users'
 * `email_status`, leaving a `disabled` address as it is; any other type changes nothing.
 */
export async function applyResendEvent(db: Db, type: string, to: readonly string[]): Promise<void> {
  const status = STATUS_BY_EVENT.get(type);
  if (status === undefined || to.length === 0) {
    return;
  }
  // users.email is citext, so the comparison ignores case.
  // index: users_email_key
  await db.execute(
    sql`update users set email_status = ${status}
        where email = any(${sql.param([...to])}::citext[]) and email_status <> 'disabled'`,
  );
}
