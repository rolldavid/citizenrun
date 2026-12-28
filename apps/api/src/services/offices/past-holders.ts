import {
  governmentEndedOnSql,
  pastHolderSuppressed,
  personTakenDown,
  standingPerson,
} from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import {
  addressOf,
  ApiError,
  clearlyAfter,
  displayPersonName,
  fieldFamily,
  kebab,
  lastDayOf,
  localDateTimeIn,
  mayBeOneHolder,
  PAST_FIRST_YEAR,
  PAST_HOLDERS_FIRST,
  sendableAddress,
  toFieldMeta,
} from '@citizenrun/shared';
import type { OfficeDetail, Page, PastHolderView } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Deps } from '../../deps.ts';
import { decodeCursor, encodeCursor } from '../../lib/cursor.ts';
import { GOVERNMENT_SITES_SQL, ownSitesSql } from '../civic/own-site.ts';
import { personNames } from '../civic/person-summary.ts';
import { nicknamePairsOf } from './incoming-winners.ts';
import { holderNameProof } from './office-detail.ts';
import { resolveOfficeById } from './resolve-office.ts';
import { takenDownNames } from './taken-down-names.ts';
import { mayBePerson, wordsOfNames } from './winner-names.ts';

// Who held an office before: the seats with a last day (T-officeholders) and the terms known from lists
// and registers (T-office_past_terms), as one list, the newest first. A name without a page stands
// alone. Whoever holds the office today is not on it, nor is anybody a takedown keeps out.

/** The most rows read for one office; no office has as many. */
const ROWS_MAX = 5000;
/** How much of a name decides between two terms of the same days. */
const NAME_KEY_MAX = 40;
/** Sorts a term whose last day cannot be read after every other. */
const NO_DAY = '0001-01-01';

type Row = Omit<PastHolderView, 'person' | 'sourceWithheld'> & {
  personId: string | null;
  officeKey: string;
  /** For a seat: officeholders.field_meta as stored, which has its proofs. */
  fieldMeta: unknown;
  ownSites: string[] | null;
  governmentSites: string[] | null;
};

type Holder = { personId: string; name: string };

/** The cursor of the list: the days and the name of the last row, and its id (L-cursor). */
const PastHolderCursorSchema = z.object({
  s: z.tuple([z.iso.date(), z.iso.date().nullable(), z.string().max(NAME_KEY_MAX)]),
  i: z.uuid(),
});

type Key = z.infer<typeof PastHolderCursorSchema>;

function keyOf(row: Pick<Row, 'id' | 'name' | 'firstListed' | 'lastListed'>): Key {
  return {
    s: [
      lastDayOf(row.lastListed, PAST_FIRST_YEAR) ?? NO_DAY,
      row.firstListed === null ? null : lastDayOf(row.firstListed, PAST_FIRST_YEAR),
      kebab(row.name).slice(0, NAME_KEY_MAX),
    ],
    i: row.id,
  };
}

/** The later last day first, then the later first day, then by name; a first day not known comes last. */
function newestFirst(a: Key, b: Key): number {
  const later = (x: string | null, y: string | null): number =>
    x === y ? 0 : (x ?? '') > (y ?? '') ? -1 : 1;
  const order = (x: string, y: string): number => (x === y ? 0 : x < y ? -1 : 1);
  return later(a.s[0], b.s[0]) || later(a.s[1], b.s[1]) || order(a.s[2], b.s[2]) || order(a.i, b.i);
}

