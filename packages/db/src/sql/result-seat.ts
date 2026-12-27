import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';

// One contest is one office, day, kind, party and seat (T-results). A board can fill two seats on one
// day in two contests: each is a row of its own, and `seat` tells them apart. It is null where the
// office's vote of the day was one contest.

/** The seat a result's source key names in its fifth part; null for a key of four parts. */
export function seatOfResultKeySql(sourceKey: SQL): SQL {
  return sql`nullif(split_part(${sourceKey}, '|', 5), '')`;
}

/**
 * Whether the name of a seat is plainly a part of a board, told by its number or letter: `ward-1`,
 * `seat-b`. No such name is of a term cut short; any other can be.
 */
export function partOfBoardSeatSql(seat: SQL): SQL {
  return sql`(${seat} ~ '^(ward|district|seat|position|place)-([0-9]+[a-z]?|[a-z])$')`;
}

/**
 * Whether every voter of the office could vote in the contest of the row `r`. The voters of one ward
 * are not on file, so a share of the office's voters is stated only where the seat is not one of a part
 * of them: a seat named in another way than these is not known to be the whole office's.
 */
export function wholeElectorateSql(r: SQL): SQL {
  return sql`(${r}.seat is null
              or ${r}.seat ~ '^((seat|position|place|post)-|(at-large|short-term)(-|$))')`;
}

/** Whether the row `r` is of a term cut short, which its winner takes up apart from the full terms. */
export function shortTermSeatSql(r: SQL): SQL {
  return sql`coalesce(${r}.seat ~ '(^|-)short-term$', false)`;
}

/**
 * The order of one day's contests of an office where one of them speaks for the day: the closest. So
 * nobody is said to have run unopposed while another seat was fought over. The shared stageResults
 * sorts in the same order. A reader whose rows of one day can be of two parties as well passes `when`,
 * outside of which the order is by id alone.
 */
export function closestContestSql(r: SQL, when: SQL = sql`true`): SQL {
  return sql`(${when} and ${r}.contested is false),
             case when ${when} then ${r}.margin_votes end nulls last, ${r}.id`;
}
