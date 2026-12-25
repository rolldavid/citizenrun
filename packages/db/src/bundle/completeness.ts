import {
  FieldMetaMapSchema,
  actOnValue,
  localDateTimeIn,
  nextElectionDeadline,
  officeCompleteness,
  payValue,
} from '@citizenrun/shared';
import type { Completeness, ElectionDeadline, FieldMetaMap } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Tx } from '../client.ts';
import { withoutCheckTimes } from './check-dates.ts';
import { ID_CHUNK } from './chunk.ts';
import { HOLD_TODAY_ZONE } from './holds.ts';

// PIPE-loader-completeness (P8-57): after the upsert of a full bundle, in the same
// transaction, each live office that changed in this load, each one an election of which stopped
// being fileable since the last load and each live office never labelled gets its completeness from
// officeCompleteness. Only a changed label is written, with a bundle_changes
// row whose `before` holds only completeness, so a revert puts the old label back. changed_at is
// never touched (completeness is not a material change), and next_election_id is never read: the
// scorer writes it after the load.

type OfficeInput = {
  id: string;
  placeholder: boolean;
  completeness: Completeness | null;
  filing_fee_cents: number | null;
  signatures_required: number | null;
  where_to_file: string | null;
  pay_annual_cents: number | null;
  pay_amount_cents: number | null;
  field_meta: unknown;
  timezone: string | null;
};

type ElectionInput = {
  office_id: string;
  election_date: string;
  filing_deadline: string | null;
  kind: NonNullable<ElectionDeadline['kind']>;
  deadline_confidence: ElectionDeadline['deadlineConfidence'];
};

const DAY_MS = 24 * 60 * 60 * 1000;
/** How far back a passed deadline is looked for when no load tells when the labels were last right. */
const NO_LOAD_DAYS = 7;

/**
 * The days on which an election may have stopped being fileable since the labels were last worked
 * out, by the newest load whose rows are in place: a revert puts back the labels of the one before.
 * A day more at each end covers every zone, and a load that ran past midnight.
 */
async function passedDays(tx: Tx, now: Date): Promise<{ from: string; to: string }> {
  const [last] = await tx.execute<{ ms: number | null }>(
    sql`select (extract(epoch from max(loaded_at)) * 1000)::float8 as ms from data_bundles
        where kind = 'full'`,
    'objects',
  );
  const since = last?.ms ?? now.getTime() - NO_LOAD_DAYS * DAY_MS;
  const dayOf = (ms: number): string => localDateTimeIn(HOLD_TODAY_ZONE, new Date(ms)).date;
  return { from: dayOf(since - DAY_MS), to: dayOf(now.getTime() + DAY_MS) };
}

/**
 * Lists the offices to label in `load_label_offices`, numbered in the order their rows lie on disk:
 * the offices this load changed (its own row, one of its elections, or a track of one; a deleted
 * track's election from `before`), those with an election whose filing deadline, or whose day when
 * it has no deadline, passed since the last load, and the live offices with no label. Returns how
 * many.
 */
async function officesToCompute(tx: Tx, now: Date): Promise<number> {
  const { from, to } = await passedDays(tx, now);
  await tx.execute(
    sql`create temp table load_label_offices (n int primary key, office_id uuid not null) on commit drop`,
  );
  // index: elections_pkey; offices_pkey; elections_deadline; elections_date
  const [row] = await tx.execute<{ n: number }>(
    sql`with changed_elections as (
          select distinct c.election_id as id from load_label_changes c
           where c.election_id is not null),
        ids as (
          select c.office_id from load_label_changes c where c.office_id is not null
          union
          select e.office_id from changed_elections c join elections e on e.id = c.id
          union
          select e.office_id from elections e
           where e.filing_deadline between ${from}::date and ${to}::date
          union
          select e.office_id from elections e
           where e.election_date between ${from}::date and ${to}::date and e.filing_deadline is null
          union
          select o.id from offices o where o.completeness is null and o.retired_at is null),
        ins as (
          insert into load_label_offices (n, office_id)
          select row_number() over (order by o.ctid), o.id
            from ids join offices o on o.id = ids.office_id
           where o.retired_at is null
          returning 1)
        select count(*)::int as n from ins`,
    'objects',
  );
  await tx.execute(sql`analyze load_label_offices`);
  return row?.n ?? 0;
}

/**
 * Lists what this load's change rows of offices, elections and tracks touch in `load_label_changes`:
 * an office or an election a line. A row that moved to another parent counts for the one it left too.
 * `fact` is false for an update that moved nothing but check times, and for an office's own row,
 * whose write time the upsert has moved.
 */