async function readRows(db: Db, officeId: string, today: string): Promise<Row[]> {
  const governmentEndedOn = governmentEndedOnSql('j', sql`${today}::date`);
  // index: office_past_terms_office; officeholders_office; people_pkey, offices_pkey, jurisdictions_pkey;
  // suppressions_target_key (prefix)
  return db.execute<Row>(
    sql`select t.id, t.name, p.id as "personId", t.seat_label as "seatLabel",
               t.first_listed as "firstListed", t.last_listed as "lastListed",
               t.next_listed as "nextListed", t.basis, t.chosen,
               t.source_url as "sourceUrl", t.next_source_url as "nextSourceUrl", t.quote,
               to_char(t.checked_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "checkedAt",
               o.source_key as "officeKey", null::jsonb as "fieldMeta",
               null::text[] as "ownSites", null::text[] as "governmentSites"
        from office_past_terms t
        join offices o on o.id = t.office_id
        left join people p on p.id = ${standingPerson(sql`t.person_id`)}
        where t.office_id = ${officeId}::uuid
          and not ${pastHolderSuppressed(sql`t.source_key`)}
          and (p.id is null
               or not (${personTakenDown(sql`p.id`)}
                       or exists (select 1 from suppressions x
                                  where x.target_table = 'officeholders' and x.field = '*'
                                    and starts_with(x.target_key, o.source_key || '|' || p.source_key || '|'))))
        union all
        select oh.id, p.name, oh.person_id, oh.seat_label, oh.since::text, oh.until::text, null, 'seat',
               null, null, null, null, null, o.source_key, oh.field_meta,
               ${ownSitesSql(sql`oh.person_id`)}, ${GOVERNMENT_SITES_SQL}
        from officeholders oh
        join people p on p.id = oh.person_id
        join offices o on o.id = oh.office_id
        join jurisdictions j on j.id = o.jurisdiction_id
        cross join lateral (select ${governmentEndedOn} as ended_on) g
        where oh.office_id = ${officeId}::uuid
          and oh.until < ${today}::date and oh.until is distinct from g.ended_on
          and not ${personTakenDown(sql`oh.person_id`)}
        limit ${ROWS_MAX}`,
    'objects',
  );
}

/**
 * Everybody on file as a holder of the office today, one whose term ran out included, and the last
 * holders of an office whose government has ended.
 */
async function readHolders(db: Db, officeId: string, today: string): Promise<Holder[]> {
  const governmentEndedOn = governmentEndedOnSql('j', sql`${today}::date`);
  // index: officeholders_office, people_pkey, offices_pkey, jurisdictions_pkey
  return db.execute<Holder>(
    sql`select oh.person_id as "personId", p.name
        from officeholders oh
        join people p on p.id = oh.person_id
        join offices o on o.id = oh.office_id
        join jurisdictions j on j.id = o.jurisdiction_id
        where oh.office_id = ${officeId}::uuid
          and (oh.until is null or oh.until >= ${today}::date or oh.until = ${governmentEndedOn})`,
    'objects',
  );
}

/** Whether the term is one that a seat with its last day tells already. */
function toldBySeat(term: Row, seats: readonly Row[]): boolean {
  return seats.some(
    (seat) =>
      (term.personId === null
        ? mayBeOneHolder(seat.name, term.name)
        : term.personId === seat.personId) &&
      !clearlyAfter(term.lastListed, seat.lastListed) &&
      (seat.firstListed === null || !clearlyAfter(seat.firstListed, term.lastListed)),
  );
}

/** Every past holder of the office who may be named, the newest first. */
async function pastHolderRows(db: Db, officeId: string, today: string): Promise<Row[]> {
  const read = await readRows(db, officeId, today);
  const officeKey = read[0]?.officeKey;
  // Nearly every office stops here, before its holders and the takedowns are read.
  if (officeKey === undefined) {
    return [];
  }
  const [holders, takenDown] = await Promise.all([
    readHolders(db, officeId, today),
    takenDownNames(db, officeKey),
  ]);
  const hidden = takenDown ?? [];
  const named = read.filter((row) => row.personId === null).map((row) => row.name);
  const nicknames =
    named.length === 0 || hidden.length === 0
      ? new Set<string>()
      : await nicknamePairsOf(db, wordsOfNames(named, hidden));
  const seats = read.filter((row) => row.basis === 'seat');
  return read
    .filter(
      (row) =>
        !holders.some(
          (holder) => holder.personId === row.personId || mayBeOneHolder(holder.name, row.name),
        ) &&
        // A name without a page can be that of anybody a takedown keeps out.
        (row.personId !== null ||
          (takenDown !== null &&
            !hidden.some((person) => mayBePerson(row.name, person, nicknames)))) &&
        (row.basis === 'seat' || !toldBySeat(row, seats)),
    )
    .sort((a, b) => newestFirst(keyOf(a), keyOf(b)));
}

