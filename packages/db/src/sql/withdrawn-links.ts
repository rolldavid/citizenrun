import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';

// The one rule the money alerts share for a campaign link that was withdrawn (L-money-recompute).

/**
 * Whether one of the person's own campaign links in the period of a `money_person_cycles` alias was
 * withdrawn by an override in force: its total may be another person's money. The override names
 * the link by its key, so the link row says whose it is, and it is of every period of the person
 * that has the link's finance id (D-1169).
 */
export function periodLinkWithdrawnSql(alias: string): SQL {
  const pc = sql.identifier(alias);
  // index: finance_filer_links_person, record_overrides_one_target
  return sql`exists (
    select 1
    from finance_filer_links l
    join finance_filer_links w on w.person_id = l.person_id and w.scope = l.scope
      and (w.fec_candidate_id = l.fec_candidate_id or w.state_filer_id = l.state_filer_id)
      and (w.filer_kind <> 'fec_committee' or w.link_kind = 'campaign')
    join record_overrides o on o.target_key = w.source_key
                           and o.target_type = 'finance_link' and o.status = 'active'
    where l.person_id = ${pc}.person_id and l.scope = ${pc}.scope and l.cycle = ${pc}.cycle
      and (l.filer_kind <> 'fec_committee' or l.link_kind = 'campaign'))`;
}
