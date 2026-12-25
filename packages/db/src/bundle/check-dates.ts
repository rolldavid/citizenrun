import { NEAR_DEADLINE_DAYS, STORED_CHECK_LAG_HOURS } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { KEY_COLUMNS, LOADER_COLUMNS } from './columns.ts';
import type { LoaderTable } from './columns.ts';

// D-1119: every edition moves the check times of nearly every row and little else. A row whose check
// times are all that moved keeps its stored ones for a while. Time is cut into slots of 48 hours that
// begin at a moment of the row's own, and a stored check stays until the incoming one is two slots
// later. So no row is written for its check times alone before they lag by 48 hours, none is left
// lagging by 96, and a load writes the rows whose slot began since the load before it, which is a
// slice. A fixed limit per row would not do: rows of several limits come to fall due in one load.

/** The length of a slot in hours, the least lag at which a row whose check times alone moved is written. */
export const CHECK_SLOT_HOURS = STORED_CHECK_LAG_HOURS / 2;

const SLOT_SECONDS = CHECK_SLOT_HOURS * 60 * 60;

const id = (name: string): SQL => sql`${sql.identifier(name)}`;

/** A check time inside a jsonb value printed as text; a quote mark inside a string is escaped there. */
const CHECKED_AT = sql`'"checked_at": "([^"]*)"'`;

/** Every check time inside a jsonb value, at any depth; two values of one shape give them in one order. */
const CHECK_TIMES = sql`'strict $.**.checked_at'`;

/** A jsonb value as text without the check times inside it. */
export function withoutCheckTimes(value: SQL): SQL {
  return sql`regexp_replace((${value})::text, ${CHECKED_AT}, '', 'g')`;
}

/** One comparable column: its live value and the value the load would write. */
type Pair = { live: SQL; next: SQL };

/** When the slots of a row begin, in seconds: the md5 of its key, which spreads the rows and never changes. */
export function slotStart(table: LoaderTable, alias: string): SQL {
  const key = sql.join(
    KEY_COLUMNS[table].map((name) => sql`${id(alias)}.${id(name)}::text`),
    sql` || ':' || `,
  );
  return sql`(('x' || left(md5(${key}), 8))::bit(32)::bigint % ${SLOT_SECONDS}::int)`;
}

/** Whether a stored check time may stay: it is the incoming one, or an earlier one less than two slots behind. */
export function mayStay({ live, next }: Pair, start: SQL): SQL {
  const slot = (at: SQL): SQL =>
    sql`floor((extract(epoch from ${at})::float8 - ${start}) / ${SLOT_SECONDS}::int)`;
  return sql`(${live} is not distinct from ${next}
    or coalesce(${live} < ${next} and ${slot(next)} - ${slot(live)} < 2, false))`;
}

const instant = (text: SQL): SQL =>
  sql`case when pg_input_is_valid(${text}, 'timestamptz') then ${text}::timestamptz end`;

/**
 * Whether a differing live row `t` is written: a fact differs, or a check time may not stay. The
 * facts are every column of `names` but `checked_at`, a jsonb one read without the check times inside
 * it. The check times of two jsonb values that otherwise print alike stand in the same order.
 */
export function writesDiffering(
  table: LoaderTable,
  names: readonly string[],
  next: (name: string) => SQL,
): SQL {
  const typeOf = (name: string): string | undefined =>
    LOADER_COLUMNS[table].find((column) => column.name === name)?.type;
  const pair = (name: string): Pair => ({ live: sql`t.${id(name)}`, next: next(name) });
  const times = names.filter((name) => name === 'checked_at').map(pair);
  const proofs = names.filter((name) => typeOf(name) === 'jsonb').map(pair);
  const facts = names.filter((name) => name !== 'checked_at' && typeOf(name) !== 'jsonb').map(pair);
  const start = slotStart(table, 't');
  const every = [
    ...facts.map(({ live, next: to }) => sql`${live} is not distinct from ${to}`),
    ...times.map((time) => mayStay(time, start)),
    ...proofs.map(
      ({ live, next: to }) => sql`(${live} is not distinct from ${to}
        or (${withoutCheckTimes(live)} is not distinct from ${withoutCheckTimes(to)}
            and not exists (
              select 1 from rows from (jsonb_path_query(${live}, ${CHECK_TIMES}::jsonpath),
                                       jsonb_path_query(${to}, ${CHECK_TIMES}::jsonpath)) as p(o, n)
              where not ${mayStay({ live: instant(sql`(p.o #>> '{}')`), next: instant(sql`(p.n #>> '{}')`) }, start)})))`,
    ),
  ];
  return sql`not (${sql.join(every, sql` and `)})`;
}

/**
 * A filing track that is open, or that closes within NEAR_DEADLINE_DAYS. `today` is the day of the
 * last place to reach it, so a day is added at the far end. A track with no closing day on file is
 * open once it has opened. Readers take these rows' check times as the last ones (isNearDeadline).
 */
export function nearDeadline(opensOn: SQL, closesOn: SQL, today: SQL): SQL {
  const far = sql`${NEAR_DEADLINE_DAYS + 1}::int`;
  return sql`coalesce(${closesOn} between ${today} and ${today} + ${far}, false)
    or coalesce(${opensOn} <= ${today} + 1 and (${closesOn} is null or ${closesOn} >= ${today}), false)`;
}
