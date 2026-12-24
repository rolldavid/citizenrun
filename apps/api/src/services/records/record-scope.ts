import {
  candidacyBodiesOf,
  fixedCandidacyOfficesOf,
  fixedSeatOfficesOf,
  recordBodies,
  seatBodiesOf,
} from '@citizenrun/db/records';
import type { FixedOfficeRow, RecordBodyRow } from '@citizenrun/db/records';
import type { Db, Tx } from '@citizenrun/db';
import { FIXED_STATE_BY_OFFICE_TYPE, fixedStateOf } from '@citizenrun/shared/record';

// The record scope of a person (L-record-visibility): the scope of the body of a current seat;
// else the state of the first current seat of a type with a fixed state that no body covers; else
// the body of the office of the newest non-withdrawn candidacy; else that office's state when its
// type has a fixed state and no body covers it; else none. The office rule is `bodyOfficesSql`'s;
// this file reads no switch, and callers apply L-record-visibility.

/** A current seat of a type with a fixed state that no body covers. */
export type FixedOffice = {
  officeId: string;
  officeTypeId: string;
  coverage: 'no_recorded_votes' | 'documents_only';
};

export type PersonRecordScope = {
  scope: string;
  /** `prior_office` is a section's only (`recordSectionsOf`): no read of this file gives it. */
  via: 'seat' | 'candidacy' | 'prior_office';
  bodyIds: string[];
  /** The person's fixed seat offices, by office type id, then office id; `[]` by candidacy. */
  fixedOffices: FixedOffice[];
};

/** The office types whose fixed state is not null. */
const FIXED_TYPES: readonly string[] = Object.entries(FIXED_STATE_BY_OFFICE_TYPE)
  .filter(([, state]) => state !== null)
  .map(([officeTypeId]) => officeTypeId);

function fixedOfficeOf(row: FixedOfficeRow): FixedOffice | null {
  const coverage = fixedStateOf(row.officeTypeId);
  return coverage === null
    ? null
    : { officeId: row.officeId, officeTypeId: row.officeTypeId, coverage };
}

function groupByPerson(rows: readonly FixedOfficeRow[]): Map<string, FixedOfficeRow[]> {
  const out = new Map<string, FixedOfficeRow[]>();
  for (const row of rows) {
    const list = out.get(row.personId) ?? [];
    list.push(row);
    out.set(row.personId, list);
  }
  return out;
}

/**
 * The record scopes of the people who have one, with the bodies they name (in `sort` order); at
 * most five statements whatever the number of people.
 */
export async function recordScopesWithBodiesOf(
  db: Db | Tx,
  personIds: readonly string[],
): Promise<{ scopes: Map<string, PersonRecordScope>; bodies: RecordBodyRow[] }> {
  const scopes = new Map<string, PersonRecordScope>();
  if (personIds.length === 0) {
    return { scopes, bodies: [] };
  }
  const seats = await seatBodiesOf(db, personIds);
  const fixedSeats = groupByPerson(await fixedSeatOfficesOf(db, personIds, FIXED_TYPES));
  const seated = new Set(seats.map((link) => link.personId));
  const byFixedSeat = personIds.filter((id) => !seated.has(id) && fixedSeats.has(id));
  const fixedSeated = new Set(byFixedSeat);
  const remaining = personIds.filter((id) => !seated.has(id) && !fixedSeated.has(id));
  const candidates = await candidacyBodiesOf(db, remaining);
  const byCandidacyBody = new Set(candidates.map((link) => link.personId));
  const fixedCandidacies = await fixedCandidacyOfficesOf(
    db,
    remaining.filter((id) => !byCandidacyBody.has(id)),
    FIXED_TYPES,
  );
  const links = [...seats, ...candidates];
  const bodies = await recordBodies(db, { ids: [...new Set(links.map((link) => link.bodyId))] });
  const bodyById = new Map(bodies.map((body) => [body.id, body]));
  const fixedOfficesOf = (personId: string): FixedOffice[] =>
    (fixedSeats.get(personId) ?? []).flatMap((row) => {
      const office = fixedOfficeOf(row);
      return office === null ? [] : [office];
    });
  // Both body reads order each person's links by the body's sort, so the first is the scope's body.
  for (const link of links) {
    const body = bodyById.get(link.bodyId);
    if (body === undefined) {
      continue;
    }
    const found = scopes.get(link.personId);
    if (found === undefined) {
      scopes.set(link.personId, {
        scope: body.scope,
        via: link.via,
        bodyIds: [body.id],
        fixedOffices: link.via === 'seat' ? fixedOfficesOf(link.personId) : [],
      });
    } else if (link.via === 'seat' && !found.bodyIds.includes(body.id)) {
      found.bodyIds.push(body.id);
    }
  }
  for (const personId of byFixedSeat) {
    // Ordered by office type id, then office id: the first fixed seat names the scope.
    const first = fixedSeats.get(personId)?.[0];
    if (first !== undefined) {
      scopes.set(personId, {
        scope: first.state,
        via: 'seat',
        bodyIds: [],
        fixedOffices: fixedOfficesOf(personId),
      });
    }
  }
  for (const row of fixedCandidacies) {
    // A candidate does not hold the office, so its fixed state is not theirs.
    scopes.set(row.personId, { scope: row.state, via: 'candidacy', bodyIds: [], fixedOffices: [] });
  }
  return { scopes, bodies };
}

/** The record scopes of the people who have one; at most five statements whatever the number. */
export async function recordScopesOf(
  db: Db | Tx,
  personIds: readonly string[],
): Promise<Map<string, PersonRecordScope>> {
  return (await recordScopesWithBodiesOf(db, personIds)).scopes;
}

/** The record scope of one person, or null when the person has none. */
export async function recordScopeOf(
  db: Db | Tx,
  personId: string,
): Promise<PersonRecordScope | null> {
  return (await recordScopesOf(db, [personId])).get(personId) ?? null;
}
