import {
  electionStandsAloneSql,
  endedTermSql,
  governmentEndedOnSql,
  officeTodaySql,
  users,
  visibleUser,
} from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import {
  fieldFamily,
  fieldMetaEntries,
  localDateTimeIn,
  NOT_KNOWN_TRACK_RECORD,
  sendableAddress,
  toFieldMeta,
} from '@citizenrun/shared';
import type {
  CandidacyView,
  JurisdictionKind,
  PartyLabel,
  PersonCandidacyView,
  PersonDetail,
  UserSummary,
} from '@citizenrun/shared';
import { and, eq, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import { flagsOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';
import { toProfilePhoto } from '../../lib/media.ts';
import { civicReadContextOf, loadCampaignLinks, loadCandidacyViews } from '../civic/loaders.ts';
import type { CivicReadContext } from '../civic/loaders.ts';
import { GOVERNMENT_SITES_SQL, ownSitesSql } from '../civic/own-site.ts';
import { personSummaryRows } from '../civic/person-summary.ts';
import { candidateToolsOn } from '../help/candidate-tools.ts';
import { helpAvailability } from '../help/eligibility.ts';
import { holderRolesOf } from '../offices/holder-roles.ts';
import { listedResultsSql } from '../offices/listed-results.ts';
import {
  holderNameProof,
  officeholderFieldMeta,
  partyLabelInOffice,
} from '../offices/office-detail.ts';
import { resolveRecordContext } from '../records/context.ts';
import { recordStandingsOf } from '../records/section-gate.ts';
import { loadTrackRecords } from '../records/track-record.ts';
import { loadUserSummaries } from '../users/user-summary.ts';
import { loadPersonFacts } from './person-facts.ts';
import { personPositions, viewerPositionIssues } from './positions.ts';
import { personFunding, personRecordKey } from './record-keys.ts';
import { resolvePerson } from './resolve-person.ts';
import { personToolsState } from './tools-state.ts';

// E-PPL-01: the person page of an officeholder or candidate, with the claimed owner, the
// candidate tools of the person's tools state, the owner's pending links and the viewer's claim
// (D-095, D-480, D-798, D-801). Nothing is written. `photo_pending_key` is read only as "is set" and
// never sent (INV-41).

type DetailRow = {
  /** people.name as stored, the source's spelling. */
  storedName: string;
  photoKey: string | null;
  photoWidth: number | null;
  photoHeight: number | null;
  photoCredit: string | null;
  photoLicense: string | null;
  photoSourceUrl: string | null;
  origin: string | null;
  website: string | null;
  /** people.field_meta as stored; only its `party` entry is sent (D-944). */
  fieldMeta: unknown;
  followerCount: number;
  claimedBy: string | null;
  donateUrl: string | null;
  volunteerUrl: string | null;
  /** people.pending_links as stored; sent to the owner only (D-801). */
  pendingLinks: unknown;
  photoPendingSet: boolean;
  photoRole: string | null;
};

type SeatRow = {
  seatLabel: string | null;
  since: string | null;
  until: string | null;
  termEnd: string | null;
  timezone: string | null;
  termEndedOn: string | null;
  governmentEndedOn: string | null;
  current: boolean;
  id: string;
  slug: string;
  title: string;
  state: string;
  jurisdictionName: string;
  jurisdictionKind: JurisdictionKind;
  retiredAt: string | null;
  partisan: boolean | null;
  /** officeholders.field_meta as stored: the proof of the seat's dates. */
  fieldMeta: unknown;
  /** jurisdictions.field_meta.ended_on as stored. */
  governmentEndedMeta: unknown;
  /** offices.field_meta.partisan as stored. */
  partisanMeta: unknown;
  ownSites: string[];
  governmentSites: string[];
  officeTypeId: string;
  today: string;
  /** officeholders.roles as stored. */
  roles: unknown;
};

const ORIGINS = ['bundle', 'filing', 'admin'] as const;

function originOf(stored: string | null): PersonDetail['origin'] {
  return ORIGINS.find((origin) => origin === stored) ?? null;
}

/** The page's own columns and the follower count (a follower of the person and of its claimed user counts once). */
async function readDetail(db: Db, personId: string): Promise<DetailRow | null> {
  // index: people_pkey, follows_target
  const rows = await db.execute<DetailRow>(
    sql`select p.name as "storedName",
               p.photo_key as "photoKey",
               p.photo_width as "photoWidth",
               p.photo_height as "photoHeight",
               p.photo_credit as "photoCredit",
               p.photo_license as "photoLicense",
               p.photo_source_url as "photoSourceUrl",
               p.origin ->> 'created_by' as origin,
               p.website,
               p.field_meta as "fieldMeta",
               p.claimed_by as "claimedBy",
               p.donate_url as "donateUrl",
               p.volunteer_url as "volunteerUrl",
               p.pending_links as "pendingLinks",
               p.photo_pending_key is not null as "photoPendingSet",
               p.overrides -> 'photo_key' ->> 'role' as "photoRole",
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

/**
 * The person's seats: those still in term first (D-1114), then one whose term ended while the
 * person is still named as the holder, then by end date; each with the person's party in that
 * seat's office's context. Whoever held a seat on the day its government ended left it that day
 * (D-1111).
 */
async function readSeats(
  db: Db,
  input: { personId: string; partyLabel: PartyLabel; now: Date; ctx: CivicReadContext },
): Promise<PersonDetail['seats']> {
  const today = officeTodaySql(sql`j.timezone`, input.now);
  const ended = endedTermSql('oh', today);
  const governmentEndedOn = governmentEndedOnSql('j', today);
  const held = sql`(oh.until is null and g.ended_on is null)`;
  const current = sql`(${held} and ${ended.shown})`;
  const until = sql`coalesce(oh.until, case when oh.since is null or oh.since <= g.ended_on then g.ended_on end)`;
  // index: officeholders_person, offices_pkey, jurisdictions_pkey
  const rows = await db.execute<SeatRow>(
    sql`select oh.seat_label as "seatLabel",
               oh.since::text as since,
               (${until})::text as until,
               oh.term_end::text as "termEnd",
               j.timezone,
               case when g.ended_on is null then (${ended.endedOn})::text end as "termEndedOn",
               case when ${until} = g.ended_on then g.ended_on::text end as "governmentEndedOn",
               j.field_meta -> 'ended_on' as "governmentEndedMeta",
               ${current} as current,
               oh.field_meta as "fieldMeta",
               o.id,
               o.slug,
               o.title,
               o.state::text as state,
               j.name as "jurisdictionName",
               j.kind as "jurisdictionKind",
               to_char(o.retired_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "retiredAt",
               o.partisan,
               o.field_meta -> 'partisan' as "partisanMeta",
               ${ownSitesSql(sql`oh.person_id`)} as "ownSites",
               ${GOVERNMENT_SITES_SQL} as "governmentSites",
               o.office_type_id as "officeTypeId",
               (${today})::text as today,
               oh.roles
        from officeholders oh
        join offices o on o.id = oh.office_id
        join jurisdictions j on j.id = o.jurisdiction_id
        cross join lateral (select ${governmentEndedOn} as ended_on) g
        where oh.person_id = ${input.personId}::uuid
        order by (${held} and ${ended.inTerm}) desc, ${current} desc, ${until} desc, oh.id`,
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
    jurisdictionKind: row.jurisdictionKind,
    seatLabel: row.seatLabel,
    since: row.since,
    until: row.until,
    termEnd: row.termEnd,
    timezone: row.timezone,
    termEndedOn: row.termEndedOn,
    governmentEndedOn: row.governmentEndedOn,
    fieldMeta: seatProofs(row, input),
    nameProof: row.current ? seatNameProof(row, input) : null,
    current: row.current,
    partyLabel: partyLabelInOffice(
      input.partyLabel,
      { partisan: row.partisan, partisanMeta: partisanMetaOf(row, input) },
      input.now,
    ),
    roles: seatRoles(row, input),
  }));
}

/** The roles of a seat the person holds; none once its term is over. */
function seatRoles(
  row: SeatRow,
  input: { now: Date; ctx: CivicReadContext },
): PersonDetail['seats'][number]['roles'] {
  if (!row.current || row.termEndedOn !== null) {
    return [];
  }
  const { roles, invalid } = holderRolesOf(row.roles, { ...row, now: input.now });
  for (const column of invalid) {
    input.ctx.log.warn('civic.field_meta_invalid', { column });
  }
  return roles;
}

/** The proof of a seat's dates; a stored proof that does not parse is logged and left out. */
function seatProofs(
  row: SeatRow,
  input: { now: Date; ctx: CivicReadContext },
): PersonDetail['seats'][number]['fieldMeta'] {
  const proof = officeholderFieldMeta(row.fieldMeta, row, { now: input.now });
  for (const column of proof.invalid) {
    input.ctx.log.warn('civic.field_meta_invalid', { column });
  }
  if (row.governmentEndedOn === null || row.governmentEndedMeta === null) {
    return proof.entries;
  }
  const governmentEndedOn = toFieldMeta(row.governmentEndedMeta, {
    family: fieldFamily('jurisdictions', 'ended_on'),
    now: input.now,
  });
  if (governmentEndedOn === null) {
    input.ctx.log.warn('civic.field_meta_invalid', { column: 'ended_on' });
    return proof.entries;
  }
  return { ...proof.entries, governmentEndedOn };
}

/** Where the name of whoever holds the seat was read; a stored proof that does not parse is logged and left out. */
function seatNameProof(
  row: SeatRow,
  input: { now: Date; ctx: CivicReadContext },
): PersonDetail['seats'][number]['nameProof'] {
  const { proof, invalid } = holderNameProof(row.fieldMeta, {
    now: input.now,
    ownSites: row.ownSites,
    governmentSites: row.governmentSites,
  });
  for (const column of invalid) {
    input.ctx.log.warn('civic.field_meta_invalid', { column });
  }
  return proof;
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

/**
 * How far a race of the person came, first to last: of two on one day, the one they are on the ballot
 * for stands before the one they left (D-1146).
 */
const RACE_ORDER: readonly CandidacyView['status'][] = [
  'won',
  'advanced',
  'on_ballot',
  'qualified',
  'filed',
  'committee_registered',
  'lost',
  'disqualified',
  'withdrawn',
];

/** Every candidacy of the person, newest election first, then by RACE_ORDER and the later filing; none for an election after its government's last day (D-1111). */
async function readCandidacies(
  db: Db,
  input: { personId: string; viewerId: string | null; now: Date; ctx: CivicReadContext },
): Promise<PersonCandidacyView[]> {
  // index: candidacies_person_election_key (person prefix), elections_pkey
  const rows = await db.execute<{ id: string; resultOnFile: boolean }>(
    sql`select c.id,
               exists (select 1
                       from (${listedResultsSql(sql`e.office_id`)}) listed
                       where listed.election_date = e.election_date and listed.kind = e.kind
                         and listed.party is not distinct from e.party) as "resultOnFile"
        from candidacies c
        join elections e on e.id = c.election_id
        where c.person_id = ${input.personId}::uuid and ${electionStandsAloneSql('e')}
        order by e.election_date desc, array_position(${sql.param(RACE_ORDER)}::text[], c.status),
                 c.filed_on desc nulls last, c.id`,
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
    return view === undefined ? [] : [{ ...view, resultOnFile: row.resultOnFile }];
  });
}

// The jsonb of people.pending_links: snake_case keys, `requested_at` an ISO string.
const StoredPendingLinksSchema = z.object({
  website: z.string().nullable(),
  donate_url: z.string().nullable(),
  volunteer_url: z.string().nullable(),
  requested_at: z.iso.datetime({ precision: 3 }),
});

const owner = alias(users, 'owner');

type CandidateKeys = Pick<
  PersonDetail,
  'claimedBy' | 'tools' | 'help' | 'donateUrl' | 'volunteerUrl' | 'pendingLinks' | 'photoSource'
> & { viewer: Omit<PersonDetail['viewer'], 'following'> };

type ViewerClaimRow = {
  status: PersonDetail['viewer']['claimStatus'];
  code: string | null;
  senderEmail: string | null;
};

/** The claimed owner as the viewer may see them (visibleUser), else null: an inactive owner or a blocked pair (PB-36). */
async function readClaimedBy(
  deps: Deps,
  input: { ownerId: string; viewerId: string | null; now: Date },
): Promise<UserSummary | null> {
  // index: users_pkey
  const [row] = await deps.db
    .select({ id: owner.id })
    .from(owner)
    .where(and(eq(owner.id, input.ownerId), visibleUser(input.viewerId, owner)));
  if (row === undefined) {
    return null;
  }
  const summaries = await loadUserSummaries(deps.db, input.viewerId, [input.ownerId], {
    media: deps.storage.media,
    now: input.now,
  });
  return summaries.get(input.ownerId) ?? null;
}

/** The viewer's newest claim's status, and the code and sender of their pending claim, in one statement. */
async function readViewerClaim(
  db: Db,
  personId: string,
  viewerId: string,
): Promise<ViewerClaimRow> {
  // index: claims_user, claims_one_pending
  const rows = await db.execute<ViewerClaimRow>(
    sql`select (select newest.status from claims newest
                where newest.user_id = ${viewerId}::uuid and newest.person_id = ${personId}::uuid
                order by newest.id desc limit 1) as status,
               pending.code,
               pending.sender_email as "senderEmail"
        from (select 1) as one
        left join claims pending
          on pending.user_id = ${viewerId}::uuid and pending.person_id = ${personId}::uuid
         and pending.status = 'pending'`,
    'objects',
  );
  return rows[0] ?? { status: null, code: null, senderEmail: null };
}

/** Whether the claim tool applies to the person: a candidacy and no approved claim. */
async function claimable(db: Db, personId: string): Promise<boolean> {
  // index: candidacies_person_election_key (person prefix), claims_one_approved_person
  const rows = await db.execute<{ claimable: boolean }>(
    sql`select exists (select 1 from candidacies where person_id = ${personId}::uuid)
               and not exists (select 1 from claims
                               where person_id = ${personId}::uuid and status = 'approved')
               as claimable`,
    'objects',
  );
  return rows[0]?.claimable === true;
}

function pendingLinksOf(stored: unknown): PersonDetail['pendingLinks'] {
  const parsed = StoredPendingLinksSchema.safeParse(stored);
  if (!parsed.success) {
    return null;
  }
  return {
    website: parsed.data.website,
    donateUrl: parsed.data.donate_url,
    volunteerUrl: parsed.data.volunteer_url,
    requestedAt: parsed.data.requested_at,
  };
}

function photoSourceOf(detail: DetailRow): PersonDetail['photoSource'] {
  if (detail.photoRole === 'owner') {
    return 'owner';
  }
  return detail.photoKey !== null ? 'public_record' : null;
}

/** The candidate keys of PersonDetail: the owner, the tools, help, links and the viewer's claim (D-095, D-480, D-798, D-801). */
async function readCandidateKeys(
  deps: Deps,
  input: { personId: string; detail: DetailRow; viewerId: string | null; now: Date },
): Promise<CandidateKeys> {
  const { db } = deps;
  const { personId, detail, viewerId, now } = input;
  const flags = flagsOf(deps);
  const ownerId = detail.claimedBy;
  const isOwner = viewerId !== null && ownerId === viewerId;
  const [toolsOn, claimedBy, viewerClaim] = await Promise.all([
    personToolsState(db, personId, now).then((state) => candidateToolsOn(flags, state)),
    ownerId === null ? Promise.resolve(null) : readClaimedBy(deps, { ownerId, viewerId, now }),
    viewerId === null ? Promise.resolve(null) : readViewerClaim(db, personId, viewerId),
  ]);
  // Null for an unclaimed person, an inactive owner, a blocked pair and the owner.
  const help =
    ownerId === null || claimedBy === null || isOwner
      ? null
      : await helpAvailability(db, flags, { viewerId, targetUserId: ownerId, now });
  const sendTo = deps.env.CLAIMS_EMAIL;
  const pendingClaim =
    viewerClaim !== null &&
    viewerClaim.code !== null &&
    viewerClaim.senderEmail !== null &&
    sendTo !== null
      ? { code: viewerClaim.code, senderEmail: viewerClaim.senderEmail, sendTo }
      : null;
  // Donate and Volunteer only on a claimed profile whose tools are on, even when stored (D-095).
  const linksLive = ownerId !== null && toolsOn;
  return {
    claimedBy,
    tools: {
      claims: toolsOn && (await claimable(db, personId)),
      links: toolsOn && ownerId !== null,
      help: help !== null,
    },
    help,
    donateUrl: linksLive ? detail.donateUrl : null,
    volunteerUrl: linksLive ? detail.volunteerUrl : null,
    pendingLinks: isOwner ? pendingLinksOf(detail.pendingLinks) : null,
    photoSource: photoSourceOf(detail),
    viewer: {
      isOwner,
      claimStatus: viewerClaim?.status ?? null,
      photoPending: isOwner && detail.photoPendingSet,
      pendingClaim,
    },
  };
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
  // The record context and the person's sections are read once for the request.
  const recordRead = resolveRecordContext(deps, now).then(async (context) => {
    const standings = await recordStandingsOf(db, context, [summary.id]);
    return { context, standings, sections: standings.sections };
  });
  const [detail, seats, facts, candidacies, links, record, trackRecords, funding, positions] =
    await Promise.all([
      readDetail(db, summary.id),
      readSeats(db, { personId: summary.id, partyLabel: summary.partyLabel, now, ctx }),
      loadPersonFacts(db, { personId: summary.id, today: localDateTimeIn(null, now).date }),
      readCandidacies(db, { personId: summary.id, viewerId, now, ctx }),
      loadCampaignLinks(db, { ids: [summary.id], now }),
      recordRead.then(({ context, sections }) =>
        personRecordKey(db, context, summary.id, sections),
      ),
      recordRead.then(({ context, standings }) =>
        loadTrackRecords(db, context, {
          people: [{ personId: summary.id, rosterOnly: false }],
          standings,
        }),
      ),
      recordRead.then(({ context }) => personFunding(db, context, summary.id)),
      // The person page's "On your issues" (D-949 item 4): the viewer's issues, else the person's own.
      Promise.all([publicPage ? [] : viewerPositionIssues(db, viewerId), recordRead]).then(
        async ([viewerIssueIds, { sections }]) =>
          (
            await personPositions(deps, {
              people: [{ personId: summary.id, slug: summary.slug }],
              viewerIssueIds,
              fallbackIssueId: null,
              mode: 'page',
              publicPage,
              now,
              sections,
            })
          ).get(summary.id) ?? null,
      ),
    ]);
  if (detail === null) {
    return null;
  }
  const candidate = await readCandidateKeys(deps, { personId: summary.id, detail, viewerId, now });
  const profilePhoto = await toProfilePhoto(detail, deps.storage.media, now);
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
    nameAsFiled: detail.storedName === summary.name ? null : detail.storedName,
    photoLicense: summary.photo === null ? null : detail.photoLicense,
    photoSourceUrl: summary.photo === null ? null : sendableAddress(detail.photoSourceUrl),
    profilePhoto,
    photoSource: candidate.photoSource,
    origin: originOf(detail.origin),
    website: sendableAddress(detail.website),
    donateUrl: sendableAddress(candidate.donateUrl),
    volunteerUrl: sendableAddress(candidate.volunteerUrl),
    pendingLinks: candidate.pendingLinks,
    fieldMeta: proof.entries,
    seats,
    facts,
    candidacies,
    campaignLinks: (links.get(summary.id) ?? []).map((entry) => entry.view),
    record,
    funding,
    positions,
    trackRecord: trackRecords.get(summary.id) ?? NOT_KNOWN_TRACK_RECORD,
    claimedBy: candidate.claimedBy,
    followerCount: detail.followerCount,
    tools: candidate.tools,
    help: candidate.help,
    viewer: { following: summary.viewer.following, ...candidate.viewer },
  };
}
