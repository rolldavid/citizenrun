import {
  electionStandsAloneSql,
  endedTermSql,
  governmentEndedOnSql,
  officeTodaySql,
  personTakenDown,
} from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import {
  addressOf,
  FieldMetaRowSchema,
  holdersUpNext,
  localDateTimeIn,
  sendableAddress,
  WIN_MONEY_HOLDERS,
} from '@citizenrun/shared';
import { DECLARED_RUNNERS_ON_OFFICE_PAGE } from '@citizenrun/shared/pages/office-running';
import type {
  CandidacyView,
  ElectionView,
  OfficeDetail,
  OfficeSummary,
  ResultView,
  UserIssue,
} from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Deps } from '../../deps.ts';
import { resolveRecordContext } from '../records/context.ts';
import { recordStandingsOf } from '../records/section-gate.ts';
import { loadTrackRecords } from '../records/track-record.ts';
import {
  civicReadContextOf,
  loadCandidacyViews,
  loadElectionViews,
  loadElectorContests,
  loadFinanceReports,
  loadOfficeSummaryEntries,
  loadResultViews,
} from '../civic/loaders.ts';
import type { CivicReadContext } from '../civic/loaders.ts';
import { GOVERNMENT_SITES_SQL, ownSitesSql } from '../civic/own-site.ts';
import { personSummaryRows } from '../civic/person-summary.ts';
import { personPositions } from '../people/positions.ts';
import { countDeclaredRunners, listDeclaredRunners } from './declared-runners.ts';
import { loadContactPoints } from './contact-points.ts';
import { loadElectionOffice } from './election-office.ts';
import { buildImpactBlock } from './impact-office.ts';
import { loadIncomingWinners } from './incoming-winners.ts';
import { holderRolesOf } from './holder-roles.ts';
import { loadLastBallot } from './last-ballot.ts';
import { loadPastHolders } from './past-holders.ts';
import { loadPayYears } from './pay-years.ts';
import { loadLeaving } from './leaving.ts';
import type { HolderSays } from './leaving.ts';
import { countUpcomingCandidacies, listCandidacyIds } from './list-candidates.ts';
import { listedResultsSql } from './listed-results.ts';
import {
  buildOfficeDetail,
  holderNameProof,
  officeholderFieldMeta,
  officeholderLeavingMeta,
  seatsWithHolderNotKnown,
} from './office-detail.ts';
import { officeFundingPointer, officeRecordPointers } from './record-pointers.ts';
import type { OfficeDetailRow, OfficeholderInput } from './office-detail.ts';
import { officeRaceMoney } from '../funding/office-race.ts';
import { loadSeatCampaigns } from '../funding/seat-campaigns.ts';
import { officeMoneyScopeOf } from '../funding/office-scope.ts';
import { resolveOffice } from './resolve-office.ts';
import { answeredSeats, loadSeatFacts, unnamedSeatsOf } from './unnamed-seats.ts';
import { buildWinPathMoney } from './win-path-money.ts';
import type { HolderUpNextRef } from './win-path-money.ts';
import { buildWinPathRecord } from './win-path-record.ts';

// E-OFF-01: the office page. The summary keys come from L-office-summary; the page's own reads run
// in parallel, each on a pooled connection of its own. Nothing is written.

// PB-38: the most upcoming elections a page lists.
const UPCOMING_ELECTIONS_MAX = 10;
// The candidates a page lists before the full list.
const PAGE_CANDIDATES_MAX = 20;

