import { candidacyBodiesOf, recordBodies, seatBodiesOf } from '@citizenrun/db/records';
import type { Db, Tx } from '@citizenrun/db';

// The record scope of a person (L-record-visibility): the scope of the body of a current seat,
// else the body of the office of the newest non-withdrawn candidacy, else none. The office rule is
// `bodyOfficesSql`'s; this file reads no switch, and callers apply L-record-visibility.

export type PersonRecordScope = { scope: string; via: 'seat' | 'candidacy'; bodyIds: string[] };

/** The record scopes of the people who have one; three statements whatever the number of people. */
export async function recordScopesOf(
  db: Db | Tx,
  personIds: readonly string[],
): Promise<Map<string, PersonRecordScope>> {
  const scopes = new Map<string, PersonRecordScope>();
  if (personIds.length === 0) {
    return scopes;
  }
  const seats = await seatBodiesOf(db, personIds);
  const seated = new Set(seats.map((link) => link.personId));
  const candidates = await candidacyBodiesOf(
    db,
    personIds.filter((id) => !seated.has(id)),
  );
  const links = [...seats, ...candidates];
  const bodies = await recordBodies(db, { ids: [...new Set(links.map((link) => link.bodyId))] });
  const bodyById = new Map(bodies.map((body) => [body.id, body]));
  // Both reads order each person's links by the body's sort, so the first is the scope's body.
  for (const link of links) {
    const body = bodyById.get(link.bodyId);
    if (body === undefined) {
      continue;
    }
    const found = scopes.get(link.personId);
    if (found === undefined) {
      scopes.set(link.personId, { scope: body.scope, via: link.via, bodyIds: [body.id] });
    } else if (link.via === 'seat' && !found.bodyIds.includes(body.id)) {
      found.bodyIds.push(body.id);
    }
  }
  return scopes;
}

/** The record scope of one person, or null when the person has none. */
export async function recordScopeOf(
  db: Db | Tx,
  personId: string,
): Promise<PersonRecordScope | null> {
  return (await recordScopesOf(db, [personId])).get(personId) ?? null;
}
