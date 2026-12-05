import type { Db } from '@citizenrun/db';
import { sql } from 'drizzle-orm';

// The sitemap's reader of the record pages (CTL-109, D-949): paths only, in one
// statement, never an amount, a count or an individual's name. While `funding_on` is off or the
// federal money scope holds no period, nothing is listed.

type PathRow = { path: string };

/**
 * The `record_page` paths that show: `/c/<slug>/funding` for each person with a federal period
 * reached through a finance link no active hold covers, and `/committees/<id>` for each rule-M
 * committee page (L-39). People first by slug, then committees by id.
 */
export async function* recordSitemapPaths(db: Db): AsyncIterable<string> {
  // index: money_person_cycles_person_key, finance_filer_links_person, record_holds_one_target, donor_entities_major
  const rows = await db.execute<PathRow>(
    sql`/* sitemap-record-paths */
        with shown as (
          select exists (select 1 from app_flags where key = 'funding_on' and enabled)
             and exists (select 1 from money_scopes
                         where scope = 'federal' and cardinality(cycles) > 0) as shows
        )
        select path from (
          select 0 as part, p.slug as sort, '/c/' || p.slug || '/funding' as path
          from people p
          where (select shows from shown)
            and p.merged_into is null and not p.roster_only and p.retired_at is null
            and exists (select 1 from money_person_cycles c
                        where c.person_id = p.id and c.scope = 'federal')
            and exists (select 1 from finance_filer_links l
                        where l.person_id = p.id and l.scope = 'federal'
                          and not exists (select 1 from record_holds h
                                          where h.status = 'active'
                                            and h.target_type = 'finance_link'
                                            and h.target_key = l.source_key))
          union all
          select 1 as part, e.fec_committee_id as sort, '/committees/' || e.fec_committee_id as path
          from donor_entities e
          where (select shows from shown)
            and e.is_major and e.retired_at is null and e.fec_committee_id is not null
        ) listed
        order by part, sort`,
    'objects',
  );
  for (const row of rows) {
    yield row.path;
  }
}
