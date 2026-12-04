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
import type { Tx } from '../client.ts';
import { ID_CHUNK, chunk } from './chunk.ts';

// PIPE-loader-completeness (R-073, P8-57): after the upsert of a full bundle, in the same
// transaction, each live office that changed in this load and each live office never labelled gets
// its completeness from officeCompleteness. Only a changed label is written, with a bundle_changes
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

/** The offices this load changed (its own row, one of its elections, or a track of one; a deleted track's election from `before`) and the live offices with no label. */
async function officesToCompute(tx: Tx, bundleId: string): Promise<string[]> {
  const b = sql`${bundleId}::uuid`;
  // index: bundle_changes_bundle; elections_pkey; filing_tracks_pkey; offices_pkey
  const rows = await tx.execute<{ office_id: string }>(
    sql`select (c.row_key ->> 'id')::uuid as office_id from bundle_changes c
         where c.bundle_id = ${b} and c.table_name = 'offices'
        union
        select e.office_id from bundle_changes c join elections e on e.id = (c.row_key ->> 'id')::uuid
         where c.bundle_id = ${b} and c.table_name = 'elections'
        union
        select e.office_id from bundle_changes c
          join elections e on e.id = coalesce(
            (select t.election_id from filing_tracks t where t.id = (c.row_key ->> 'id')::uuid),
            (c.before ->> 'election_id')::uuid)
         where c.bundle_id = ${b} and c.table_name = 'filing_tracks'
        union
        select o.id from offices o where o.completeness is null and o.retired_at is null
        order by 1`,
    'objects',
  );
  return rows.map((row) => row.office_id);
}

async function readOffices(tx: Tx, ids: readonly string[]): Promise<OfficeInput[]> {
  // index: offices_pkey; jurisdictions_pkey
  return tx.execute<OfficeInput>(
    sql`select o.id, o.placeholder, o.completeness, o.filing_fee_cents, o.signatures_required,
               o.where_to_file, o.pay_annual_cents, o.pay_amount_cents, o.field_meta, j.timezone
          from offices o join jurisdictions j on j.id = o.jurisdiction_id
         where o.id = any(${sql.param(ids)}::uuid[]) and o.retired_at is null
         order by o.id`,
    'objects',
  );
}

async function readElections(
  tx: Tx,
  ids: readonly string[],
): Promise<Map<string, ElectionDeadline[]>> {
  // The headline track is L-headline-deadline's: the earliest closing time, a null time last,
  // then the track name in byte order; its closes_on proof, else the track's own confidence.
  // index: elections_contest_key (office_id prefix); filing_tracks_track_key
  const rows = await tx.execute<ElectionInput>(
    sql`select e.office_id, e.election_date::text as election_date,
               e.filing_deadline::text as filing_deadline, e.kind, h.confidence as deadline_confidence
          from elections e
          left join lateral (
            select coalesce(t.field_meta -> 'closes_on' ->> 'confidence', t.confidence) as confidence
              from filing_tracks t
             where t.election_id = e.id and t.closes_on = e.filing_deadline
             order by t.closes_time nulls last, t.track collate "C"
             limit 1) h on true
         where e.office_id = any(${sql.param(ids)}::uuid[]) and e.retired_at is null`,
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
 * Writes offices.completeness for every office this load changed and every live office with none,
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
  for (const piece of chunk(await officesToCompute(tx, bundleId), ID_CHUNK)) {
    const rows = await readOffices(tx, piece);
    const elections = await readElections(tx, piece);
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
          update offices o set completeness = v.completeness, updated_at = ${at}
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
