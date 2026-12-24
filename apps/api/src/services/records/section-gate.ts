import type { Db, Tx } from '@citizenrun/db';
import { bodyMembers, priorMembershipsOf, recordBodies } from '@citizenrun/db/records';
import type { BodyMemberRow, PriorMembershipRow, RecordBodyRow } from '@citizenrun/db/records';
import { displayPersonName } from '@citizenrun/shared';
import type { PersonRecordCoverage } from '@citizenrun/shared';
import { bodyStageShown, personCoverage, recordShownForScope } from '@citizenrun/shared/record';
import type { RecordContext } from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import { resolvePerson } from '../people/resolve-person.ts';
import { recordScopesWithBodiesOf } from './record-scope.ts';
import type { PersonRecordScope } from './record-scope.ts';

// Whether a person's Record section shows, and what it rests on (E-REC-01 steps 1 and 2,
// L-record-visibility `personCoverage`). Every caller that needs "does this person's record show"
// reads it here, in a fixed number of statements whatever the number of people.

export type RecordSection = {
  person: {
    id: string;
    key: string;
    slug: string;
    name: string;
    claimedBy: string | null;
    toolsState: string | null;
  };
  scope: PersonRecordScope;
  /** Current seat bodies with coverage `votes` shown `listed` or `directed`, in body order. */
  bodies: RecordBodyRow[];
  /** Current seat bodies whose coverage is not `votes`. */
  fixedBodies: RecordBodyRow[];
  /** The person's member rows, by body id. */
  members: ReadonlyMap<string, BodyMemberRow>;
  /** Current seats of a type with a fixed state that no body covers. */
  fixedOffices: PersonRecordScope['fixedOffices'];
  /**
   * Earlier-office bodies: an ended membership in a `votes` body that is not a current seat's,
   * shown `listed` or `directed` by its own scope and stage; newest last day first, then `sort`.
   */
  priorBodies: Array<{ body: RecordBodyRow; member: PriorMembershipRow }>;
  /** For `documents_only` from a body: the first such body's minutes link; null otherwise. */
  minutesUrl: string | null;
  coverage: PersonRecordCoverage;
};

type PersonDbRow = {
  id: string;
  source_key: string;
  slug: string;
  name: string;
  claimed_by: string | null;
  tools_state: string | null;
};

/** A member's coverage in one body: no row or no roll call in service, an incomplete row, or covered. */
export function memberCoverageOf(
  row: BodyMemberRow | undefined,
): 'covered' | 'no_votes_yet' | 'incomplete' {
  if (row === undefined || row.rollCallsInService === 0) {
    return 'no_votes_yet';
  }
  return row.complete ? 'covered' : 'incomplete';
}

/** The people's own facts and the state whose candidate tools apply to each (L-person-resolve rule 4). */
async function peopleFacts(tx: Db | Tx, ids: readonly string[]): Promise<Map<string, PersonDbRow>> {
  // PB-13, as toolsStateOf: the latest candidacy's office, else a current seat's, first by `since`.
  // index: people_pkey, candidacies_person_election_key (person prefix), officeholders_person
  const rows = await tx.execute<PersonDbRow>(
    sql`select p.id, p.source_key, p.slug, p.name, p.claimed_by,
               coalesce(
                 (select o.state::text
                  from candidacies c
                  join elections e on e.id = c.election_id
                  join offices o on o.id = e.office_id
                  where c.person_id = p.id
                  order by e.election_date desc, c.id
                  limit 1),
                 (select o.state::text
                  from officeholders oh
                  join offices o on o.id = oh.office_id
                  where oh.person_id = p.id and oh.until is null
                  order by oh.since nulls last, oh.id
                  limit 1)) as tools_state
        from people p
        where p.id = any(${sql.param([...ids])}::uuid[])`,
    'objects',
  );
  return new Map(rows.map((row) => [row.id, row]));
}

function shownVotesBody(ctx: RecordContext, body: RecordBodyRow | undefined): boolean {
  return body !== undefined && body.coverage === 'votes' && bodyStageShown(ctx, body) !== 'off';
}

/**
 * The Record sections of the people who have one. A person is absent with no record scope, while
 * the scope's record does not show, or when nothing leaves a coverage (a sitting member whose
 * `votes` bodies are all shown `off`). No statement while `records_on` is off.
 */
