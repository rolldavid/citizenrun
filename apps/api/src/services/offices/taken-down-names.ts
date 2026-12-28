import type { Db } from '@citizenrun/db';
import { sql } from 'drizzle-orm';
import type { PersonNames } from './winner-names.ts';

/** The person keys that end in the person's name (contracts/02 1.4). */
const NAMED_PERSON_KEY = /^(?:(?:result|roster|irs990):[^:]+:|filing:.*\|)([^:|]+)$/u;

type TakedownRow = PersonNames & { table: string; personKey: string; known: boolean };

/**
 * The names of everybody a whole-row takedown keeps out who may be a winner or a past holder of the
 * office: by a seat of this office, or by a candidacy or as a person anywhere. A deleted row leaves
 * only its key, so the name is read from the person, from the key, or from both. Null when a seat of
 * this office was taken down and nothing says whose it was: it can have been anybody's.
 */
export async function takenDownNames(db: Db, officeKey: string): Promise<PersonNames[] | null> {
  // index: suppressions_target_key; people_source_key_key, person_aliases_pkey
  const rows = await db.execute<TakedownRow>(
    sql`select x.target_table as "table", x.person_key as "personKey",
               p.id is not null as known, coalesce(p.name, '') as name, p.first_name as first,
               p.middle_name as middle, p.last_name as last,
               array(select a.alias from person_aliases a where a.person_id = p.id) as aliases
        from (select s.target_table, s.target_key,
                     case s.target_table
                       when 'people' then s.target_key
                       when 'candidacies' then 'filing:' || s.target_key
                       else regexp_replace(substr(s.target_key, length(${officeKey}::text) + 2),
                                           '\\|[^|]*$', '')
                     end as person_key
              from suppressions s
              where s.field = '*'
                and (s.target_table in ('people', 'candidacies')
                     or (s.target_table = 'officeholders'
                         and starts_with(s.target_key, ${`${officeKey}|`}::text)))) x
        left join people p on p.source_key = x.person_key`,
    'objects',
  );
  const out: PersonNames[] = [];
  for (const { table, personKey, known, ...person } of rows) {
    const named = NAMED_PERSON_KEY.exec(personKey)?.[1];
    if (known) {
      out.push(person);
    }
    if (named !== undefined) {
      out.push({ name: named, first: null, middle: null, last: null, aliases: [] });
    }
    if (table === 'officeholders' && !known && named === undefined) {
      return null;
    }
  }
  return out;
}
