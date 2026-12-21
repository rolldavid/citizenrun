import type { Db } from '@citizenrun/db';
import { fieldFamily, fieldMetaEntries, toFieldMeta } from '@citizenrun/shared';
import type { CandidacyView, PartyLabel, PersonDetail } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { Deps } from '../../deps.ts';
import { civicReadContextOf, loadCampaignLinks, loadCandidacyViews } from '../civic/loaders.ts';
import type { CivicReadContext } from '../civic/loaders.ts';
import { personSummaryRows } from '../civic/person-summary.ts';
import { partyLabelInOffice } from '../offices/office-detail.ts';
import { resolveRecordContext } from '../records/context.ts';
import { personPositions, viewerPositionIssues } from './positions.ts';
import { personFunding, personRecordKey } from './record-keys.ts';
import { resolvePerson } from './resolve-person.ts';

// E-PPL-01: the person page of an officeholder or candidate. The claim, link and
// help keys arrive with claims and have their empty forms until then (D-798). Nothing is written.

type DetailRow = {
  photoLicense: string | null;
  photoSourceUrl: string | null;
  origin: string | null;
  website: string | null;
  /** people.field_meta as stored; only its `party` entry is sent (D-944). */
  fieldMeta: unknown;
  followerCount: number;
};

type SeatRow = {
  seatLabel: string | null;
  since: string | null;
  until: string | null;
  termEnd: string | null;
  id: string;
  slug: string;
  title: string;
  state: string;
  jurisdictionName: string;
  retiredAt: string | null;
  partisan: boolean | null;
  /** offices.field_meta.partisan as stored. */
  partisanMeta: unknown;
};

const ORIGINS = ['bundle', 'filing', 'admin'] as const;

function originOf(stored: string | null): PersonDetail['origin'] {
  return ORIGINS.find((origin) => origin === stored) ?? null;
}

/** The page's own columns and the follower count (a follower of the person and of its claimed user counts once). */
async function readDetail(db: Db, personId: string): Promise<DetailRow | null> {
  // index: people_pkey, follows_target
  const rows = await db.execute<DetailRow>(
    sql`select p.photo_license as "photoLicense",
               p.photo_source_url as "photoSourceUrl",
               p.origin ->> 'created_by' as origin,
               p.website,
               p.field_meta as "fieldMeta",
               (select count(distinct f.follower_id)::int
                from follows f
                where (f.target_type = 'person' and f.target_id = p.id)
                   or (p.claimed_by is not null and f.target_type = 'user'
                       and f.target_id = p.claimed_by)) as "followerCount"
        from people p
        where p.id = ${personId}::uuid`,
    'objects',
  );
  return rows[0] ?? null;
}

/** The person's seats, current first, then by end date, each with the person's party in that seat's office's context. */
async function readSeats(
  db: Db,
  input: { personId: string; partyLabel: PartyLabel; now: Date; ctx: CivicReadContext },
): Promise<PersonDetail['seats']> {
  // index: officeholders_person, offices_pkey, jurisdictions_pkey
  const rows = await db.execute<SeatRow>(
    sql`select oh.seat_label as "seatLabel",
               oh.since::text as since,
               oh.until::text as until,
               oh.term_end::text as "termEnd",
               o.id,
               o.slug,
               o.title,
               o.state::text as state,
               j.name as "jurisdictionName",
               to_char(o.retired_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "retiredAt",
               o.partisan,
               o.field_meta -> 'partisan' as "partisanMeta"
        from officeholders oh
        join offices o on o.id = oh.office_id
        join jurisdictions j on j.id = o.jurisdiction_id
        where oh.person_id = ${input.personId}::uuid
        order by (oh.until is not null), oh.until desc, oh.id`,
    'objects',
  );
  return rows.map((row) => ({
    office: {
      id: row.id,
      slug: row.slug,
      title: row.title,
      state: row.state,
      jurisdictionName: row.jurisdictionName,
      retiredAt: row.retiredAt,
    },
    seatLabel: row.seatLabel,
    since: row.since,
    until: row.until,
    termEnd: row.termEnd,
    current: row.until === null,
    partyLabel: partyLabelInOffice(
      input.partyLabel,
      { partisan: row.partisan, partisanMeta: partisanMetaOf(row, input) },
      input.now,
    ),
  }));
}

