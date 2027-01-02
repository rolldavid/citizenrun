import type { Db } from '@citizenrun/db';
import { sql } from 'drizzle-orm';

// E-NOTIF-03 step 2 (D-246): a complaint, or a bounce that is permanent, marks the address. Reminder jobs
// skip it, and no code goes to one that bounced. The addresses are never logged.

/** What one event of the provider says; `bounce`: how it came back. */
export type ResendEvent = {
  type: string;
  to: readonly string[];
  bounce?: { type?: string | undefined; subType?: string | undefined } | undefined;
};

// An address that is full for a day, or that the provider did not send to because of its own list, is not
// one that does not exist (D-1257).
function statusOf({ type, bounce }: ResendEvent): 'bounced' | 'complained' | null {
  if (type === 'email.complained') {
    return 'complained';
  }
  const isGone =
    type === 'email.bounced' &&
    bounce?.type?.toLowerCase() === 'permanent' &&
    bounce.subType?.toLowerCase() !== 'suppressed';
  return isGone ? 'bounced' : null;
}

/**
 * Applies one verified Resend event to the users with its addresses, leaving a `disabled` one as it is; any
 * event but a complaint and a permanent bounce changes nothing.
 */
export async function applyResendEvent(db: Db, event: ResendEvent): Promise<void> {
  const status = statusOf(event);
  if (status === null || event.to.length === 0) {
    return;
  }
  // users.email is citext, so the comparison ignores case.
  // index: users_email_key
  await db.execute(
    sql`update users set email_status = ${status}
        where email = any(${sql.param([...event.to])}::citext[]) and email_status <> 'disabled'`,
  );
}