/** The page a seat's last day was read on, else the one its holder's name was. */
function seatSource(
  row: Row,
  now: Date,
): Pick<PastHolderView, 'sourceUrl' | 'sourceWithheld' | 'checkedAt'> {
  const stored = row.fieldMeta as { until?: unknown } | null;
  const proof =
    toFieldMeta(stored?.until, { family: fieldFamily('officeholders', 'until'), now }) ??
    holderNameProof(row.fieldMeta, {
      now,
      ownSites: row.ownSites ?? [],
      governmentSites: row.governmentSites ?? [],
    }).proof;
  return {
    sourceUrl: proof?.sourceUrl ?? null,
    sourceWithheld: proof?.sourceWithheld === true,
    checkedAt: proof?.checkedAt ?? null,
  };
}

async function views(db: Db, rows: readonly Row[], now: Date): Promise<PastHolderView[]> {
  const people = await personNames(
    db,
    rows.flatMap((row) => row.personId ?? []),
  );
  return rows.map((row) => {
    const person = row.personId === null ? undefined : people.get(row.personId);
    const { sourceUrl, sourceWithheld = false } = addressOf(row.sourceUrl);
    return {
      id: row.id,
      name: person?.name ?? displayPersonName(row.name),
      person: person === undefined ? null : { id: person.id, slug: person.slug },
      seatLabel: row.seatLabel,
      firstListed: row.firstListed,
      lastListed: row.lastListed,
      nextListed: row.nextListed,
      basis: row.basis,
      chosen: row.chosen,
      nextSourceUrl: sendableAddress(row.nextSourceUrl),
      quote: row.quote,
      ...(row.basis === 'seat'
        ? seatSource(row, now)
        : { sourceUrl, sourceWithheld, checkedAt: row.checkedAt }),
    };
  });
}

async function pageOf(
  db: Db,
  rows: readonly Row[],
  input: { after: Key | null; limit: number; now: Date },
): Promise<Page<PastHolderView>> {
  const { after } = input;
  const rest = after === null ? rows : rows.filter((row) => newestFirst(keyOf(row), after) > 0);
  const page = rest.slice(0, input.limit);
  const last = page.at(-1);
  return {
    items: await views(db, page, input.now),
    nextCursor:
      last !== undefined && rest.length > page.length
        ? encodeCursor(PastHolderCursorSchema, keyOf(last))
        : null,
  };
}

/** The first past holders of an office, how many there are and where the next page begins. */
export async function loadPastHolders(
  db: Db,
  input: { officeId: string; today: string; now: Date },
): Promise<OfficeDetail['pastHolders']> {
  const rows = await pastHolderRows(db, input.officeId, input.today);
  const page = await pageOf(db, rows, { after: null, limit: PAST_HOLDERS_FIRST, now: input.now });
  return { ...page, count: rows.length };
}

/** One page of the past holders of an office. */
export async function listOfficePastHolders(
  deps: Deps,
  input: { officeId: string; cursor: string | null; limit: number; now: Date },
): Promise<Page<PastHolderView>> {
  const after = input.cursor === null ? null : decodeCursor(PastHolderCursorSchema, input.cursor);
  const office = await resolveOfficeById(deps.db, input.officeId);
  if (office === null) {
    throw new ApiError('not_found');
  }
  const today = localDateTimeIn(office.timezone, input.now).date;
  const rows = await pastHolderRows(deps.db, office.id, today);
  return pageOf(deps.db, rows, { after, limit: input.limit, now: input.now });
}
