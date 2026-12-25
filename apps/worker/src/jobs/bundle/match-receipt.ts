import type { MatchResult } from '@citizenrun/db';
import { FilingMatchReceiptSchema, filingMatchReceiptKey } from '@citizenrun/shared';
import type { FilingMatchReceipt } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { JobContext } from '../../context.ts';
import { putObject } from '../../lib/bucket-ops.ts';

// The outcome belongs to one pass. Inventory is a snapshot of all active and pending rows
// after that pass, including keys held from older bundles. A reporting failure must never
// retry a committed match or write back to the decision queue.
export async function recordMatchReceipt(
  ctx: JobContext,
  version: string,
  result: MatchResult,
  recheck?: FilingMatchReceipt['recheck'],
): Promise<void> {
  try {
    const key = filingMatchReceiptKey(version);
    const [inventory] = await ctx.db.execute<FilingMatchReceipt['inventory']>(
      sql`select (select count(*)::int from candidacy_filings where gone_at is null) as active,
        count(*) filter (where kind='filing')::int as pending,
        count(*) filter (where kind='filing' and reason='no_jurisdiction')::int as no_jurisdiction,
        count(*) filter (where kind='filing' and reason='no_office')::int as no_office,
        count(*) filter (where kind='filing' and reason='no_election')::int as no_election,
        count(*) filter (where kind='filing' and reason='ambiguous_office')::int as ambiguous_office,
        count(*) filter (where kind='filing' and reason='queue')::int as review,
        count(*) filter (where kind='result')::int as unresolved_results
        from unmatched_filings where resolution is null`,
      'objects',
    );
    // The receipt's readers take no other count; `skipped` is in the bundle's stats.
    const { known, matched, created, queued, gone, results_closed } = result.match;
    const receipt = FilingMatchReceiptSchema.parse({
      version,
      checked_at: ctx.now().toISOString(),
      status: result.status,
      outcome: { known, matched, created, queued, gone, results_closed },
      inventory,
      ...(recheck === undefined ? {} : { recheck }),
    });
    await putObject(
      ctx.storage.data,
      key,
      new TextEncoder().encode(JSON.stringify(receipt)),
      { contentType: 'application/json' },
      ctx.signal,
    );
  } catch {
    ctx.log.warn('filings.match_receipt_unavailable', { status: result.status });
  }
}
