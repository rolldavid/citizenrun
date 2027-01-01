import { sql } from 'drizzle-orm';
import type { JobContext } from '../../context.ts';
import { renderSignedOutPush } from '../../lib/push-text/signed-out.ts';
import { sendAndRecord, translatorFor } from './push.ts';

// J-notify.push for the devices that another one logged out (D-1257). Their push tokens went with their
// sessions, so they stand in closed_sessions until they are told, beside nothing that names the account.

/** As many devices as one job tells; the rest are told by the next one. */
const SIGNED_OUT_MAX = 500;
// closed_sessions knows no account, and so no language.
const LOCALE = 'en';

type Untold = { tokenHash: string; reason: 'way_in_removed' | null; tokens: string[] };

export async function pushSignedOut(ctx: JobContext): Promise<void> {
  const now = ctx.now();
  // index: closed_sessions_untold, push_tokens_pkey
  const untold = await ctx.db.execute<Untold>(
    sql`select token_hash as "tokenHash", reason,
               array(select token from unnest(push_tokens) as token
                     where not exists (select 1 from push_tokens p where p.token = token.token)
                     order by token) as tokens
        from closed_sessions where push_tokens is not null
        order by expires_at limit ${SIGNED_OUT_MAX}`,
    'objects',
  );
  if (untold.length === 0) {
    return;
  }
  const t = translatorFor(LOCALE);
  // A device that somebody signed in again meanwhile has its token back, and needs no telling.
  const messages = untold.flatMap(({ reason, tokens }) =>
    tokens.map((to) => ({ to, ...renderSignedOutPush(reason, t) })),
  );
  if (messages.length > 0) {
    await sendAndRecord(
      ctx,
      { type: 'signed_out', messages, ticketNotificationId: null, carried: [], deferred: [] },
      now,
    );
  }
  // index: closed_sessions_pkey
  await ctx.db.execute(
    sql`update closed_sessions set push_tokens = null
        where token_hash = any(${sql.param(untold.map(({ tokenHash }) => tokenHash))}::text[])`,
  );
}