/** The proof of a nonpartisan seat's `partisan`; read only when it decides the label. */
function partisanMetaOf(row: SeatRow, input: { now: Date; ctx: CivicReadContext }) {
  if (row.partisan !== false || row.partisanMeta === null || row.partisanMeta === undefined) {
    return null;
  }
  const meta = toFieldMeta(row.partisanMeta, {
    family: fieldFamily('offices', 'partisan'),
    now: input.now,
  });
  if (meta === null) {
    input.ctx.log.warn('civic.field_meta_invalid', { column: 'partisan' });
  }
  return meta;
}

/** Every candidacy of the person, newest election first. */
async function readCandidacies(
  db: Db,
  input: { personId: string; viewerId: string | null; now: Date; ctx: CivicReadContext },
): Promise<CandidacyView[]> {
  // index: candidacies_person_election_key (person prefix), elections_pkey
  const rows = await db.execute<{ id: string }>(
    sql`select c.id
        from candidacies c
        join elections e on e.id = c.election_id
        where c.person_id = ${input.personId}::uuid
        order by e.election_date desc, c.id`,
    'objects',
  );
  const views = await loadCandidacyViews(db, {
    ids: rows.map((row) => row.id),
    viewerId: input.viewerId,
    now: input.now,
    ctx: input.ctx,
  });
  return rows.flatMap((row) => {
    const view = views.get(row.id);
    return view === undefined ? [] : [view];
  });
}

/**
 * PersonDetail for a viewer (null when logged out); null when the person does not resolve. Also
 * called by the public person page (D-165) with `publicPage`, which reads as a logged-out viewer
 * (D-949 item 2).
 */
export async function loadPersonDetail(
  deps: Deps,
  input: { idOrSlug: string; viewerId: string | null; now: Date; publicPage?: boolean },
): Promise<PersonDetail | null> {
  const { db } = deps;
  const { viewerId, now } = input;
  const publicPage = input.publicPage ?? false;
  const person = await resolvePerson(db, input.idOrSlug);
  if (person === null) {
    return null;
  }
  const ctx = civicReadContextOf(deps);
  const summaries = await personSummaryRows(db, {
    ids: [person.id],
    viewerId,
    includeRosterOnly: false,
    now,
    ctx,
  });
  const summary = summaries.get(person.id);
  if (summary === undefined) {
    return null;
  }
  // The record context is resolved once for the request; both keys read it.
  const recordCtx = resolveRecordContext(deps, now);
  const [detail, seats, candidacies, links, record, funding, positions] = await Promise.all([
    readDetail(db, summary.id),
    readSeats(db, { personId: summary.id, partyLabel: summary.partyLabel, now, ctx }),
    readCandidacies(db, { personId: summary.id, viewerId, now, ctx }),
    loadCampaignLinks(db, { ids: [summary.id] }),
    recordCtx.then((context) => personRecordKey(db, context, summary.id)),
    recordCtx.then((context) => personFunding(db, context, summary.id)),
    // The person page's "On your issues" (D-949 item 4): the viewer's issues, else the person's own.
    (publicPage ? Promise.resolve([]) : viewerPositionIssues(db, viewerId)).then(
      async (viewerIssueIds) =>
        (
          await personPositions(deps, {
            people: [{ personId: summary.id, slug: summary.slug }],
            viewerIssueIds,
            fallbackIssueId: null,
            mode: 'page',
            publicPage,
            now,
          })
        ).get(summary.id) ?? null,
    ),
  ]);
  if (detail === null) {
    return null;
  }
  // The proof of party, only when the person has one (D-944).
  const proof = fieldMetaEntries(detail.fieldMeta, [['party', 'party', summary.party]], {
    table: 'people',
    now,
  });
  for (const column of proof.invalid) {
    ctx.log.warn('civic.field_meta_invalid', { column });
  }
  return {
    ...summary,
    photoLicense: detail.photoLicense,
    photoSourceUrl: detail.photoSourceUrl,
    photoSource: null,
    origin: originOf(detail.origin),
    website: detail.website,
    donateUrl: null,
    volunteerUrl: null,
    pendingLinks: null,
    fieldMeta: proof.entries,
    seats,
    candidacies,
    campaignLinks: (links.get(summary.id) ?? []).map((entry) => entry.view),
    record,
    funding,
    positions,
    claimedBy: null,
    followerCount: detail.followerCount,
    tools: { claims: false, links: false, help: false },
    help: null,
    viewer: {
      following: summary.viewer.following,
      isOwner: false,
      claimStatus: null,
      photoPending: false,
      pendingClaim: null,
    },
  };
}
