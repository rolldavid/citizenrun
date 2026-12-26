import type { Db, Tx } from '@citizenrun/db';
import {
  bodyMembers,
  peopleSeatedOutsideTypes,
  priorMembershipsOf,
  recordBodies,
} from '@citizenrun/db/records';
import type { BodyMemberRow, PriorMembershipRow, RecordBodyRow } from '@citizenrun/db/records';
import { displayPersonName } from '@citizenrun/shared';
import type { PersonRecordCoverage } from '@citizenrun/shared';
import {
  bodyStageShown,
  ownWordsShown,
  personCoverage,
  recordShownForScope,
} from '@citizenrun/shared/record';
import type { ClaimKind, RecordContext } from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import { resolvePerson } from '../people/resolve-person.ts';
import { FIXED_TYPES, recordScopesWithBodiesOf } from './record-scope.ts';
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
  /**
   * The scope of the person's seat or candidacy, shown or not (`ownScopeOf` is the scope that
   * shows); null for a person with neither. An earlier office never gives it.
   */
  scope: PersonRecordScope | null;
  /**
   * True when the person has a seat or candidacy whose own record does not show, so that only the
   * earlier offices' votes do: nothing here says a word about the current one, and own words,
   * replies, topic lines and executive acts do not show.
   */
  currentWithheld: boolean;
  /** Current seat bodies with coverage `votes` shown `listed` or `directed`, in body order. */
  bodies: RecordBodyRow[];
  /** Current seat bodies whose coverage is not `votes`. */
  fixedBodies: RecordBodyRow[];
  /** The person's member rows, by body id. */
  members: ReadonlyMap<string, BodyMemberRow>;
  /** The person's coverage in each body of `bodies`, by body id. */
  memberCoverage: ReadonlyMap<string, MemberCoverage>;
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

export type MemberCoverage = 'covered' | 'no_votes_yet' | 'incomplete';

/** A member's coverage in one body: no row or no roll call in service, an incomplete row, or covered. */
export function memberCoverageOf(row: BodyMemberRow | undefined): MemberCoverage {
  if (row === undefined || row.rollCallsInService === 0) {
    return 'no_votes_yet';
  }
  return row.complete ? 'covered' : 'incomplete';
}