/** An instant column as ISO 8601 UTC with milliseconds and Z, the wire form. */
function isoInstant(column: SQL): SQL {
  return sql`to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;
}

/** The detail columns, with the stored Impact factors and the populations behind S (D-312). */
type DetailRead = OfficeDetailRow & {
  scale: number | null;
  pivot: number | null;
  termFactor: number | null;
  districtPopulation: number | null;
  districtPopulationMeta: unknown;
  jurisdictionPopulation: number | null;
  jurisdictionPopulationMeta: unknown;
  /**
   * Another office in force of the same type and government that is not an office of one person: the
   * two may fill the seats of one body (D-1140).
   */
  sharesBody: boolean;
  /** `offices.unnamed_seats` as stored. */
  unnamedSeats: unknown;
  /** The offices in force its answers name, by key; null when they name none. */
  otherOffices: Record<string, { slug: string; title: string }> | null;
};

/**
 * The detail columns. The successor's office is one of the same office type, the page a reader of an
 * ended office goes on to; a successor with none is named alone, never by another office (D-1111).
 */
async function readDetailRow(db: Db, officeId: string): Promise<DetailRead | null> {
  // index: offices_pkey, office_types_pkey, jurisdictions_pkey, districts_pkey, offices_jurisdiction,
  // offices_source_key_key
  const rows = await db.execute<DetailRead>(
    sql`select t.name as "officeTypeName",
               o.term_years::float8 as "termYears",
               o.term_limit_terms as "termLimitTerms",
               o.electorate,
               o.benefits,
               o.meeting_times as "meetingTimes",
               o.pay_change_note as "payChangeNote",
               o.where_to_file as "whereToFile",
               o.body_page_url as "bodyPageUrl",
               o.contact_url as "contactUrl",
               o.no_date as "noDate",
               o.eligibility,
               o.unnamed_seats as "unnamedSeats",
               (select jsonb_object_agg(x.source_key, jsonb_build_object('slug', x.slug, 'title', x.title))
                from offices x
                where x.retired_at is null and x.source_key in (
                  select s.item ->> 'other_office_key'
                  from jsonb_array_elements(case when jsonb_typeof(o.unnamed_seats) = 'array'
                                                 then o.unnamed_seats else '[]' end) as s (item)))
                 as "otherOffices",
               o.entrenched,
               o.decided_in as "decidedIn",
               o.effort,
               o.ease_inputs as "easeInputs",
               ${isoInstant(sql`o.changed_at`)} as "changedAt",
               o.field_meta as "fieldMeta",
               j.budget_cents::float8 as "budgetCents",
               j.budget_year as "budgetYear",
               j.field_meta as "jurisdictionFieldMeta",
               case when s.id is not null then jsonb_build_object(
                 'name', s.name, 'kind', s.kind, 'state', s.state::text,
                 'office', case when so.slug is not null
                                then jsonb_build_object('slug', so.slug, 'title', so.title) end)
               end as successor,
               d.lean::float8 as lean,
               d.lean_basis as "leanBasis",
               o.scale::float8 as scale,
               o.pivot::float8 as pivot,
               o.term_factor::float8 as "termFactor",
               d.population as "districtPopulation",
               d.field_meta -> 'population' as "districtPopulationMeta",
               j.population as "jurisdictionPopulation",
               j.field_meta -> 'population' as "jurisdictionPopulationMeta",
               exists (select 1 from offices sib
                       where sib.jurisdiction_id = o.jurisdiction_id
                         and sib.office_type_id = o.office_type_id
                         and sib.id <> o.id and sib.retired_at is null
                         and (sib.seats <> 1 or sib.body_size is distinct from 1)) as "sharesBody"
        from offices o
        join office_types t on t.id = o.office_type_id
        join jurisdictions j on j.id = o.jurisdiction_id
        join districts d on d.id = o.district_id
        left join jurisdictions s on s.id = j.successor_id
        left join lateral (
          select o2.slug, o2.title
          from offices o2
          where o2.jurisdiction_id = s.id and o2.office_type_id = o.office_type_id
            and o2.retired_at is null and not o2.placeholder
          order by o2.title, o2.slug
          limit 1
        ) so on true
        where o.id = ${officeId}::uuid`,
    'objects',
  );
  return rows[0] ?? null;
}

/** The viewer's user_issues with each issue's sort, in sort order; [] for a null viewer. */
async function readViewerIssues(
  db: Db,
  viewerId: string | null,
): Promise<Array<UserIssue & { sort: number }>> {
  if (viewerId === null) {
    return [];
  }
  // index: user_issues_pkey, issues_pkey
  return db.execute<UserIssue & { sort: number }>(
    sql`select ui.issue_id as "issueId", ui.starred, i.sort
        from user_issues ui
        join issues i on i.id = ui.issue_id
        where ui.user_id = ${viewerId}::uuid
        order by i.sort`,
    'objects',
  );
}

/** `population_source` of a stored population proof (D-312); a proof that does not parse is logged and gives null. */
function populationSourceOf(stored: unknown, ctx: CivicReadContext): string | null {
  if (stored === null || stored === undefined) {
    return null;
  }
  const parsed = FieldMetaRowSchema.safeParse(stored);
  if (!parsed.success) {
    ctx.log.warn('civic.field_meta_invalid', { column: 'population' });
    return null;
  }
  return parsed.data.population_source ?? null;
}

async function readPowers(db: Db, officeId: string): Promise<OfficeDetail['powers']> {
  // index: office_powers_pkey (office prefix), powers_pkey, issue_powers_power
  const rows = await db.execute<Omit<OfficeDetail['powers'][number], 'sourceWithheld'>>(
    sql`select op.power_id as "powerId",
               p.name,
               p.description,
               op.relevance,
               op.quote,
               op.source_url as "sourceUrl",
               op.confidence,
               ${isoInstant(sql`op.checked_at`)} as "checkedAt",
               coalesce((select array_agg(ip.issue_id order by i.sort)
                         from issue_powers ip
                         join issues i on i.id = ip.issue_id
                         where ip.power_id = op.power_id), '{}') as "issueIds"
        from office_powers op
        join powers p on p.id = op.power_id
        where op.office_id = ${officeId}::uuid
        order by op.relevance desc, p.name`,
    'objects',
  );
  return rows.map((row) => {
    const { sourceUrl, sourceWithheld = false } = addressOf(row.sourceUrl);
    return { ...row, sourceUrl, sourceWithheld };
  });
}

async function readIssueRelevance(
  db: Db,
  officeId: string,
): Promise<OfficeDetail['issueRelevance']> {
  // index: office_issues_pkey (office prefix), issues_pkey
  return db.execute<OfficeDetail['issueRelevance'][number]>(
    sql`select oi.issue_id as "issueId", oi.relevance
        from office_issues oi
        join issues i on i.id = oi.issue_id
        where oi.office_id = ${officeId}::uuid
        order by oi.relevance desc, i.sort`,
    'objects',
  );
}

/** The office's next 10 non-retired elections from `today`, and the next fileable one, as ElectionView. */
export async function readElections(
  db: Db,
  input: {
    officeId: string;
    today: string;
    nextId: string | null;
    now: Date;
    ctx: CivicReadContext;
  },
): Promise<{ upcoming: ElectionView[]; next: ElectionView | null }> {
  // index: elections_contest_key
  const rows = await db.execute<{ id: string }>(
    sql`select e.id
        from elections e
        where e.office_id = ${input.officeId}::uuid
          and e.retired_at is null
          and e.election_date >= ${input.today}::date
          and ${electionStandsAloneSql('e')}
        order by e.election_date,
                 array_position(array['primary', 'primary_runoff', 'general', 'general_runoff',
                                      'special', 'retention']::text[], e.kind),
                 e.party nulls first
        limit ${UPCOMING_ELECTIONS_MAX}`,
    'objects',
  );
  const ids = rows.map((row) => row.id);
  // The next fileable election is read in the same call when it is not among them.
  const views = await loadElectionViews(db, {
    ids: input.nextId === null ? ids : [...ids, input.nextId],
    now: input.now,
    ctx: input.ctx,
  });
  return {
    upcoming: ids.flatMap((id) => {
      const view = views.get(id);
      return view === undefined ? [] : [view];
    }),
    next: input.nextId === null ? null : (views.get(input.nextId) ?? null),
  };
}

async function readResults(
  db: Db,
  officeId: string,
  log: CivicReadContext['log'],
): Promise<ResultView[]> {
  const rows = await db.execute<{ id: string }>(
    listedResultsSql(sql`${officeId}::uuid`),
    'objects',
  );
  const views = await loadResultViews(db, { ids: rows.map((row) => row.id), log });
  return rows.flatMap((row) => {
    const view = views.get(row.id);
    return view === undefined ? [] : [view];
  });
}

type HolderRow = {
  personId: string;
  seatLabel: string | null;
  since: string | null;
  /** The day the office's government ended; null while it stands. */
  until: string | null;
  termEnd: string | null;
  termEndedOn: string | null;
  /** False once a term that ended has no successor on file for longer than its holder is shown. */
  shown: boolean;
  fieldMeta: unknown;
  seatUpNext: boolean | null;
  termLimited: boolean | null;
  notRunning: boolean | null;
  cashOnHandCents: number | null;
  cashAsOf: string | null;
  cashSourceUrl: string | null;
  officeTypeId: string;
  today: string;
  /** `officeholders.roles` as stored. */
  roles: unknown;
  first: string | null;
  last: string | null;
  suffix: string | null;
  party: string | null;
  ownSites: string[];
  governmentSites: string[];
};

/**
 * Current officeholders, roster directors included (D-316) and those still in their term first
 * (D-1114), the party of each holder, and how many last holders are left out because their term
 * ended too long ago to name them (D-1111). For an office whose government ended these are its last
 * holders, each until that day: a holding said to have begun after it is not one of them.
 */
async function readOfficeholders(
  db: Db,
  input: { officeId: string; viewerId: string | null; now: Date; ctx: CivicReadContext },
): Promise<{
  officeholders: OfficeholderInput[];
  parties: Array<string | null>;
  /** What the rows say of the next race, by person id; empty for nearly every office. */
  says: Map<string, HolderSays>;
  termLongOver: number;
}> {
  const today = officeTodaySql(sql`j.timezone`, input.now);
  const ended = endedTermSql('oh', today);
  const governmentEndedOn = governmentEndedOnSql('j', today);
  // index: officeholders_office, people_pkey, offices_pkey, jurisdictions_pkey
  const read = await db.execute<HolderRow>(
    sql`select oh.person_id as "personId",
               oh.seat_label as "seatLabel",
               oh.since::text as since,
               g.ended_on::text as until,
               oh.term_end::text as "termEnd",
               case when g.ended_on is null then (${ended.endedOn})::text end as "termEndedOn",
               (g.ended_on is not null or ${ended.shown}) as shown,
               oh.field_meta as "fieldMeta",
               oh.seat_up_next as "seatUpNext",
               oh.term_limited as "termLimited",
               oh.not_running as "notRunning",
               oh.cash_on_hand_cents::float8 as "cashOnHandCents",
               oh.cash_as_of::text as "cashAsOf",
               oh.cash_source_url as "cashSourceUrl",
               o.office_type_id as "officeTypeId",
               (${today})::text as today,
               oh.roles,
               p.first_name as first,
               p.last_name as last,
               p.suffix,
               p.party,
               ${ownSitesSql(sql`oh.person_id`)} as "ownSites",
               ${GOVERNMENT_SITES_SQL} as "governmentSites"
        from officeholders oh
        join people p on p.id = oh.person_id
        join offices o on o.id = oh.office_id
        join jurisdictions j on j.id = o.jurisdiction_id
        cross join lateral (select ${governmentEndedOn} as ended_on) g
        where oh.office_id = ${input.officeId}::uuid
          and case when g.ended_on is null then oh.until is null
                   else oh.until = g.ended_on
                        or (oh.until is null and (oh.since is null or oh.since <= g.ended_on)) end
          and not ${personTakenDown(sql`oh.person_id`)}
        order by ${ended.inTerm} desc, oh.seat_up_next desc nulls last, oh.since asc nulls last,
                 p.name`,
    'objects',
  );
  const rows = read.filter((row) => row.shown);
  const persons = await personSummaryRows(db, {
    ids: rows.map((row) => row.personId),
    viewerId: input.viewerId,
    includeRosterOnly: true,
    now: input.now,
    ctx: input.ctx,
  });
  const says = new Map<string, HolderSays>();
  const officeholders = rows.flatMap((row) => {
    const person = persons.get(row.personId);
    if (person === undefined) {
      return [];
    }
    const proof = officeholderFieldMeta(row.fieldMeta, row, { now: input.now });
    const name = holderNameProof(row.fieldMeta, {
      now: input.now,
      ownSites: row.ownSites,
      governmentSites: row.governmentSites,
    });
    const leaving = officeholderLeavingMeta(row.fieldMeta, row, input.now);
    if (leaving.termLimited !== null || leaving.notRunning !== null) {
      says.set(row.personId, { ...leaving, first: row.first, last: row.last, suffix: row.suffix });
    }
    // Who has left the seat, or whose term ran out, has no role in the body any more.
    const { roles, invalid } =
      row.until === null && row.termEndedOn === null
        ? holderRolesOf(row.roles, { ...row, now: input.now })
        : { roles: [], invalid: [] };
    for (const column of [...proof.invalid, ...name.invalid, ...leaving.invalid, ...invalid]) {
      input.ctx.log.warn('civic.field_meta_invalid', { column });
    }
    return [
      {
        person,
        seatLabel: row.seatLabel,
        since: row.since,
        until: row.until,
        termEnd: row.termEnd,
        termEndedOn: row.termEndedOn,
        fieldMeta: proof.entries,
        nameProof: name.proof,
        seatUpNext: row.seatUpNext,
        termLimited: row.termLimited,
        notRunning: row.notRunning,
        cashOnHandCents: row.cashOnHandCents,
        cashAsOf: row.cashAsOf,
        cashSourceUrl: sendableAddress(row.cashSourceUrl),
        roles,
      },
    ];
  });
  return {
    officeholders,
    parties: rows.map((row) => row.party),
    says,
    termLongOver: read.length - rows.length,
  };
}

/** The first `limit` candidacies of the upcoming elections in E-OFF-02's order. */
async function firstCandidates(
  db: Db,
  input: {
    officeId: string;
    today: string;
    limit: number;
    viewerId: string | null;
    now: Date;
    ctx: CivicReadContext;
  },
): Promise<CandidacyView[]> {
  const rows = await listCandidacyIds(db, {
    officeId: input.officeId,
    electionId: null,
    today: input.today,
    after: null,
    limit: input.limit,
  });
  const page = rows.slice(0, input.limit);
  const views = await loadCandidacyViews(db, {
    ids: page.map((row) => row.id),
    viewerId: input.viewerId,
    now: input.now,
    ctx: input.ctx,
  });
  return page.flatMap((row) => {
    const view = views.get(row.id);
    return view === undefined ? [] : [view];
  });
}

/** The most candidates the public page names; it counts any more. */
const PUBLIC_CANDIDATES_MAX = 300;

/** The candidates the public page of an office names, whose page has no second request to read on. */
export async function loadPublicCandidates(
  deps: Deps,
  detail: Pick<OfficeDetail, 'id' | 'jurisdiction' | 'candidates' | 'candidatesCount'>,
  now: Date,
): Promise<readonly CandidacyView[]> {
  return detail.candidatesCount <= PAGE_CANDIDATES_MAX
    ? detail.candidates
    : firstCandidates(deps.db, {
        officeId: detail.id,
        today: localDateTimeIn(detail.jurisdiction.timezone, now).date,
        limit: PUBLIC_CANDIDATES_MAX,
        viewerId: null,
        now,
        ctx: civicReadContextOf(deps),
      });
}

/** The candidates of the page, and how many there are. */
async function readCandidates(
  db: Db,
  input: {
    officeId: string;
    today: string;
    viewerId: string | null;
    now: Date;
    ctx: CivicReadContext;
  },
): Promise<{ candidates: CandidacyView[]; count: number }> {
  const [candidates, count] = await Promise.all([
    firstCandidates(db, { ...input, limit: PAGE_CANDIDATES_MAX }),
    countUpcomingCandidacies(db, { officeId: input.officeId, today: input.today }),
  ]);
  return { candidates, count };
}

/** The current holders up next in L-holders-up-next order, at most WIN_MONEY_HOLDERS, as the win path builders take them. */
export function winHoldersUpNext(
  officeholders: readonly OfficeholderInput[],
  office: Pick<OfficeSummary, 'seats' | 'seatsKnown' | 'bodySize'>,
): HolderUpNextRef[] {
  const byPerson = new Map(officeholders.map((holder) => [holder.person.id, holder]));
  return holdersUpNext(
    officeholders.map((holder) => ({
      personId: holder.person.id,
      since: holder.since,
      // readOfficeholders reads current holders only.
      until: null,
      seatUpNext: holder.seatUpNext,
      termLimited: holder.termLimited,
      notRunning: holder.notRunning,
      cashOnHandCents: holder.cashOnHandCents,
      cashAsOf: holder.cashAsOf,
      cashSourceUrl: holder.cashSourceUrl,
    })),
    office.seats,
    office.bodySize,
    office.seatsKnown,
  )
    .slice(0, WIN_MONEY_HOLDERS)
    .flatMap((scoring) => {
      const holder = byPerson.get(scoring.personId);
      return holder === undefined
        ? []
        : [
            {
              personId: holder.person.id,
              slug: holder.person.slug,
              name: holder.person.name,
              cashOnHandCents: holder.cashOnHandCents,
              cashAsOf: holder.cashAsOf,
            },
          ];
    });
}

/**
 * The issues the record part reads (D-943): a personal viewer's issues, starred first, then
 * issues.sort; otherwise (logged out, a viewer with no issues, a public page) the office's
 * impactIssueId when there is one.
 */
export function winIssueIds(
  summary: Pick<OfficeSummary, 'impactMode' | 'impactIssueId'>,
  viewerIssues: ReadonlyArray<UserIssue & { sort: number }>,
): string[] {
  if (summary.impactMode === 'personal' && viewerIssues.length > 0) {
    return [...viewerIssues]
      .sort((a, b) => Number(b.starred) - Number(a.starred) || a.sort - b.sort)
      .map((issue) => issue.issueId);
  }
  return summary.impactIssueId === null ? [] : [summary.impactIssueId];
}

/**
 * OfficeDetail of one office for a viewer (null when logged out); null when the office does not
 * resolve. The public office page calls it with a null viewer and `publicPage` true, which builds
 * every part exactly as for a logged-out viewer (D-165, D-949).
 */
export async function loadOfficeDetail(
  deps: Deps,
  input: {
    idOrSlug: string;
    viewerId: string | null;
    singleIssueId: string | null;
    now: Date;
    publicPage?: boolean;
  },
): Promise<OfficeDetail | null> {
  const { db } = deps;
  const { viewerId, now } = input;
  const publicPage = input.publicPage ?? false;
  const office = await resolveOffice(db, input.idOrSlug);
  if (office === null) {
    return null;
  }
  const ctx = civicReadContextOf(deps);
  const summaries = await loadOfficeSummaryEntries(db, {
    ids: [office.id],
    viewerId,
    singleIssueId: input.singleIssueId,
    now,
    ctx,
    publicPage,
  });
  const entry = summaries.get(office.id);
  if (entry === undefined) {
    return null;
  }
  const { summary } = entry;
  const today = localDateTimeIn(office.timezone, now).date;
  const officeId = office.id;
  // The record context is resolved once for the request; both pointers read it.
  const recordCtx = resolveRecordContext(deps, now);
  // The scope of the office's money is worked out once: the win path, the race and the pointers read it.
  const moneyScopeRead = recordCtx.then((context) =>
    officeMoneyScopeOf(db, context, { id: officeId, level: summary.level, state: summary.state }),
  );
  const people = Promise.all([
    readOfficeholders(db, { officeId, viewerId, now, ctx }),
    readCandidates(db, { officeId, today, viewerId, now, ctx }),
  ]);
  const viewerIssuesRead = readViewerIssues(db, viewerId);
  const detailRow = readDetailRow(db, officeId);
  // Parts (c) and (d) of the win path: one call of each builder once the holders and issues are read.
  const winParts = Promise.all([people, viewerIssuesRead, moneyScopeRead]).then(
    ([[holderList], issues, moneyScope]) => {
      const holders = winHoldersUpNext(holderList.officeholders, summary);
      return Promise.all([
        buildWinPathMoney(deps, {
          officeId,
          state: summary.state,
          officeTypeId: summary.officeTypeId,
          level: summary.level,
          moneyScope,
          holdersUpNext: holders,
          publicPage,
          now,
        }),
        buildWinPathRecord(deps, {
          officeId,
          officeTypeId: summary.officeTypeId,
          holdersUpNext: holders,
          viewerIssueIds: winIssueIds(summary, issues),
          publicPage,
          now,
        }),
      ]);
    },
  );
  // The Record sections of every person listed, read once for the pointers, the positions and the
  // track records.
  const listedRead = Promise.all([people, recordCtx]).then(
    async ([[holderList, candidateList], context]) => {
      const listed = [
        ...holderList.officeholders.map((holder) => holder.person),
        ...candidateList.candidates.map((candidacy) => candidacy.person),
      ].map((person) => ({
        personId: person.id,
        slug: person.slug,
        rosterOnly: person.rosterOnly,
      }));
      const personIds = [...new Set(listed.map((person) => person.personId))];
      const standings = await recordStandingsOf(db, context, personIds);
      return { context, listed, personIds, standings, sections: standings.sections };
    },
  );
  // Every person listed gets positions on the viewer's issues, in one batch (D-949 item 4).
  const positionsRead = Promise.all([listedRead, viewerIssuesRead]).then(
    ([{ listed, sections }, issues]) =>
      personPositions(deps, {
        people: listed,
        sections,
        viewerIssueIds: winIssueIds(summary, issues),
        fallbackIssueId: summary.impactIssueId,
        mode: 'row',
        publicPage,
        now,
      }),
  );
  const [
    row,
    powers,
    issueRelevance,
    elections,
    results,
    [holders, candidates],
    recordPointers,
    trackRecords,
    raceMoney,
    seatCampaigns,
    viewerIssues,
    runners,
    runnersCount,
    electorContests,
    fundingPointer,
    financeReports,
    contactPoints,
    electionOffice,
    incomingWinners,
    lastBallot,
    payYears,
    pastHolders,
    leaving,
    [winMoney, winRecord],
    positions,
    seatFacts,
  ] = await Promise.all([
    detailRow,
    readPowers(db, officeId),
    readIssueRelevance(db, officeId),
    readElections(db, { officeId, today, nextId: summary.nextElection?.id ?? null, now, ctx }),
    readResults(db, officeId, ctx.log),
    people,
    // Every person listed gets a record pointer, in one batch after both lists are read.
    listedRead.then(({ context, personIds, sections }) =>
      officeRecordPointers(db, context, { personIds, viewerId, sections }),
    ),
    listedRead.then(({ context, listed, standings }) =>
      loadTrackRecords(db, context, { people: listed, standings }),
    ),
    // The money of the race, of everyone in it, in the candidate list's order (D-1117).
    Promise.all([recordCtx, moneyScopeRead]).then(([context, moneyScope]) =>
      officeRaceMoney(db, context, { office: { ...summary, id: officeId, moneyScope }, today }),
    ),
    Promise.all([recordCtx, moneyScopeRead]).then(([context, moneyScope]) =>
      loadSeatCampaigns(db, context, { officeId, moneyScope, today }),
    ),
    viewerIssuesRead,
    listDeclaredRunners(db, {
      officeId,
      viewerId,
      cursor: null,
      limit: DECLARED_RUNNERS_ON_OFFICE_PAGE,
      media: ctx.media,
      now,
    }),
    countDeclaredRunners(db, { officeId, viewerId, now }),
    loadElectorContests(db, { ids: [officeId], now, ctx }),
    Promise.all([recordCtx, moneyScopeRead]).then(([context, moneyScope]) =>
      officeFundingPointer(db, context, { id: officeId, moneyScope, today }),
    ),
    loadFinanceReports(db, { ids: [officeId], now, ctx }),
    loadContactPoints(db, summary),
    loadElectionOffice(db, { officeId, now }),
    loadIncomingWinners(db, { office: summary, timezone: office.timezone, now }),
    loadLastBallot(db, { officeId, today, viewerId, now, ctx }),
    loadPayYears(db, officeId),
    loadPastHolders(db, { officeId, today, now }),
    Promise.all([people, detailRow]).then(([[{ officeholders, says }], detail]) =>
      loadLeaving(db, {
        office: {
          ...summary,
          id: officeId,
          termYears: detail?.termYears ?? null,
          termLimitTerms: detail?.termLimitTerms ?? null,
        },
        today,
        holders: officeholders,
        says,
      }),
    ),
    winParts,
    positionsRead,
    detailRow.then((detail) =>
      loadSeatFacts(db, { officeId, stored: detail?.unnamedSeats ?? null }),
    ),
  ]);
  if (row === null) {
    return null;
  }
  const personal = summary.impactMode === 'personal';
  const impact = buildImpactBlock({
    mode: summary.impactMode,
    viewerIssues: personal ? viewerIssues : [],
    impactIssueId: summary.impactIssueId,
    headlineIssueId: summary.headlineIssueId,
    impactExact: entry.impactExact,
    officeIssues: issueRelevance,
    issueSort: new Map(viewerIssues.map((issue) => [issue.issueId, issue.sort])),
    officePowers: powers,
    scale: row.scale,
    pivot: row.pivot,
    termFactor: row.termFactor,
    districtPopulation: row.districtPopulation,
    districtPopulationSource: populationSourceOf(row.districtPopulationMeta, ctx),
    jurisdictionPopulation: row.jurisdictionPopulation,
    jurisdictionPopulationSource: populationSourceOf(row.jurisdictionPopulationMeta, ctx),
  });
  const unnamedSeats = unnamedSeatsOf(
    {
      stored: row.unnamedSeats,
      office: summary,
      termYears: row.termYears,
      today,
      holders: holders.officeholders,
      facts: seatFacts,
      otherOffices: row.otherOffices,
    },
    () => {
      ctx.log.warn('civic.unnamed_seats_invalid', {});
    },
  );
  return buildOfficeDetail(
    {
      now,
      summary,
      row,
      impact,
      powers,
      issueRelevance,
      nextElectionDetail: elections.next,
      upcomingElections: elections.upcoming,
      results,
      electorContests: electorContests.get(officeId) ?? [],
      officeholders: holders.officeholders,
      holderParties: holders.parties,
      holdersNotKnown: seatsWithHolderNotKnown({
        office: summary,
        sharesBody: row.sharesBody,
        vacancies: entry.row.vacantSeatsUpNext,
        answered: answeredSeats(unnamedSeats),
        holders: new Set(holders.officeholders.map(({ person }) => person.id)).size,
        termLongOver: holders.termLongOver,
      }),
      unnamedSeats,
      leaving,
      incomingWinners,
      lastBallot,
      payYears,
      pastHolders,
      candidates: candidates.candidates,
      candidatesCount: candidates.count,
      recordPointers,
      trackRecords,
      raceMoney,
      seatCampaigns,
      positions,
      fundingPointer,
      declaredRunners: runners.items,
      declaredRunnersCount: runnersCount,
      financeReports: financeReports.get(officeId) ?? [],
      contactPoints,
      electionOffice,
      win: { row: entry.row, money: winMoney, record: winRecord, today },
    },
    (column) => {
      ctx.log.warn('civic.field_meta_invalid', { column });
    },
  );
}
