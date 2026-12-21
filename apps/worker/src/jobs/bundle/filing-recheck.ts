// Check old, undecided placement failures before the matcher clears staging. A unique
// contest is a review lead only. Never attach a person or change a saved decision.
import { FilingRecheckSchema } from '@citizenrun/shared';
import type { FilingMatchReceipt } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { JobContext } from '../../context.ts';

export async function checkOpenPlacements(
  ctx: JobContext,
  bundleId: string,
): Promise<FilingMatchReceipt['recheck']> {
  try {
    return await ctx.db.transaction(async (tx) => {
      await tx.execute(sql`set transaction read only`);
      await tx.execute(sql`set local statement_timeout = '5s'`);
      // Restrict the denominator to identical source rows present in a full snapshot.
      // Prefer an exact party over a generic contest as in resolveElection. Reject ties.
      // Indexes: bundle_rows_key, unmatched_filings_filing_key_key, offices_slug_key,
      // elections_contest_key, suppressions_target_key, candidacy_filings_pkey.
      const rows = await tx.execute(
        sql`with open_rows as materialized (
              select u.state, u.raw, s.data->>'office_hint' as slug,
                     s.data->>'election_kind' as kind
              from staging.bundle_rows s
              join unmatched_filings u on u.filing_key = s.source_key
              where s.bundle_id = ${bundleId}::uuid and s.file='filings'
                and u.kind='filing' and u.resolution is null and u.resolved_at is null
                and u.person_id is null and u.office_id is null and u.decided_by is null
                and u.reason in ('no_jurisdiction','no_office','ambiguous_office','no_election')
                and u.source=s.data->>'source' and u.state=s.data->>'state' and u.raw=s.data->'raw'
                and u.filing_key=s.data->>'filing_key'
                and exists (select 1 from staging.bundle_rows f
                  where f.bundle_id=s.bundle_id and f.file='filing_sources'
                    and f.source_key=u.source||'|'||u.state and f.data->>'snapshot'='full')
                and not exists (select 1 from candidacy_filings c where c.filing_key=u.filing_key)
                and not exists (select 1 from suppressions x
                  where x.target_table='candidacies' and x.target_key=u.filing_key)
                and not exists (select 1 from suppressions x
                  where x.target_table='people' and x.target_key='filing:'||u.filing_key)
            )
            select r.state, count(*)::int as checked, count(o.id)::int as offices,
              count(*) filter (where t.preferred=1 or (t.preferred=0 and t.generic=1))::int as contests
            from open_rows r
            left join offices o on o.slug=r.slug and o.state=r.state
              and not o.placeholder and o.retired_at is null
            left join lateral (
              select count(*) filter (where e.party=r.raw->>'party') as preferred,
                     count(*) filter (where e.party is null) as generic
              from elections e
              where e.office_id=o.id and e.retired_at is null
                and e.election_date=(r.raw->>'election_date')::date and e.kind=r.kind
            ) t on true
            group by r.state order by r.state`,
        'objects',
      );
      return FilingRecheckSchema.parse(rows);
    });
  } catch {
    // Optional coverage should never block matching or print a database error.
    ctx.log.warn('filings.recheck_unavailable', {});
    return undefined;
  }
}