async function gatherChanges(tx: Tx, bundleId: string): Promise<void> {
  const b = sql`${bundleId}::uuid`;
  // The planner knows nothing yet of the rows this load recorded; listed here with statistics, a
  // nationwide load's tracks and elections are joined in one pass and not looked up one by one.
  await tx.execute(
    sql`create temp table load_label_changes (office_id uuid, election_id uuid, fact boolean not null) on commit drop`,
  );
  // `before` holds the columns that changed. A proof is compared without its check times.
  const factOf = (alias: SQL): SQL => sql`(c.op <> 'update'
    or c.before - '{checked_at,field_meta}'::text[] <> '{}'::jsonb
    or (c.before ? 'field_meta' and ${withoutCheckTimes(sql`c.before -> 'field_meta'`)}
          is distinct from ${withoutCheckTimes(sql`${alias}.field_meta`)}))`;
  // index: bundle_changes_bundle; elections_pkey; filing_tracks_pkey
  await tx.execute(
    sql`insert into load_label_changes (office_id, election_id, fact)
        select (c.row_key ->> 'id')::uuid, null::uuid, false
          from bundle_changes c
         where c.bundle_id = ${b} and c.table_name = 'offices'
        union all
        select null, e.id, ${factOf(sql`e`)}
          from bundle_changes c join elections e on e.id = (c.row_key ->> 'id')::uuid
         where c.bundle_id = ${b} and c.table_name = 'elections'
        union all
        select (c.before ->> 'office_id')::uuid, null, true
          from bundle_changes c
         where c.bundle_id = ${b} and c.table_name = 'elections'
           and c.before ->> 'office_id' is not null
        union all
        select null, t.election_id, ${factOf(sql`t`)}
          from bundle_changes c join filing_tracks t on t.id = (c.row_key ->> 'id')::uuid
         where c.bundle_id = ${b} and c.table_name = 'filing_tracks'
        union all
        select null, (c.before ->> 'election_id')::uuid, true
          from bundle_changes c
         where c.bundle_id = ${b} and c.table_name = 'filing_tracks'
           and c.before ->> 'election_id' is not null`,
  );
  await tx.execute(sql`analyze load_label_changes`);
}

/**
 * Moves the write time of every office a fact of whose elections or tracks changed, or whose place
 * changed its time zone, as a change of its own row does: its calendar takes the sequence from it
 * (L-ics). Never back.
 */
async function touchOffices(tx: Tx, bundleId: string, now: Date): Promise<void> {
  const at = sql`${now.toISOString()}::timestamptz`;
  // index: elections_pkey; offices_pkey; bundle_changes_bundle; offices_jurisdiction
  await tx.execute(
    sql`update offices o set updated_at = ${at}
          from (select e.office_id
                  from load_label_changes c join elections e on e.id = c.election_id
                 where c.fact
                union
                select c.office_id
                  from load_label_changes c
                 where c.fact and c.office_id is not null
                union
                select o2.id
                  from bundle_changes c
                  join offices o2 on o2.jurisdiction_id = (c.row_key ->> 'id')::uuid
                 where c.bundle_id = ${bundleId}::uuid and c.table_name = 'jurisdictions'
                   and c.op = 'update' and c.before ? 'timezone') x
         where o.id = x.office_id and o.updated_at < ${at}`,
  );
}

/**
 * The live elections of those offices with their headline deadline, read in one pass of the two
 * tables into `load_label_elections`; an id at a time they are read in random order, which on a
 * nationwide load takes most of the step.
 */
async function gatherElections(tx: Tx): Promise<void> {
  await tx.execute(
    sql`create temp table load_label_elections (
          n int not null, office_id uuid not null, election_date date not null, filing_deadline date,
          kind text not null, deadline_confidence text) on commit drop`,
  );
  // The headline track is L-headline-deadline's: the earliest closing time, a null time last,
  // then the track name in byte order; its closes_on proof, else the track's own confidence.
  // index: elections_contest_key (office_id prefix); filing_tracks_track_key
  await tx.execute(
    sql`insert into load_label_elections (n, office_id, election_date, filing_deadline, kind, deadline_confidence)
        select n, office_id, election_date, filing_deadline, kind, confidence from (
          select distinct on (e.id) l.n, e.office_id, e.election_date, e.filing_deadline, e.kind,
                 coalesce(t.field_meta -> 'closes_on' ->> 'confidence', t.confidence) as confidence
            from load_label_offices l
            join elections e on e.office_id = l.office_id and e.retired_at is null
            left join filing_tracks t on t.election_id = e.id and t.closes_on = e.filing_deadline
           order by e.id, t.closes_time nulls last, t.track collate "C") h
         order by n`,
  );
  await tx.execute(sql`create index on load_label_elections (n)`);
  await tx.execute(sql`analyze load_label_elections`);
}