export async function recordSectionsOf(
  tx: Db | Tx,
  ctx: RecordContext,
  personIds: readonly string[],
): Promise<Map<string, RecordSection>> {
  const sections = new Map<string, RecordSection>();
  if (!ctx.switches.recordsOn || personIds.length === 0) {
    return sections;
  }
  const { scopes, bodies: scopeBodies } = await recordScopesWithBodiesOf(tx, [
    ...new Set(personIds),
  ]);
  const shown = [...scopes].filter(([, scope]) => recordShownForScope(ctx, scope.scope));
  if (shown.length === 0) {
    return sections;
  }
  // The scope read returns every body a scope names, so the seat bodies need no read of their own.
  const bodyById = new Map(scopeBodies.map((body) => [body.id, body]));
  const votesBodyIds = new Set<string>();
  for (const [, scope] of shown) {
    if (scope.via === 'seat') {
      scope.bodyIds
        .filter((id) => shownVotesBody(ctx, bodyById.get(id)))
        .forEach((id) => votesBodyIds.add(id));
    }
  }
  const ids = shown.map(([id]) => id);
  // Earlier offices: ended memberships, less those in a body of one of the person's current seats.
  const priorRows = (await priorMembershipsOf(tx, ids)).filter((row) => {
    const scope = scopes.get(row.personId);
    return !(scope?.via === 'seat' && scope.bodyIds.includes(row.bodyId));
  });
  const unreadBodyIds = [...new Set(priorRows.map((row) => row.bodyId))].filter(
    (id) => !bodyById.has(id),
  );
  for (const body of await recordBodies(tx, { ids: unreadBodyIds })) {
    bodyById.set(body.id, body);
  }
  const memberRows = await bodyMembers(tx, ids, [...votesBodyIds]);
  const people = await peopleFacts(tx, ids);
  for (const [personId, scope] of shown) {
    const person = people.get(personId);
    if (person === undefined) {
      continue;
    }
    const seatBodies =
      scope.via === 'seat'
        ? scope.bodyIds.flatMap((id) => {
            const body = bodyById.get(id);
            return body === undefined ? [] : [body];
          })
        : [];
    const shownBodies = seatBodies.filter((body) => shownVotesBody(ctx, body));
    const fixedBodies = seatBodies.filter((body) => body.coverage !== 'votes');
    const members = new Map(
      memberRows.filter((row) => row.personId === personId).map((row) => [row.bodyId, row]),
    );
    // The first that applies: a votes body's member coverage, then a fixed body (by sort) or a
    // fixed office (by office type id), then a candidacy.
    const coverage = personCoverage({
      currentBodies: [
        ...fixedBodies.map((body) => ({ coverage: body.coverage, memberCoverage: null })),
        ...scope.fixedOffices.map((office) => ({
          coverage: office.coverage,
          memberCoverage: null,
        })),
        ...shownBodies.map((body) => ({
          coverage: body.coverage,
          memberCoverage: memberCoverageOf(members.get(body.id)),
        })),
      ],
      hasCandidacyInCoveredScope: scope.via === 'candidacy',
    });
    if (coverage === null) {
      continue;
    }
    const priorBodies = priorRows
      .filter((row) => row.personId === personId)
      .flatMap((member) => {
        const body = bodyById.get(member.bodyId);
        return body !== undefined && shownVotesBody(ctx, body) ? [{ body, member }] : [];
      });
    sections.set(personId, {
      person: {
        id: person.id,
        key: person.source_key,
        slug: person.slug,
        name: displayPersonName(person.name),
        claimedBy: person.claimed_by,
        toolsState: person.tools_state,
      },
      scope,
      bodies: shownBodies,
      fixedBodies,
      members,
      fixedOffices: scope.fixedOffices,
      priorBodies,
      // A fixed office type has no body and so no link.
      minutesUrl:
        coverage === 'documents_only'
          ? (fixedBodies.find(
              (body) => body.coverage === 'documents_only' && body.minutesUrl !== null,
            )?.minutesUrl ?? null)
          : null,
      coverage,
    });
  }
  return sections;
}

/**
 * The Record section of a person by id or slug (L-person-resolve: a merged person resolves to the
 * survivor; unknown and roster-only are `not_found`), or `not_found` when it does not show.
 */
export async function resolveRecordSection(
  tx: Db | Tx,
  ctx: RecordContext,
  idOrSlug: string,
): Promise<RecordSection | 'not_found'> {
  if (!ctx.switches.recordsOn) {
    return 'not_found';
  }
  const person = await resolvePerson(tx, idOrSlug);
  if (person === null) {
    return 'not_found';
  }
  return (await recordSectionsOf(tx, ctx, [person.id])).get(person.id) ?? 'not_found';
}
