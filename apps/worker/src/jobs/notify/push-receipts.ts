import { assertNever } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import type { JobDefinition } from '../types.ts';
import { PUSH_RECEIPTS_RETRY_DELAY_SECONDS } from './batching.ts';
import { raiseCredentialsAlert } from './push.ts';

type TicketRow = { id: string; ticket_id: string; token: string };

/**
 * J-notify.push-receipts: reads the receipts of the stored tickets, deletes each handled row,
 * deletes a token the device no longer registers (its tickets cascade), raises the throttled
 * push credentials alert, and retries missing receipts once 60 minutes after sending; rows still
 * missing then are left for the retention job. Logs counts and codes only, never a token.
 */
export const notifyPushReceipts: JobDefinition<'notify.push-receipts'> = {
  name: 'notify.push-receipts',
  queue: QUEUE_OPTIONS['notify.push-receipts'].queue,
  work: QUEUE_OPTIONS['notify.push-receipts'].work,
  async handle(payload, ctx) {
    // primary key
    const rows = await ctx.db.execute<TicketRow>(
      sql`select id, ticket_id, token from push_tickets
          where id = any(${sql.param(payload.ticketRowIds)}::uuid[])
          order by id`,
      'objects',
    );
    if (rows.length === 0) {
      return;
    }
    const receipts = await ctx.push.receipts(
      rows.map((row) => row.ticket_id),
      ctx.signal,
    );

    const counts = { ok: 0, errors: 0 };
    const missing: string[] = [];
    let credentials = false;
    await ctx.db.transaction(async (tx) => {
      for (const row of rows) {
        const receipt = receipts.get(row.ticket_id);
        if (receipt === undefined) {
          missing.push(row.id);
          continue;
        }
        if (receipt.status === 'ok') {
          counts.ok += 1;
          await tx.execute(sql`delete from push_tickets where id = ${row.id}::uuid`);
          continue;
        }
        counts.errors += 1;
        switch (receipt.code) {
          case 'DeviceNotRegistered':
            // The token's tickets cascade, this one with them.
            await tx.execute(sql`delete from push_tokens where token = ${row.token}`);
            continue;
          case 'InvalidCredentials':
          case 'MismatchSenderId':
            credentials = true;
            break;
          case 'MessageTooBig':
          case 'MessageRateExceeded':
          case 'TokenRefused':
          case 'other':
            ctx.log.warn('push.receipt_error', { errorCode: receipt.code });
            break;
          default:
            assertNever(receipt.code);
        }
        await tx.execute(sql`delete from push_tickets where id = ${row.id}::uuid`);
      }
      if (credentials) {
        await raiseCredentialsAlert(ctx, tx);
      }
      if (missing.length > 0 && payload.attempt === 1) {
        await ctx.enqueue(
          'notify.push-receipts',
          { ticketRowIds: missing, attempt: 2 },
          { tx, startAfter: PUSH_RECEIPTS_RETRY_DELAY_SECONDS },
        );
      }
    });
    ctx.log.info('push.receipts', {
      ok: counts.ok,
      errors: counts.errors,
      missing: missing.length,
      attempt: payload.attempt,
    });
  },
};
