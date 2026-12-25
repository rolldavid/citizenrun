import { personTakenDown } from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import { displayPersonName, fieldFamily, toFieldMeta, toPartyLabel } from '@citizenrun/shared';
import type { FieldMeta, PartyLabel, PartyProof, PersonSummary } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { toPersonPhoto } from '../../lib/media.ts';
import type { CivicReadContext } from './loaders.ts';

// L-person-resolve
export const MAX_MERGE_HOPS = 5;

type PersonDbRow = {
  id: string;
  slug: string;
  name: string;
  party: string | null;
  /** people.field_meta.party as stored: the proof of party (D-944). */
  partyMeta: unknown;
  /** parties.name of party; null when no row names the key. */
  partyName: string | null;
  photoKey: string | null;
  photoWidth: number | null;
  photoHeight: number | null;
  photoCredit: string | null;
  /** Decides whether the photo may be sent; never sent itself. */
  photoLicense: string | null;
  claimedBy: string | null;
  rosterOnly: boolean;
  retiredAt: string | null;
  mergedInto: string | null;
  /** A whole-row takedown keeps the person out: they have no summary (D-1124). */
  takenDown: boolean;
};

// A walk from a requested id: the survivor, a row still to read, or a chain that cannot resolve.
type Walk =
  | { kind: 'resolved'; row: PersonDbRow }
  | { kind: 'missing'; id: string }
  | { kind: 'unresolvable' };

async function readPeople(db: Db | Tx, ids: readonly string[]): Promise<PersonDbRow[]> {
  // index: people_pkey, parties_pkey
  return db.execute<PersonDbRow>(
    sql`select p.id, p.slug, p.name, p.party,
               p.field_meta -> 'party' as "partyMeta", pa.name as "partyName",
               p.photo_key as "photoKey", p.photo_width as "photoWidth",
               p.photo_height as "photoHeight", p.photo_credit as "photoCredit",
               p.photo_license as "photoLicense",
               p.claimed_by as "claimedBy", p.roster_only as "rosterOnly",
               to_char(p.retired_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "retiredAt",
               p.merged_into as "mergedInto",
               ${personTakenDown(sql`p.id`)} as "takenDown"
        from people p
        left join parties pa on pa.key = p.party
        where p.id = any(${sql.param(ids)}::uuid[])`,
    'objects',
  );
}

// Follows merged_into from `id` through the rows read so far, at most MAX_MERGE_HOPS hops; a cycle
// or a longer chain cannot resolve.
function walk(id: string, read: ReadonlyMap<string, PersonDbRow | null>): Walk {
  const seen = new Set<string>();
  let current = id;
  for (let hops = 0; ; hops += 1) {
    if (!read.has(current)) {
      return { kind: 'missing', id: current };
    }
    const row = read.get(current) ?? null;
    if (row === null) {
      return { kind: 'unresolvable' };
    }
    if (row.mergedInto === null) {
      return row.takenDown ? { kind: 'unresolvable' } : { kind: 'resolved', row };
    }
    seen.add(current);
    if (hops === MAX_MERGE_HOPS || seen.has(row.mergedInto)) {
      return { kind: 'unresolvable' };
    }
    current = row.mergedInto;
  }
}

/**
 * The surviving person of each id: merged people followed at most five hops; a longer chain, a
 * cycle, an unknown id, a survivor under a takedown and, unless asked for, a roster-only survivor
 * are left out.
 */
async function survivorRows(
  db: Db | Tx,
  input: { ids: readonly string[]; includeRosterOnly: boolean },
): Promise<Map<string, PersonDbRow>> {
  const requested = [...new Set(input.ids)];
  const survivors = new Map<string, PersonDbRow>();
  // A row read as absent is kept as null, so it is never read twice.
  const read = new Map<string, PersonDbRow | null>();
  let toRead = requested;
  // Round 1, then one round per hop: no merge costs one statement.
  for (let round = 0; round <= MAX_MERGE_HOPS && toRead.length > 0; round += 1) {
    const rows = await readPeople(db, toRead);
    for (const id of toRead) {
      read.set(id, null);
    }
    for (const row of rows) {
      read.set(row.id, row);
    }
    const missing = new Set<string>();
    for (const id of requested) {
      const step = walk(id, read);
      if (step.kind === 'missing') {
        missing.add(step.id);
      }
    }
    toRead = [...missing];
  }

  for (const id of requested) {
    const step = walk(id, read);
    if (step.kind !== 'resolved') {
      continue;
    }
    if (step.row.rosterOnly && !input.includeRosterOnly) {
      continue;
    }
    survivors.set(id, step.row);
  }
  return survivors;
}