async function readOffices(tx: Tx, first: number, last: number): Promise<OfficeInput[]> {
  // index: load_label_offices_pkey; offices_pkey; jurisdictions_pkey
  return tx.execute<OfficeInput>(
    sql`select o.id, o.placeholder, o.completeness, o.filing_fee_cents, o.signatures_required,
               o.where_to_file, o.pay_annual_cents, o.pay_amount_cents, o.field_meta, j.timezone
          from load_label_offices l
          join offices o on o.id = l.office_id
          join jurisdictions j on j.id = o.jurisdiction_id
         where l.n between ${first} and ${last}
         order by l.n`,
    'objects',
  );
}

async function readElections(
  tx: Tx,
  first: number,
  last: number,
): Promise<Map<string, ElectionDeadline[]>> {
  // index: load_label_elections_n_idx
  const rows = await tx.execute<ElectionInput>(
    sql`select office_id, election_date::text as election_date,
               filing_deadline::text as filing_deadline, kind, deadline_confidence
          from load_label_elections
         where n between ${first} and ${last}`,
    'objects',
  );
  const byOffice = new Map<string, ElectionDeadline[]>();
  for (const row of rows) {
    const list = byOffice.get(row.office_id) ?? [];
    list.push({
      electionDate: row.election_date,
      filingDeadline: row.filing_deadline,
      deadlineConfidence: row.deadline_confidence,
      kind: row.kind,
    });
    byOffice.set(row.office_id, list);
  }
  return byOffice;
}

/** The stored proofs of an office; a map that does not parse counts as no proof (every known value low). */
function metaOf(value: unknown): FieldMetaMap {
  const parsed = FieldMetaMapSchema.safeParse(value ?? {});
  return parsed.success ? parsed.data : {};
}

/** The label officeCompleteness gives an office on `today`, its jurisdiction's calendar day. */
function labelOf(
  office: OfficeInput,
  elections: readonly ElectionDeadline[],
  now: Date,
): Completeness {
  const meta = metaOf(office.field_meta);
  const today = localDateTimeIn(office.timezone, now).date;
  return officeCompleteness({
    placeholder: office.placeholder,
    filingFee: actOnValue(office.filing_fee_cents, meta.filing_fee_cents),
    signatures: actOnValue(office.signatures_required, meta.signatures_required),
    whereToFile: actOnValue(office.where_to_file, meta.where_to_file),
    pay: payValue(
      { value: office.pay_annual_cents, meta: meta.pay_annual_cents },
      { value: office.pay_amount_cents, meta: meta.pay_amount_cents },
    ),
    filingDeadline: nextElectionDeadline(elections, today),
  });
}

/**
 * Writes offices.completeness for every office this load changed, every one with an election that
 * stopped being fileable since the last load and every live office with none,
 * after the upsert and L-headline-deadline, inside the load's transaction. Full bundles only.
 * Returns the offices computed and those whose label changed.
 */
export async function writeCompleteness(
  tx: Tx,
  bundleId: string,
  now: Date,
): Promise<{ offices: number; changed: number }> {
  let offices = 0;
  let changed = 0;
  await gatherChanges(tx, bundleId);
  await touchOffices(tx, bundleId, now);
  const total = await officesToCompute(tx, now);
  if (total > 0) {
    await gatherElections(tx);
  }
  for (let first = 1; first <= total; first += ID_CHUNK) {
    const last = first + ID_CHUNK - 1;
    const rows = await readOffices(tx, first, last);
    const elections = await readElections(tx, first, last);
    const ids: string[] = [];
    const values: Completeness[] = [];
    const old: (Completeness | null)[] = [];
    for (const office of rows) {
      const value = labelOf(office, elections.get(office.id) ?? [], now);
      if (value !== office.completeness) {
        ids.push(office.id);
        values.push(value);
        old.push(office.completeness);
      }
    }
    offices += rows.length;
    if (ids.length === 0) {
      continue;
    }
    const at = sql`${now.toISOString()}::timestamptz`;
    // index: offices_pkey
    await tx.execute(
      sql`with v(id, completeness, old) as (
            select * from unnest(${sql.param(ids)}::uuid[], ${sql.param(values)}::text[], ${sql.param(old)}::text[]))
          update offices o set completeness = v.completeness,
                               updated_at = greatest(o.updated_at, ${at})
            from v where o.id = v.id and o.completeness is distinct from v.completeness`,
    );
    await tx.execute(
      sql`insert into bundle_changes (bundle_id, table_name, row_key, op, before)
          select ${bundleId}::uuid, 'offices', jsonb_build_object('id', v.id::text), 'update',
                 jsonb_build_object('completeness', v.old)
            from unnest(${sql.param(ids)}::uuid[], ${sql.param(old)}::text[]) as v(id, old)`,
    );
    changed += ids.length;
  }
  return { offices, changed };
}