/**
 * The people's own facts and the state whose candidate tools apply to each (L-person-resolve rule
 * 4). A roster-only person has no profile (D-316), so none is returned.
 */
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
        where p.id = any(${sql.param([...ids])}::uuid[]) and not p.roster_only`,
    'objects',
  );
  return new Map(rows.map((row) => [row.id, row]));
}

function shownVotesBody(ctx: RecordContext, body: RecordBodyRow | undefined): boolean {
  return body !== undefined && body.coverage === 'votes' && bodyStageShown(ctx, body) !== 'off';
}

/** Whether the section shows the person's seat or candidacy, not an earlier office alone. */
export function currentOfficeShown(section: RecordSection): boolean {
  return section.scope !== null && !section.currentWithheld;
}

/**
 * The scope own words, replies, topic lines and executive acts follow: the seat's or candidacy's
 * while the section shows it, else null. An earlier office gives votes and nothing else.
 */
export function ownScopeOf(section: RecordSection): string | null {
  return currentOfficeShown(section) ? (section.scope?.scope ?? null) : null;
}

/** Whether the person's own words show in the section: they follow the seat or candidacy it shows. */
export function ownWordsInSection(ctx: RecordContext, section: RecordSection): boolean {
  return ownWordsShown(ctx, ownScopeOf(section));
}

/**
 * Whether the section's lists hold a vote of the person: one in a current body or an earlier
 * office's, inside the days of a membership that has ended (as `personLabelledVotes` reads them).
 */
export function voteInSection(
  section: RecordSection,
  vote: { bodyId: string; voteDate: string },
): boolean {
  const prior = section.priorBodies.find(({ body }) => body.id === vote.bodyId);
  if (prior === undefined && !section.bodies.some((body) => body.id === vote.bodyId)) {
    return false;
  }
  const member = prior?.member ?? section.members.get(vote.bodyId);
  return (
    member === undefined ||
    member.isCurrent ||
    (member.lastDay !== null && vote.voteDate >= member.firstDay && vote.voteDate <= member.lastDay)
  );
}

/**
 * Whether a claim's body is one the section shows for its kind: a current body, or an earlier
 * office's for a claim on votes. Sponsored measures of an earlier office are not shown.
 */
export function claimInSection(
  section: RecordSection,
  claim: { bodyKey: string; kind: ClaimKind },
): boolean {
  return (
    section.bodies.some((body) => body.sourceKey === claim.bodyKey) ||
    (claim.kind !== 'sponsorship' &&
      section.priorBodies.some(({ body }) => body.sourceKey === claim.bodyKey))
  );
}

/** The Record sections of the people a page lists, and whose votes it says nothing of. */
export type RecordStandings = {
  sections: ReadonlyMap<string, RecordSection>;
  /**
   * The people without votes to show for a reason of ours or of the office, so that "not known" is
   * untrue of them (INV-76): votes held and not shown, or no office that casts any. Empty while
   * `records_on` is off, when it is so of everyone.
   */
  votesOff: ReadonlySet<string>;
};

/**
 * `recordSectionsOf` with the people of whose votes nothing is said: those in a seat, a race or an
 * earlier office whose scope or body is not shown, a roster-only person whose votes are on file, and
 * those whose every current office is of a kind that casts no recorded votes. At most one statement
 * more than the sections.
 */
export async function recordStandingsOf(
  tx: Db | Tx,
  ctx: RecordContext,
  personIds: readonly string[],
): Promise<RecordStandings> {
  const { sections, scopes, bodyById, priorRows, held } = await readSections(tx, ctx, personIds);
  const votesOff = new Set(held);
  const noVotes: string[] = [];
  const earlier = new Map<string, RecordBodyRow[]>();
  for (const row of priorRows) {
    const body = bodyById.get(row.bodyId);
    if (body?.coverage === 'votes') {
      earlier.set(row.personId, [...(earlier.get(row.personId) ?? []), body]);
    }
  }
  for (const personId of new Set(personIds)) {
    const scope = scopes.get(personId);
    const own = (scope?.bodyIds ?? []).flatMap((id) => bodyById.get(id) ?? []);
    const prior = earlier.get(personId) ?? [];
    if (
      (scope !== undefined && !recordShownForScope(ctx, scope.scope)) ||
      [...own, ...prior].some((body) => body.coverage === 'votes' && !shownVotesBody(ctx, body))
    ) {
      votesOff.add(personId);
    } else if (
      scope?.via === 'seat' &&
      prior.length === 0 &&
      [...own, ...scope.fixedOffices].every((each) => each.coverage === 'no_recorded_votes')
    ) {
      noVotes.push(personId);
    }
  }
  const seatedElsewhere = await peopleSeatedOutsideTypes(tx, noVotes, FIXED_TYPES);
  for (const personId of noVotes) {
    if (!seatedElsewhere.has(personId)) {
      votesOff.add(personId);
    }
  }
  return { sections, votesOff };
}

/**
 * The Record sections of the people who have one. A person has a section by a current seat or a
 * candidacy whose scope's record shows and that leaves a coverage (a sitting member whose `votes`
 * bodies are all shown `off` has none), or by an earlier office's body, which shows by its own
 * scope and stage whatever the person does now. A roster-only person has none, as their Record
 * is not found. No statement while `records_on` is off.
 */
export async function recordSectionsOf(
  tx: Db | Tx,
  ctx: RecordContext,
  personIds: readonly string[],
): Promise<Map<string, RecordSection>> {
  return (await readSections(tx, ctx, personIds)).sections;
}

type SectionsRead = {
  sections: Map<string, RecordSection>;
  scopes: ReadonlyMap<string, PersonRecordScope>;
  bodyById: ReadonlyMap<string, RecordBodyRow>;
  /** Ended memberships, less those in a body of one of the person's current seats. */
  priorRows: readonly PriorMembershipRow[];
  /** The people without a section, being on a board roster only, whose votes are on file. */
  held: string[];
};

async function readSections(
  tx: Db | Tx,
  ctx: RecordContext,
  personIds: readonly string[],
): Promise<SectionsRead> {
  const sections = new Map<string, RecordSection>();
  if (!ctx.switches.recordsOn || personIds.length === 0) {
    return { sections, scopes: new Map(), bodyById: new Map(), priorRows: [], held: [] };
  }
  const uniqueIds = [...new Set(personIds)];
  const { scopes, bodies: scopeBodies } = await recordScopesWithBodiesOf(tx, uniqueIds);
  // The scope read returns every body a scope names, so the seat bodies need no read of their own.
  const bodyById = new Map(scopeBodies.map((body) => [body.id, body]));
  // The seats and candidacies that show, by their own scope's lists rule.
  const current = new Map([...scopes].filter(([, scope]) => recordShownForScope(ctx, scope.scope)));
  // Earlier offices: ended memberships, less those in a body of one of the person's current seats.
  const priorRows = (await priorMembershipsOf(tx, uniqueIds)).filter((row) => {
    const scope = scopes.get(row.personId);
    return !(scope?.via === 'seat' && scope.bodyIds.includes(row.bodyId));
  });
  const unreadBodyIds = [...new Set(priorRows.map((row) => row.bodyId))].filter(
    (id) => !bodyById.has(id),
  );
  for (const body of await recordBodies(tx, { ids: unreadBodyIds })) {
    bodyById.set(body.id, body);
  }
  const priorOf = new Map<string, RecordSection['priorBodies']>();
  for (const member of priorRows) {
    const body = bodyById.get(member.bodyId);
    if (body !== undefined && shownVotesBody(ctx, body)) {
      priorOf.set(member.personId, [...(priorOf.get(member.personId) ?? []), { body, member }]);
    }
  }
  const ids = uniqueIds.filter((id) => current.has(id) || priorOf.has(id));
  const held: string[] = [];
  if (ids.length === 0) {
    return { sections, scopes, bodyById, priorRows, held };
  }
  const seatPairs = ids.flatMap((personId) => {
    const shown = current.get(personId);
    return (shown?.via === 'seat' ? shown.bodyIds : [])
      .filter((bodyId) => shownVotesBody(ctx, bodyById.get(bodyId)))
      .map((bodyId) => ({ personId, bodyId }));
  });
  const { members: memberRows, withVotes } = await bodyMembers(tx, seatPairs);
  const people = await peopleFacts(tx, ids);
  for (const personId of ids) {
    const person = people.get(personId);
    const priorBodies = priorOf.get(personId) ?? [];
    if (person === undefined) {
      if (
        priorBodies.length > 0 ||
        memberRows.some((row) => row.personId === personId && row.rollCallsLinked > 0)
      ) {
        held.push(personId);
      }
      continue;
    }
    // Nothing of a seat or candidacy whose scope does not show is read, a fixed state included.
    const shown = current.get(personId);
    const seatBodies =
      shown?.via === 'seat'
        ? shown.bodyIds.flatMap((id) => {
            const body = bodyById.get(id);
            return body === undefined ? [] : [body];
          })
        : [];
    const shownBodies = seatBodies.filter((body) => shownVotesBody(ctx, body));
    const fixedBodies = seatBodies.filter((body) => body.coverage !== 'votes');
    const fixedOffices = shown?.fixedOffices ?? [];
    const members = new Map(
      memberRows.filter((row) => row.personId === personId).map((row) => [row.bodyId, row]),
    );
    const memberCoverage = new Map(
      shownBodies.map((body): [string, MemberCoverage] => {
        // "No votes yet" is never said of a person whose votes the section lists: a stored vote outside
        // the days or the roll calls the member row counts makes the data incomplete, not empty.
        return [
          body.id,
          withVotes.has(`${personId}|${body.id}`)
            ? 'incomplete'
            : memberCoverageOf(members.get(body.id)),
        ];
      }),
    );
    const currentBodies = [
      ...fixedBodies.map((body) => ({ coverage: body.coverage, memberCoverage: null })),
      ...fixedOffices.map((office) => ({ coverage: office.coverage, memberCoverage: null })),
      ...shownBodies.map((body) => ({
        coverage: body.coverage,
        memberCoverage: memberCoverage.get(body.id) ?? null,
      })),
    ];
    // The first that applies: a votes body's member coverage, then a fixed body (by sort) or a
    // fixed office (by office type id), then an earlier office, then a candidacy.
    const coverage = personCoverage({
      currentBodies,
      hasShownPriorBody: priorBodies.length > 0,
      hasCandidacyInCoveredScope: shown?.via === 'candidacy',
    });
    if (coverage === null) {
      continue;
    }
    sections.set(personId, {
      person: {
        id: person.id,
        key: person.source_key,
        slug: person.slug,
        name: displayPersonName(person.name),
        claimedBy: person.claimed_by,
        toolsState: person.tools_state,
      },
      scope: scopes.get(personId) ?? null,
      currentWithheld:
        scopes.has(personId) && shown?.via !== 'candidacy' && currentBodies.length === 0,
      bodies: shownBodies,
      fixedBodies,
      members,
      memberCoverage,
      fixedOffices,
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
  return { sections, scopes, bodyById, priorRows, held };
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