/** The survivor's id, name and slug for each id, under the rules PersonSummary is read by. */
export async function personNames(
  db: Db | Tx,
  ids: readonly string[],
): Promise<Map<string, { id: string; name: string; slug: string }>> {
  const survivors = await survivorRows(db, { ids, includeRosterOnly: false });
  return new Map(
    [...survivors].map(([id, row]) => [
      id,
      { id: row.id, name: displayPersonName(row.name), slug: row.slug },
    ]),
  );
}

/** PersonSummary of each id (merged people resolved to the survivor, at most five hops; a longer chain, a cycle and a person under a takedown are left out); roster-only people only when asked. Keyed by the requested id. */
export async function personSummaryRows(
  db: Db | Tx,
  input: {
    ids: readonly string[];
    viewerId: string | null;
    includeRosterOnly: boolean;
    now: Date;
    ctx: CivicReadContext;
  },
): Promise<Map<string, PersonSummary>> {
  const result = new Map<string, PersonSummary>();
  const survivors = await survivorRows(db, input);
  if (survivors.size === 0) {
    return result;
  }

  const following = await viewerFollows(db, input.viewerId, [...survivors.values()]);
  for (const [id, row] of survivors) {
    const photo = await toPersonPhoto(row, input.ctx.media, input.now);
    result.set(id, {
      id: row.id,
      slug: row.slug,
      name: displayPersonName(row.name),
      party: row.party,
      partyLabel: ownPartyLabel(row, input.now, input.ctx),
      photo,
      photoCredit: photo === null ? null : row.photoCredit,
      claimed: row.claimedBy !== null,
      rosterOnly: row.rosterOnly,
      retiredAt: row.retiredAt,
      viewer: {
        following:
          following.has(`person:${row.id}`) ||
          (row.claimedBy !== null && following.has(`user:${row.claimedBy}`)),
      },
    });
  }
  return result;
}

/** A proof with no source: a key no field_meta entry proves. */
export const NO_PARTY_PROOF: PartyProof = { sourceUrl: null, checkedAt: null, conflict: false };

/** The PartyProof of a parsed field_meta entry: its source and check time, and whether another source disagrees. */
export function partyProofOf(meta: FieldMeta | null): PartyProof {
  if (meta === null) {
    return NO_PARTY_PROOF;
  }
  return { sourceUrl: meta.sourceUrl, checkedAt: meta.checkedAt, conflict: meta.conflict !== null };
}

/** The person's own PartyLabel (L-party-label without an office, so never `nonpartisan`). */
function ownPartyLabel(row: PersonDbRow, now: Date, ctx: CivicReadContext): PartyLabel {
  let meta: FieldMeta | null = null;
  if (row.party !== null && row.partyMeta !== null && row.partyMeta !== undefined) {
    meta = toFieldMeta(row.partyMeta, { family: fieldFamily('people', 'party'), now });
    if (meta === null) {
      ctx.log.warn('civic.field_meta_invalid', { column: 'party' });
    }
  }
  return toPartyLabel({
    partyKey: row.party,
    officePartisan: undefined,
    names:
      row.party === null || row.partyName === null
        ? new Map<string, string>()
        : new Map([[row.party, row.partyName]]),
    proof: partyProofOf(meta),
    now,
  });
}

// The viewer's follows of these people and of the users who claimed them, as `<type>:<id>`.
async function viewerFollows(
  db: Db | Tx,
  viewerId: string | null,
  people: readonly PersonDbRow[],
): Promise<Set<string>> {
  if (viewerId === null) {
    return new Set();
  }
  const personIds = [...new Set(people.map((row) => row.id))];
  const claimedBy = [
    ...new Set(people.flatMap((row) => (row.claimedBy === null ? [] : [row.claimedBy]))),
  ];
  // index: follows_pkey
  const rows = await db.execute<{ targetType: string; targetId: string }>(
    sql`select target_type as "targetType", target_id as "targetId"
        from follows
        where follower_id = ${viewerId}::uuid
          and ((target_type = 'person' and target_id = any(${sql.param(personIds)}::uuid[]))
            or (target_type = 'user' and target_id = any(${sql.param(claimedBy)}::uuid[])))`,
    'objects',
  );
  return new Set(rows.map((row) => `${row.targetType}:${row.targetId}`));
}
