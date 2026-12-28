import { factsStandSql } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import { addressOf, PERSON_FACT_KINDS } from '@citizenrun/shared';
import type { PersonFactView } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';

/** The most facts sent of one person. */
const FACTS_MAX = 100;

/**
 * The facts about a person, each with its source, by kind and then the newest year first
 * (T-person_facts). None for someone who neither holds an office on `today` nor stands for one: what a
 * candidate once wrote about themselves goes with the filing.
 */
export async function loadPersonFacts(
  db: Db,
  input: { personId: string; today: string },
): Promise<PersonFactView[]> {
  const person = sql`${input.personId}::uuid`;
  // index: person_facts_person; officeholders_person; candidacies_person_election_key (prefix)
  const rows = await db.execute<Omit<PersonFactView, 'sourceWithheld'>>(
    sql`select f.kind, f.values, f.issuer, f.year, f.stated_by as "statedBy",
               f.source_url as "sourceUrl", f.quote, f.confidence,
               to_char(f.checked_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "checkedAt"
        from person_facts f
        where f.person_id = ${person} and f.retired_at is null
          and ${factsStandSql(person, sql`${input.today}::date`)}
        order by array_position(${sql.param([...PERSON_FACT_KINDS])}::text[], f.kind),
                 f.year desc nulls last, f.source_key
        limit ${FACTS_MAX}`,
    'objects',
  );
  return rows.map((row) => {
    const { sourceUrl, sourceWithheld = false } = addressOf(row.sourceUrl);
    return { ...row, sourceUrl, sourceWithheld };
  });
}
