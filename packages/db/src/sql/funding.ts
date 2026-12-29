import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';
import {
  donorEntities,
  financeFilerLinks,
  moneyFilers,
  moneyPersonCycles,
  moneyScopes,
} from '../schema/money.ts';
import type {
  DonorEntityRow,
  FinanceFilerLinkRow,
  MoneyFilerRow,
  MoneyPersonCycleRow,
  MoneyScopeRow,
} from '../schema/money.ts';
import { seatsKnownSql } from './seats-known.ts';
import { personTakenDown } from './taken-down.ts';

// The funding reads (E-FND-01 to E-FND-04, the person's Funding key and the office pointer). Each
// function is one statement, or none for an empty input, and names the index it uses. Nothing here
// writes.

/** A person's person-cycles of one money scope, newest period first. */
export async function personCycles(
  db: Db | Tx,
  personId: string,
  scope: string,
): Promise<MoneyPersonCycleRow[]> {
  // index: money_person_cycles_person_key
  return db
    .select()
    .from(moneyPersonCycles)
    .where(and(eq(moneyPersonCycles.personId, personId), eq(moneyPersonCycles.scope, scope)))
    .orderBy(sql`${moneyPersonCycles.cycle} desc`);
}

/** The person-cycles of many people of one money scope, in one statement. */
export async function peopleCycles(
  db: Db | Tx,
  personIds: readonly string[],
  scope: string,
): Promise<MoneyPersonCycleRow[]> {
  if (personIds.length === 0) {
    return [];
  }
  // index: money_person_cycles_person_key
  return db
    .select()
    .from(moneyPersonCycles)
    .where(
      and(inArray(moneyPersonCycles.personId, [...personIds]), eq(moneyPersonCycles.scope, scope)),
    )
    .orderBy(asc(moneyPersonCycles.personId), sql`${moneyPersonCycles.cycle} desc`);
}

/**
 * The person-cycles of many people over many money scopes, in one statement: by person, newest
 * period first, then scope in byte order.
 */
export async function peopleCyclesInScopes(
  db: Db | Tx,
  personIds: readonly string[],
  scopes: readonly string[],
): Promise<MoneyPersonCycleRow[]> {
  if (personIds.length === 0 || scopes.length === 0) {
    return [];
  }
  // index: money_person_cycles_person_key
  return db
    .select()
    .from(moneyPersonCycles)
    .where(
      and(
        inArray(moneyPersonCycles.personId, [...new Set(personIds)]),
        inArray(moneyPersonCycles.scope, [...new Set(scopes)]),
      ),
    )
    .orderBy(
      asc(moneyPersonCycles.personId),
      sql`${moneyPersonCycles.cycle} desc`,
      sql`${moneyPersonCycles.scope} collate "C"`,
    );
}

/** `<election id>|<cycle>` of a race-pending pair. */
export function racePairKey(electionId: string, cycle: number): string {
  return `${electionId}|${String(cycle)}`;
}

/** The pairs among `pairs` for which any person-cycle is `race_pending`, as racePairKey values. */
export async function racePendingKeys(
  db: Db | Tx,
  pairs: ReadonlyArray<{ electionId: string; cycle: number }>,
): Promise<Set<string>> {
  if (pairs.length === 0) {
    return new Set();
  }
  // index: money_person_cycles_election
  const rows = await db.execute<{ election_id: string; cycle: number }>(
    sql`select distinct pc.election_id, pc.cycle
        from money_person_cycles pc
        where pc.coverage = 'race_pending'
          and (pc.election_id, pc.cycle) in (
            select e, c from unnest(${sql.param(pairs.map((p) => p.electionId))}::uuid[],
                                    ${sql.param(pairs.map((p) => p.cycle))}::int[]) as u(e, c))`,
    'objects',
  );
  return new Set(rows.map((row) => racePairKey(row.election_id, row.cycle)));
}

/** A person's finance links of one scope in the given periods, by period and key. */
export async function personLinks(
  db: Db | Tx,
  personId: string,
  scope: string,
  cycles: readonly number[],
): Promise<FinanceFilerLinkRow[]> {
  if (cycles.length === 0) {
    return [];
  }
  // index: finance_filer_links_person
  return db
    .select()
    .from(financeFilerLinks)
    .where(
      and(
        eq(financeFilerLinks.personId, personId),
        eq(financeFilerLinks.scope, scope),
        inArray(financeFilerLinks.cycle, [...cycles]),
      ),
    )
    .orderBy(asc(financeFilerLinks.cycle), asc(financeFilerLinks.sourceKey));
}

/** What receiptsThroughLinks reads of a finance link. */
export type LinkReach = {
  linkKey: string;
  cycle: number;
  fecCommitteeId: string | null;
  fecCandidateId: string | null;
  filerKind: string;
};

/** A money row as the funding reads use it, with the key of the link it was found through. */
export type ReceiptRow = {
  id: string;
  key: string;
  cycle: number;
  channel: string;
  election: string | null;
  electionYear: number | null;
  entityId: string;
  /** The giving entity's key. */
  entityKey: string;
  committeeId: string | null;
  recipientCommitteeId: string | null;
  candidateId: string | null;
  recipientKind: string | null;
  viaCommitteeId: string | null;
  viaCommitteeName: string | null;
  amountNetCents: number | null;
  refundsCents: number | null;
  refundSource: string | null;
  voidsUnloadedCents: number | null;
  count: number | null;
  countKind: string;
  smallGroup: boolean;
  builtFrom: string;
  noticeCents: number | null;
  through: string;
  sourceFiles: number[] | null;
  filerStatus: string;
  linkKey: string;
};

type ReceiptDbRow = Omit<ReceiptRow, 'sourceFiles' | 'amountNetCents'> & {
  amountNetCents: number | string | null;
  refundsCents: number | string | null;
  voidsUnloadedCents: number | string | null;
  noticeCents: number | string | null;
  sourceFiles: Array<number | string> | null;
};

function num(value: number | string | null): number | null {
  return value === null ? null : Number(value);
}

/**
 * Every federal money row reached through the given links (D-582 item 1), each with the key of the
 * first link, by link key, it was found through. A `fec_candidate` link reaches by candidate id
 * only; a committee link by its committee only, so a campaign's own rows are never found twice.
 */
export async function receiptsThroughLinks(
  db: Db | Tx,
  links: readonly LinkReach[],
  channels?: readonly string[],
): Promise<ReceiptRow[]> {
  if (links.length === 0 || channels?.length === 0) {
    return [];
  }
  const committee = links.map((l) => (l.filerKind === 'fec_committee' ? l.fecCommitteeId : null));
  const candidate = links.map((l) => (l.filerKind === 'fec_candidate' ? l.fecCandidateId : null));
  const channelList = channels === undefined ? null : [...channels];
  // index: money_receipts_recipient, money_receipts_candidate, donor_entities_pkey
  const rows = await db.execute<ReceiptDbRow>(
    sql`with l as (
          select * from unnest(${sql.param(links.map((l) => l.linkKey))}::text[],
                               ${sql.param(links.map((l) => l.cycle))}::int[],
                               ${sql.param(committee)}::text[],
                               ${sql.param(candidate)}::text[])
            as l(link_key, cycle, committee_id, candidate_id))
        select distinct on (r.id)
               r.id, r.source_key as "key", r.cycle, r.channel, r.election,
               r.election_year as "electionYear", r.entity_id as "entityId",
               e.source_key as "entityKey",
               r.committee_id as "committeeId", r.recipient_committee_id as "recipientCommitteeId",
               r.candidate_id as "candidateId", r.recipient_kind as "recipientKind",
               r.via_committee_id as "viaCommitteeId", r.via_committee_name as "viaCommitteeName",
               r.amount_net_cents::float8 as "amountNetCents",
               r.refunds_cents::float8 as "refundsCents", r.refund_source as "refundSource",
               r.voids_unloaded_cents::float8 as "voidsUnloadedCents", r.count,
               r.count_kind as "countKind", r.small_group as "smallGroup",
               r.built_from as "builtFrom", r.notice_cents::float8 as "noticeCents",
               r.through::text as through, r.source_files::float8[] as "sourceFiles",
               r.filer_status as "filerStatus", l.link_key as "linkKey"
        from l
        join money_receipts r on r.scope = 'federal' and r.cycle = l.cycle
          and ((l.committee_id is not null and r.recipient_committee_id = l.committee_id)
            or (l.candidate_id is not null and l.committee_id is null and r.candidate_id = l.candidate_id))
        join donor_entities e on e.id = r.entity_id
        where (${channelList === null ? null : sql.param(channelList)}::text[] is null
               or r.channel = any(${channelList === null ? null : sql.param(channelList)}::text[]))
        order by r.id, l.link_key`,
    'objects',
  );
  return rows.map((row) => ({
    ...row,
    cycle: row.cycle,
    electionYear: num(row.electionYear),
    count: num(row.count),
    amountNetCents: num(row.amountNetCents),
    refundsCents: num(row.refundsCents),
    voidsUnloadedCents: num(row.voidsUnloadedCents),
    noticeCents: num(row.noticeCents),
    sourceFiles: row.sourceFiles === null ? null : row.sourceFiles.map(Number),
  }));
}

/** The named entities with the given ids. */
export async function entitiesByIds(
  db: Db | Tx,
  ids: readonly string[],
): Promise<DonorEntityRow[]> {
  if (ids.length === 0) {
    return [];
  }
  // index: donor_entities_pkey
  return db
    .select()
    .from(donorEntities)
    .where(inArray(donorEntities.id, [...new Set(ids)]));
}

/** The committee with an FEC id, or null. */
export async function entityByFecId(db: Db | Tx, fecId: string): Promise<DonorEntityRow | null> {
  // index: donor_entities_fec_committee_id_key
  const [row] = await db
    .select()
    .from(donorEntities)
    .where(eq(donorEntities.fecCommitteeId, fecId));
  return row ?? null;
}

/** The filer rows of the given committees in the given periods. */
export async function filersFor(
  db: Db | Tx,
  entityIds: readonly string[],
  cycles: readonly number[],
): Promise<MoneyFilerRow[]> {
  if (entityIds.length === 0 || cycles.length === 0) {
    return [];
  }
  // index: money_filers_entity_cycle_key
  return db
    .select()
    .from(moneyFilers)
    .where(
      and(
        inArray(moneyFilers.entityId, [...new Set(entityIds)]),
        inArray(moneyFilers.cycle, [...new Set(cycles)]),
      ),
    )
    .orderBy(asc(moneyFilers.cycle), asc(moneyFilers.sourceKey));
}

/** A comparison row as the funding reads use it. */
export type ComparisonRow = {
  entityId: string;
  cycle: number;
  channel: string;
  campaignGroup: string;
  campaignsCount: number | null;
  medianCents: number | null;
  officeholdersHouse: number | null;
  officeholdersSenate: number | null;
  spenderTotalCents: number | null;
  spenderCandidateCount: number | null;
  spenderThrough: string | null;
};

type ComparisonDbRow = Omit<ComparisonRow, 'medianCents' | 'spenderTotalCents'> & {
  medianCents: number | string | null;
  spenderTotalCents: number | string | null;
};

const COMPARISON_COLUMNS = sql`c.entity_id as "entityId", c.cycle, c.channel,
  c.campaign_group as "campaignGroup", c.campaigns_count as "campaignsCount",
  c.median_cents::float8 as "medianCents", c.officeholders_house as "officeholdersHouse",
  c.officeholders_senate as "officeholdersSenate",
  c.spender_total_cents::float8 as "spenderTotalCents",
  c.spender_candidate_count as "spenderCandidateCount", c.spender_through::text as "spenderThrough"`;

function comparisonOf(row: ComparisonDbRow): ComparisonRow {
  return {
    ...row,
    cycle: row.cycle,
    medianCents: num(row.medianCents),
    spenderTotalCents: num(row.spenderTotalCents),
  };
}

/** The comparison rows of the given (entity, period, channel, campaign group) keys. */
export async function comparisonsFor(
  db: Db | Tx,
  rows: ReadonlyArray<{ entityId: string; cycle: number; channel: string; campaignGroup: string }>,
): Promise<ComparisonRow[]> {
  if (rows.length === 0) {
    return [];
  }
  // index: money_comparisons_row_key
  const found = await db.execute<ComparisonDbRow>(
    sql`select ${COMPARISON_COLUMNS}
        from money_comparisons c
        where (c.entity_id, c.cycle, c.channel, c.campaign_group) in (
          select e, y, ch, g
          from unnest(${sql.param(rows.map((r) => r.entityId))}::uuid[],
                      ${sql.param(rows.map((r) => r.cycle))}::int[],
                      ${sql.param(rows.map((r) => r.channel))}::text[],
                      ${sql.param(rows.map((r) => r.campaignGroup))}::text[]) as u(e, y, ch, g))`,
    'objects',
  );
  return found.map(comparisonOf);
}

/** A committee's group-`all` comparison rows: its reach counts and spender totals. */
export async function entityReachRows(db: Db | Tx, entityId: string): Promise<ComparisonRow[]> {
  // index: money_comparisons_row_key (entity prefix)
  const found = await db.execute<ComparisonDbRow>(
    sql`select ${COMPARISON_COLUMNS}
        from money_comparisons c
        where c.entity_id = ${entityId}::uuid and c.campaign_group = 'all'
        order by c.cycle desc, c.channel`,
    'objects',
  );
  return found.map(comparisonOf);
}

/** A filing a row cites, with the name of the committee that filed it when it is a named entity. */
export type FilingRow = {
  fileNumber: number;
  filerCommitteeId: string;
  form: string;
  reportName: string | null;
  coverageFrom: string | null;
  coverageThrough: string | null;
  filerEntityName: string | null;
};

/** The filings with the given file numbers. */
export async function filingsFor(
  db: Db | Tx,
  fileNumbers: readonly number[],
): Promise<FilingRow[]> {
  if (fileNumbers.length === 0) {
    return [];
  }
  // index: money_filings_pkey, donor_entities_fec_committee_id_key
  const rows = await db.execute<FilingRow & { fileNumber: number | string }>(
    sql`select f.file_number::float8 as "fileNumber", f.filer_committee_id as "filerCommitteeId",
               f.form, f.report_name as "reportName", f.coverage_from::text as "coverageFrom",
               f.coverage_through::text as "coverageThrough",
               coalesce(e.display_name, e.name_as_filed) as "filerEntityName"
        from money_filings f
        left join donor_entities e on e.fec_committee_id = f.filer_committee_id
        where f.file_number = any(${sql.param([...new Set(fileNumbers)])}::bigint[])`,
    'objects',
  );
  return rows.map((row) => ({ ...row, fileNumber: row.fileNumber }));
}

/** One money scope's row (its periods, hosts, state site and topic-line state), or null when it is not loaded. */
export async function moneyScopeRow(db: Db | Tx, scope: string): Promise<MoneyScopeRow | null> {
  // index: money_scopes_scope_key
  const [row] = await db.select().from(moneyScopes).where(eq(moneyScopes.scope, scope));
  return row ?? null;
}

/** The rows of the given money scopes that are loaded, by scope, in one statement. */
export async function moneyScopeRows(
  db: Db | Tx,
  scopes: readonly string[],
): Promise<Map<string, MoneyScopeRow>> {
  if (scopes.length === 0) {
    return new Map();
  }
  // index: money_scopes_scope_key
  const rows = await db
    .select()
    .from(moneyScopes)
    .where(inArray(moneyScopes.scope, [...new Set(scopes)]));
  return new Map(rows.map((row) => [row.scope, row]));
}

/**
 * The newest period of each given scope that a holder of, or a candidate for, an office filed for that
 * office, by office id. One statement, by the people of the offices: the periods have no index by office.
 */
export async function officeLocalPeriods(
  db: Db | Tx,
  input: { officeIds: readonly string[]; scopes: readonly string[] },
): Promise<Map<string, { scope: string; cycle: number }[]>> {
  const out = new Map<string, { scope: string; cycle: number }[]>();
  if (input.officeIds.length === 0 || input.scopes.length === 0) {
    return out;
  }
  // index: officeholders_office, elections_contest_key, candidacies_election, money_person_cycles_person_key
  const rows = await db.execute<{ office_id: string; scope: string; cycle: number }>(
    sql`with o as (select unnest(${sql.param([...new Set(input.officeIds)])}::uuid[]) as id),
             p as (select o.id, oh.person_id from o join officeholders oh on oh.office_id = o.id
                   union
                   select o.id, c.person_id from o join elections e on e.office_id = o.id
                     join candidacies c on c.election_id = e.id)
        select p.id as office_id, m.scope, max(m.cycle)::int as cycle
        from p join money_person_cycles m on m.person_id = p.person_id and m.office_id = p.id
        where m.scope = any(${sql.param([...input.scopes])}::text[])
        group by p.id, m.scope`,
    'objects',
  );
  for (const { office_id: id, scope, cycle } of rows) {
    out.set(id, [...(out.get(id) ?? []), { scope, cycle }]);
  }
  return out;
}

/** The federal money scope, or null before a money bundle is loaded. */
export async function federalScope(db: Db | Tx): Promise<MoneyScopeRow | null> {
  return moneyScopeRow(db, 'federal');
}

/** A loaded money scope as the method page lists it. */
export type MoneyPlaceRead = {
  scope: string;
  /** The periods with a report or a spending file loaded, newest first. */
  cycles: number[];
  /** The last day a summary of the scope covers: its own date, else the greatest of its periods. */
  through: string | null;
  checkedAt: string;
  officialHosts: string[] | null;
  siteUrl: string | null;
};

/**
 * Every loaded money scope with its periods, dates and site, by scope. A scope also names the
 * two-year period that has just begun: until a report or a spending file of it is loaded, it is no
 * period of the place.
 */
export async function moneyPlaces(db: Db | Tx): Promise<MoneyPlaceRead[]> {
  // A few dozen rows, one per money scope: a full read is the plan.
  const rows = await db.execute<MoneyPlaceRead>(
    sql`select s.scope,
               array(
                 select (p ->> 'cycle')::int from jsonb_array_elements(s.periods) p
                 where p ->> 'summary_through' is not null or p ->> 'spending_through' is not null
                 order by 1 desc
               ) as cycles,
               coalesce(s.through::text, (
                 select max(p ->> 'summary_through') from jsonb_array_elements(s.periods) p
               )) as through,
               to_char(s.checked_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "checkedAt",
               s.official_hosts as "officialHosts", s.state_site_url as "siteUrl"
        from money_scopes s
        order by s.scope collate "C"`,
    'objects',
  );
  return [...rows];
}

/** The money scopes that at least one person has a person-cycle in. */
export async function moneyScopesWithPeople(db: Db | Tx): Promise<ReadonlySet<string>> {
  // No index leads with the scope, so a scope with nobody costs a full read. A caller keeps the
  // answer for a load.
  const rows = await db.execute<{ scope: string }>(
    sql`select s.scope from money_scopes s
        where exists (select 1 from money_person_cycles c where c.scope = s.scope)`,
    'objects',
  );
  return new Set(rows.map((row) => row.scope));
}

/** The money scopes in which a person has a person-cycle, each once, in text order. */
export async function personScopes(db: Db | Tx, personId: string): Promise<string[]> {
  // index: money_person_cycles_person_key (its person_id prefix)
  const rows = await db.execute<{ scope: string }>(
    sql`select distinct scope collate "C" as scope from money_person_cycles where person_id = ${personId}::uuid
        order by 1`,
    'objects',
  );
  return rows.map((row) => row.scope);
}

/** What stateReceiptsThroughLinks reads of a state filer link. */
export type StateLinkReach = { linkKey: string; cycle: number; stateFilerId: string };

/** A state money row as the funding reads use it: a ReceiptRow with the state columns. */
export type StateReceiptRow = ReceiptRow & {
  stateFilerId: string;
  position: string | null;
  sourceUrl: string;
  matchedByName: boolean;
};

/**
 * Every state money row of one scope reached through the given state filer links (D-582 item 1):
 * a row of the link's own scope, state filer id and period, each with the key of the first link,
 * by link key, it was found through. Never by name or by person.
 */
export async function stateReceiptsThroughLinks(
  db: Db | Tx,
  scope: string,
  links: readonly StateLinkReach[],
  channels?: readonly string[],
): Promise<StateReceiptRow[]> {
  if (links.length === 0 || channels?.length === 0) {
    return [];
  }
  const channelList = channels === undefined ? null : [...channels];
  // index: money_receipts_state_filer, donor_entities_pkey
  const rows = await db.execute<
    Omit<StateReceiptRow, 'sourceFiles' | 'amountNetCents'> & {
      amountNetCents: number | string | null;
      refundsCents: number | string | null;
      voidsUnloadedCents: number | string | null;
      noticeCents: number | string | null;
      sourceFiles: Array<number | string> | null;
    }
  >(
    sql`with l as (
          select * from unnest(${sql.param(links.map((l) => l.linkKey))}::text[],
                               ${sql.param(links.map((l) => l.cycle))}::int[],
                               ${sql.param(links.map((l) => l.stateFilerId))}::text[])
            as l(link_key, cycle, state_filer_id))
        select distinct on (r.id)
               r.id, r.source_key as "key", r.cycle, r.channel, r.election,
               r.election_year as "electionYear", r.entity_id as "entityId",
               e.source_key as "entityKey",
               r.committee_id as "committeeId", r.recipient_committee_id as "recipientCommitteeId",
               r.candidate_id as "candidateId", r.recipient_kind as "recipientKind",
               r.via_committee_id as "viaCommitteeId", r.via_committee_name as "viaCommitteeName",
               r.amount_net_cents::float8 as "amountNetCents",
               r.refunds_cents::float8 as "refundsCents", r.refund_source as "refundSource",
               r.voids_unloaded_cents::float8 as "voidsUnloadedCents", r.count,
               r.count_kind as "countKind", r.small_group as "smallGroup",
               r.built_from as "builtFrom", r.notice_cents::float8 as "noticeCents",
               r.through::text as through, r.source_files::float8[] as "sourceFiles",
               r.filer_status as "filerStatus", l.link_key as "linkKey",
               r.state_filer_id as "stateFilerId", r.position, r.source_url as "sourceUrl",
               r.matched_by_name as "matchedByName"
        from l
        join money_receipts r on r.scope = ${scope} and r.state_filer_id = l.state_filer_id
          and r.cycle = l.cycle
        join donor_entities e on e.id = r.entity_id
        where (${channelList === null ? null : sql.param(channelList)}::text[] is null
               or r.channel = any(${channelList === null ? null : sql.param(channelList)}::text[]))
        order by r.id, l.link_key`,
    'objects',
  );
  return rows.map((row) => ({
    ...row,
    electionYear: num(row.electionYear),
    count: num(row.count),
    amountNetCents: num(row.amountNetCents),
    refundsCents: num(row.refundsCents),
    voidsUnloadedCents: num(row.voidsUnloadedCents),
    noticeCents: num(row.noticeCents),
    sourceFiles: row.sourceFiles === null ? null : row.sourceFiles.map(Number),
  }));
}

/** A period whose figures are not all shown: a filer link in dispute, or itemised gifts of too few people. */
export type DisputedPeriodRow = {
  personId: string;
  scope: string;
  cycle: number;
  /** True when a link to one of the person's own campaign filers is held or withdrawn. */
  disputed: boolean;
  /** True when it is a link outside spending is found through: a candidate's or a state filer's. */
  outside: boolean;
  /** True when one of the links is under a hold; false when each is only withdrawn or replaced. */
  held: boolean;
  /** The itemised gifts: made by fewer than five people, or by people the source gives no count of. */
  givers: 'few' | 'not_counted' | null;
};

/** Whether a finance link is held or withdrawn by an override in force. */
function linkDisputed(link: SQL): SQL {
  return sql`(exists (select 1 from record_holds h
                      where h.status = 'active' and h.target_type = 'finance_link'
                        and h.target_key = ${link}.source_key)
           or exists (select 1 from record_overrides w
                      where w.status = 'active' and w.target_type = 'finance_link'
                        and w.target_key = ${link}.source_key))`;
}

/**
 * The periods of the people in the scopes whose itemised gifts came from fewer than five people or
 * from people nobody counted, and those whose own campaign links are in dispute: a candidate, a
 * campaign committee or a state filer link under a hold or an override in force. The dispute says
 * that the finance id may be another person's, so it is of every period the id has (D-1169). One
 * statement whatever the number of people, scopes and periods.
 */
export async function disputedMoneyPeriods(
  db: Db | Tx,
  q: { personIds: readonly string[]; scopes: readonly string[] },
): Promise<DisputedPeriodRow[]> {
  if (q.personIds.length === 0 || q.scopes.length === 0) {
    return [];
  }
  // index: finance_filer_links_person, record_holds_one_target, record_overrides_one_target,
  // money_category_breakdowns_person
  return db.execute<DisputedPeriodRow>(
    sql`with own as materialized (
          select l.person_id, l.scope, l.cycle, l.filer_kind, l.source_key,
                 coalesce(l.fec_candidate_id, l.state_filer_id, l.fec_committee_id) as finance_id
          from finance_filer_links l
          where l.person_id = any(${sql.param([...new Set(q.personIds)])}::uuid[])
            and l.scope = any(${sql.param([...new Set(q.scopes)])}::text[])
            and (l.filer_kind <> 'fec_committee' or l.link_kind = 'campaign')
        ),
        disputed as materialized (
          select o.person_id, o.scope, o.finance_id,
                 bool_or(o.filer_kind <> 'fec_committee') as outside,
                 bool_or(exists (select 1 from record_holds h
                                 where h.status = 'active' and h.target_type = 'finance_link'
                                   and h.target_key = o.source_key)) as held
          from own o
          where ${linkDisputed(sql`o`)}
          group by o.person_id, o.scope, o.finance_id
        )
        select l.person_id as "personId", l.scope, l.cycle, true as disputed,
               bool_or(d.outside) as outside, bool_or(d.held) as held, null::text as givers
        from own l
        join disputed d on d.person_id = l.person_id and d.scope = l.scope
                       and d.finance_id = l.finance_id
        group by l.person_id, l.scope, l.cycle
        union all
        select b.person_id, b.scope, b.cycle, false, false, false,
               case b.withheld when 'few_contributors' then 'few' else 'not_counted' end
        from money_category_breakdowns b
        where b.person_id = any(${sql.param([...new Set(q.personIds)])}::uuid[])
          and b.scope = any(${sql.param([...new Set(q.scopes)])}::text[])
          and b.subject_kind = 'person' and b.givers = 'individuals'
          and b.withheld is not null`,
    'objects',
  );
}

/** An outside spending row for or against a person, with the first link it was found through. */
export type OutsideSpendingRow = {
  personId: string;
  scope: string;
  cycle: number;
  key: string;
  channel: string;
  position: string | null;
  entityKey: string;
  linkKey: string;
  amountNetCents: number | null;
  count: number | null;
  countKind: string;
  smallGroup: boolean;
  /** The FEC candidate id a federal row names; null for a state row. */
  candidateId: string | null;
};

/**
 * Every row of the given channels that is about one of the people, in every period of the given
 * scopes, each once per person: a federal row through the person's candidate link, a state row
 * through their state filer link. One statement whatever the number of people, scopes and periods.
 */
export async function outsideSpendingRows(
  db: Db | Tx,
  q: {
    personIds: readonly string[];
    scopes: readonly string[];
    federalChannels: readonly string[];
    stateChannels: readonly string[];
  },
): Promise<OutsideSpendingRow[]> {
  if (q.personIds.length === 0 || q.scopes.length === 0) {
    return [];
  }
  const persons = sql.param([...new Set(q.personIds)]);
  const scopes = sql.param([...new Set(q.scopes)]);
  // index: finance_filer_links_person, money_receipts_candidate, money_receipts_state_filer,
  // donor_entities_pkey
  const rows = await db.execute<
    OutsideSpendingRow & { amountNetCents: number | string | null; count: number | string | null }
  >(
    sql`with l as (
          select person_id, scope, cycle, source_key, filer_kind, fec_candidate_id, state_filer_id
          from finance_filer_links
          where person_id = any(${persons}::uuid[]) and scope = any(${scopes}::text[])),
        found as (
          select l.person_id, l.source_key as link_key, r.*
          from l
          join money_receipts r on r.scope = l.scope and r.cycle = l.cycle
            and r.candidate_id = l.fec_candidate_id
          where l.filer_kind = 'fec_candidate' and l.scope = 'federal'
            and l.fec_candidate_id is not null
            and r.channel = any(${sql.param([...q.federalChannels])}::text[])
          union all
          select l.person_id, l.source_key as link_key, r.*
          from l
          join money_receipts r on r.scope = l.scope and r.cycle = l.cycle
            and r.state_filer_id = l.state_filer_id
          where l.filer_kind = 'state_filer' and l.scope <> 'federal'
            and l.state_filer_id is not null
            and r.channel = any(${sql.param([...q.stateChannels])}::text[]))
        select distinct on (f.person_id, f.id)
               f.person_id as "personId", f.scope, f.cycle, f.source_key as key, f.channel,
               f.position, e.source_key as "entityKey", f.link_key as "linkKey",
               f.amount_net_cents::float8 as "amountNetCents", f.count,
               f.count_kind as "countKind", f.small_group as "smallGroup",
               f.candidate_id as "candidateId"
        from found f
        join donor_entities e on e.id = f.entity_id
        order by f.person_id, f.id, f.link_key collate "C"`,
    'objects',
  );
  return rows.map((row) => ({
    ...row,
    amountNetCents: num(row.amountNetCents),
    count: num(row.count),
  }));
}

/** An office's title and slug by its id, for the periods that name one. One statement. */
export async function officeNamesByIds(
  db: Db | Tx,
  officeIds: readonly string[],
): Promise<Map<string, { id: string; title: string; slug: string }>> {
  if (officeIds.length === 0) {
    return new Map();
  }
  // index: offices_pkey
  const rows = await db.execute<{ id: string; title: string; slug: string }>(
    sql`select id, title, slug from offices
        where id = any(${sql.param([...new Set(officeIds)])}::uuid[])
          and retired_at is null and not placeholder`,
    'objects',
  );
  return new Map(rows.map((row) => [row.id, row]));
}

/** The name of the government each office is of, by the office's id; no statement for no office. */
export async function officeJurisdictionNames(
  db: Db | Tx,
  officeIds: readonly string[],
): Promise<Map<string, string>> {
  if (officeIds.length === 0) {
    return new Map();
  }
  // index: offices_pkey, jurisdictions_pkey
  const rows = await db.execute<{ id: string; name: string }>(
    sql`select o.id, j.name
        from offices o join jurisdictions j on j.id = o.jurisdiction_id
        where o.id = any(${sql.param([...new Set(officeIds)])}::uuid[]) and not o.placeholder`,
    'objects',
  );
  return new Map(rows.map((row) => [row.id, row.name]));
}

/** An `unreconciled` committee of a period, with its key, name and line 23 figures. */
export type UnreconciledFiler = {
  entityId: string;
  entityKey: string;
  name: string;
  cycle: number;
  line23SummaryCents: number | null;
  line23ItemisedCents: number | null;
};

/** The committees whose line 23 is `unreconciled` in the given periods, by period and key. */
export async function unreconciledFilers(
  db: Db | Tx,
  cycles: readonly number[],
): Promise<UnreconciledFiler[]> {
  if (cycles.length === 0) {
    return [];
  }
  // index: money_filers_status
  const rows = await db.execute<
    UnreconciledFiler & {
      line23SummaryCents: number | string | null;
      line23ItemisedCents: number | string | null;
    }
  >(
    sql`select f.entity_id as "entityId", e.source_key as "entityKey",
               coalesce(e.display_name, e.name_as_filed) as name, f.cycle,
               f.line23_summary_cents::float8 as "line23SummaryCents",
               f.line23_itemised_cents::float8 as "line23ItemisedCents"
        from money_filers f
        join donor_entities e on e.id = f.entity_id
        where f.line23_status = 'unreconciled'
          and f.cycle = any(${sql.param([...new Set(cycles)])}::int[])
        order by f.cycle desc, e.source_key`,
    'objects',
  );
  return rows.map((row) => ({
    ...row,
    cycle: row.cycle,
    line23SummaryCents: num(row.line23SummaryCents),
    line23ItemisedCents: num(row.line23ItemisedCents),
  }));
}

/** One grouped count of committees by period, line and status; a status no committee has has no row. */
export type FilerStatusCount = {
  cycle: number;
  line: 'line23' | 'spending';
  status: string;
  count: number;
};

/** The committees of every period by line 23 status and by spending status. */
export async function filerStatusCounts(db: Db | Tx): Promise<FilerStatusCount[]> {
  // index: money_filers_status, money_filers_spend_status
  const rows = await db.execute<FilerStatusCount>(
    sql`select cycle, 'line23' as line, line23_status as status, count(*)::int as count
        from money_filers
        group by cycle, line23_status
        union all
        select cycle, 'spending' as line, spend_status as status, count(*)::int as count
        from money_filers
        where spend_status is not null
        group by cycle, spend_status`,
    'objects',
  );
  return rows;
}

/** The payment platforms, by key. */
export async function platforms(
  db: Db | Tx,
): Promise<Array<{ key: string; name: string; basis: string }>> {
  // index: donor_entities_platform
  return db.execute<{ key: string; name: string; basis: string }>(
    sql`select source_key as key, coalesce(display_name, name_as_filed) as name,
               platform_basis as basis
        from donor_entities
        where is_platform and retired_at is null and platform_basis is not null
        order by source_key`,
    'objects',
  );
}

/** A link from a committee, with what the funding reads need of the entity it points to. */
export type EntityLinkFrom = {
  key: string;
  linkType: string;
  toEntityId: string | null;
  toCommitteeId: string | null;
  toName: string | null;
  cycle: number | null;
  amountCents: number | null;
  shareBp: number | null;
  quote: string | null;
  quoteUrl: string | null;
  quoteReadOn: string | null;
  toKey: string | null;
  toFecId: string | null;
  toEntityName: string | null;
  toHasPage: boolean;
};

/** Every link from a committee, by type and key. */
export async function entityLinksFrom(db: Db | Tx, entityId: string): Promise<EntityLinkFrom[]> {
  // index: entity_links_from, donor_entities_pkey
  const rows = await db.execute<EntityLinkFrom & { amountCents: number | string | null }>(
    sql`select l.source_key as key, l.link_type as "linkType", l.to_entity_id as "toEntityId",
               l.to_committee_id as "toCommitteeId", l.to_name as "toName", l.cycle,
               l.amount_cents::float8 as "amountCents", l.share_bp as "shareBp", l.quote,
               l.quote_url as "quoteUrl", l.quote_read_on::text as "quoteReadOn",
               t.source_key as "toKey", t.fec_committee_id as "toFecId",
               coalesce(t.display_name, t.name_as_filed) as "toEntityName",
               coalesce(t.is_major is true and t.retired_at is null, false) as "toHasPage"
        from entity_links l
        left join donor_entities t on t.id = l.to_entity_id
        where l.from_entity_id = ${entityId}::uuid
        order by l.link_type, l.source_key`,
    'objects',
  );
  return rows.map((row) => ({
    ...row,
    cycle: num(row.cycle),
    amountCents: num(row.amountCents),
    shareBp: num(row.shareBp),
  }));
}

/** A committee's row that a finance link of a covered person-cycle reaches, for the page's totals. */
export type EntityShownRow = {
  key: string;
  channel: string;
  cycle: number;
  recipientKind: string | null;
  amountNetCents: number | null;
  voidsUnloadedCents: number | null;
  smallGroup: boolean;
  count: number | null;
  countKind: string;
  linkKey: string;
  electionsInCycle: number | null;
};

/**
 * Every federal row of a committee that a finance link of a covered person-cycle reaches, the race
 * rule applied (a pair with any `race_pending` person-cycle is not covered), each with the key of
 * the first such link.
 */
export async function entityReceiptTotals(
  db: Db | Tx,
  entityId: string,
): Promise<EntityShownRow[]> {
  // index: money_receipts_entity, finance_filer_links_committee, finance_filer_links_candidate,
  // money_person_cycles_person_key, money_person_cycles_election
  const rows = await db.execute<
    EntityShownRow & {
      amountNetCents: number | string | null;
      voidsUnloadedCents: number | string | null;
    }
  >(
    sql`select distinct on (r.id)
               r.source_key as key, r.channel, r.cycle, r.recipient_kind as "recipientKind",
               r.amount_net_cents::float8 as "amountNetCents",
               r.voids_unloaded_cents::float8 as "voidsUnloadedCents",
               r.small_group as "smallGroup", r.count, r.count_kind as "countKind",
               l.source_key as "linkKey", pc.elections_in_cycle as "electionsInCycle"
        from money_receipts r
        join finance_filer_links l on l.scope = 'federal' and l.cycle = r.cycle
          and ((l.filer_kind = 'fec_committee' and l.fec_committee_id = r.recipient_committee_id)
            or (l.filer_kind = 'fec_candidate' and l.fec_candidate_id = r.candidate_id))
        join money_person_cycles pc on pc.person_id = l.person_id and pc.scope = 'federal'
          and pc.cycle = l.cycle and pc.coverage = 'covered'
        where r.entity_id = ${entityId}::uuid and r.scope = 'federal'
          and (pc.election_id is null or not exists (
            select 1 from money_person_cycles p2
            where p2.election_id = pc.election_id and p2.cycle = pc.cycle
              and p2.coverage = 'race_pending'))
        order by r.id, l.source_key`,
    'objects',
  );
  return rows.map((row) => ({
    ...row,
    cycle: row.cycle,
    count: num(row.count),
    amountNetCents: num(row.amountNetCents),
    voidsUnloadedCents: num(row.voidsUnloadedCents),
    electionsInCycle: num(row.electionsInCycle),
  }));
}

/** The `money` bundle in force, or null. */
export async function newestMoneyBundle(
  db: Db | Tx,
): Promise<{ version: string; loadedAt: string } | null> {
  // index: data_bundles_loaded
  const [row] = await db.execute<{ version: string; loadedAt: string }>(
    sql`select version,
               to_char(loaded_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "loadedAt"
        from data_bundles
        where kind = 'money' and status = 'loaded' and loaded_at is not null
        order by loaded_at desc nulls first
        limit 1`,
    'objects',
  );
  return row ?? null;
}

/**
 * A state lobbying row as the funding reads send it (T-state_lobbying_rows). The filed spellings
 * (`employer_names_as_filed`) are never read here.
 */
export type StateLobbyingRead = {
  key: string;
  scope: string;
  kind: string;
  year: number;
  employerName: string;
  roleText: string | null;
  benefitKind: string | null;
  compensationCents: number | null;
  expensesCents: number | null;
  amountCents: number | null;
  amountText: string | null;
  crossCheck: string;
  crossCheckCents: number | null;
  sourceUrl: string;
  checkedAt: string;
};

type StateLobbyingDbRow = Omit<
  StateLobbyingRead,
  'compensationCents' | 'expensesCents' | 'amountCents' | 'crossCheckCents'
> & {
  compensationCents: number | string | null;
  expensesCents: number | string | null;
  amountCents: number | string | null;
  crossCheckCents: number | string | null;
};

const STATE_LOBBYING_COLUMNS = sql`r.source_key as key, r.scope::text as scope, r.kind, r.year,
  r.employer_display_name as "employerName", r.official_role_text as "roleText",
  r.benefit_kind as "benefitKind", r.compensation_cents::float8 as "compensationCents",
  r.expenses_cents::float8 as "expensesCents", r.amount_cents::float8 as "amountCents",
  r.amount_text as "amountText", r.cross_check as "crossCheck",
  r.cross_check_cents::float8 as "crossCheckCents", r.source_url as "sourceUrl",
  to_char(r.checked_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "checkedAt"`;

function stateLobbyingOf(row: StateLobbyingDbRow): StateLobbyingRead {
  return {
    ...row,
    compensationCents: num(row.compensationCents),
    expensesCents: num(row.expensesCents),
    amountCents: num(row.amountCents),
    crossCheckCents: num(row.crossCheckCents),
  };
}

/** A person's official rows (`official_employment`, `official_benefit`) of every state, newest year first, then key. */
export async function stateLobbyingForPerson(
  db: Db | Tx,
  personId: string,
): Promise<StateLobbyingRead[]> {
  // index: state_lobbying_rows_person
  const rows = await db.execute<StateLobbyingDbRow>(
    sql`select ${STATE_LOBBYING_COLUMNS}
        from state_lobbying_rows r
        where r.person_id = ${personId}::uuid
          and r.kind in ('official_employment', 'official_benefit')
        order by r.year desc, r.source_key`,
    'objects',
  );
  return rows.map(stateLobbyingOf);
}

/** The employer years linked by review to an entity, in every state scope, newest year first, then scope and key. */
export async function stateLobbyingForEntity(
  db: Db | Tx,
  entityId: string,
): Promise<StateLobbyingRead[]> {
  // index: state_lobbying_rows_entity
  const rows = await db.execute<StateLobbyingDbRow>(
    sql`select ${STATE_LOBBYING_COLUMNS}
        from state_lobbying_rows r
        where r.entity_id = ${entityId}::uuid and r.kind = 'employer_year'
        order by r.year desc, r.scope, r.source_key`,
    'objects',
  );
  return rows.map(stateLobbyingOf);
}

/** A person's own campaign filer in one period, for spendingLinesOf: an FEC committee id or a state filer id. */
export type SpendingReach = { cycle: number; filerId: string };

/** One stored spending line as E-FND-01 reads it (T-money_spending_lines). */
export type SpendingLineRead = {
  key: string;
  cycle: number;
  filerId: string;
  purpose: string;
  basis: string;
  amountCents: number;
  count: number;
  filerItemisedCents: number;
  secondSourceCents: number | null;
  totalsAgreement: string;
  through: string | null;
  sourceUrl: string;
  /** The line's payments to individuals as one total; null when not stored or under the floor. */
  individualPayeesCents: number | null;
  /** True when the line paid at least one individual and fewer than five. */
  individualPayeesFew: boolean;
};

/**
 * The spending lines of one money scope reached through the given own-campaign filers (D-942 O-O):
 * a federal line by its committee id and period, a state line by its scope, state filer id and
 * period. Never by name or by person. By period, filer and key.
 */
export async function spendingLinesOf(
  db: Db | Tx,
  scope: string,
  reaches: readonly SpendingReach[],
): Promise<SpendingLineRead[]> {
  if (reaches.length === 0) {
    return [];
  }
  const reach =
    scope === 'federal'
      ? sql`l.fec_committee_id = f.filer_id`
      : sql`l.scope = ${scope} and l.state_filer_id = f.filer_id`;
  // index: money_spending_lines_fec (federal), money_spending_lines_state (a state scope)
  const rows = await db.execute<
    Omit<
      SpendingLineRead,
      'amountCents' | 'filerItemisedCents' | 'secondSourceCents' | 'individualPayeesCents'
    > & {
      amountCents: number | string;
      filerItemisedCents: number | string;
      secondSourceCents: number | string | null;
      individualPayeesCents: number | string | null;
    }
  >(
    sql`with f as (
          select distinct * from unnest(${sql.param(reaches.map((r) => r.cycle))}::int[],
                                        ${sql.param(reaches.map((r) => r.filerId))}::text[])
            as f(cycle, filer_id))
        select l.source_key as key, l.cycle,
               coalesce(l.fec_committee_id, l.state_filer_id) as "filerId",
               l.purpose, l.basis, l.amount_cents::float8 as "amountCents", l.count,
               l.filer_itemised_cents::float8 as "filerItemisedCents",
               l.second_source_cents::float8 as "secondSourceCents",
               l.totals_agreement as "totalsAgreement", l.through::text as through,
               l.source_url as "sourceUrl",
               l.individual_payees_cents::float8 as "individualPayeesCents",
               l.individual_payees_few as "individualPayeesFew"
        from f
        join money_spending_lines l on l.cycle = f.cycle and ${reach}
        order by l.cycle, 3, l.source_key`,
    'objects',
  );
  return rows.map((row) => ({
    ...row,
    amountCents: Number(row.amountCents),
    filerItemisedCents: Number(row.filerItemisedCents),
    secondSourceCents: num(row.secondSourceCents),
    individualPayeesCents: num(row.individualPayeesCents),
  }));
}

/** One organisation a campaign paid, per spending line, as stored (T-money_spending_payees). */
export type SpendingPayeeRead = {
  key: string;
  lineKey: string;
  cycle: number;
  purpose: string;
  payeeName: string;
  amountCents: number;
  count: number;
  latestDate: string;
  sourceUrl: string;
};

/**
 * The organisation payees of the given spending lines (D-949), by line, amount descending, then
 * name and key. Only through a line the caller reached by its filers; never by name or by person.
 */
export async function spendingPayeesOf(
  db: Db | Tx,
  lineKeys: readonly string[],
): Promise<SpendingPayeeRead[]> {
  if (lineKeys.length === 0) {
    return [];
  }
  // index: money_spending_payees_line
  const rows = await db.execute<
    Omit<SpendingPayeeRead, 'amountCents'> & { amountCents: number | string }
  >(
    sql`select p.source_key as key, p.line_source_key as "lineKey", p.cycle, p.purpose,
               p.payee_name as "payeeName", p.amount_cents::float8 as "amountCents", p.count,
               p.latest_date::text as "latestDate", p.source_url as "sourceUrl"
        from money_spending_payees p
        where p.line_source_key = any(${sql.param([...lineKeys])}::text[])
        order by p.line_source_key, p.amount_cents desc, p.payee_name, p.source_key`,
    'objects',
  );
  return rows.map((row) => ({ ...row, amountCents: Number(row.amountCents) }));
}

/** The stored names of the given states (`jurisdictions` of kind `state`), by two-letter code. */
export async function stateNamesOf(
  db: Db | Tx,
  codes: readonly string[],
): Promise<Map<string, string>> {
  if (codes.length === 0) {
    return new Map();
  }
  // index: jurisdictions_state
  const rows = await db.execute<{ state: string; name: string }>(
    sql`select j.state, j.name
        from jurisdictions j
        where j.kind = 'state' and j.retired_at is null
          and j.state = any(${sql.param([...codes])}::text[])
        order by j.state, j.source_key`,
    'objects',
  );
  const names = new Map<string, string>();
  for (const row of rows) {
    if (!names.has(row.state)) {
      names.set(row.state, row.name);
    }
  }
  return names;
}

/** The campaign of a winner or a runner-up in a decided race of a seat, as its source says. */
export type SeatCampaignRow = {
  electionDate: string;
  cycle: number;
  finish: 'winner' | 'runner_up';
  personId: string | null;
  totalReceiptsCents: number | null;
  totalSpentCents: number | null;
  through: string | null;
  sourceUrl: string;
};

/**
 * The campaigns of the winners and runners-up in an office's last races of a scope, the newest race
 * first and its winner first. A campaign of a person taken down is left out, and so is, whatever its
 * race and period, one kept by a finance id that a link in dispute has for anyone (D-1169).
 */
export async function seatCampaignRows(
  db: Db | Tx,
  q: { officeId: string; scope: string; races: number },
): Promise<SeatCampaignRow[]> {
  // index: money_seat_cycles_office, record_holds_one_target, record_overrides_one_target,
  // finance_filer_links_source_key_key
  return db.execute<SeatCampaignRow>(
    sql`select s.election_date::text as "electionDate", s.cycle, s.finish,
               s.person_id as "personId",
               s.total_receipts_cents::float8 as "totalReceiptsCents",
               s.total_spent_cents::float8 as "totalSpentCents",
               s.through::text as through, s.source_url as "sourceUrl"
        from money_seat_cycles s
        where s.office_id = ${q.officeId}::uuid and s.scope = ${q.scope}
          and s.election_date in (
            select distinct l.election_date from money_seat_cycles l
            where l.office_id = ${q.officeId}::uuid and l.scope = ${q.scope}
            order by l.election_date desc
            limit ${q.races})
          and (s.person_id is null or not ${personTakenDown(sql`s.person_id`)})
          and not exists (
            select 1
            from (select h.target_key from record_holds h
                  where h.status = 'active' and h.target_type = 'finance_link'
                  union all
                  select o.target_key from record_overrides o
                  where o.status = 'active' and o.target_type = 'finance_link') d
            join finance_filer_links l on l.source_key = d.target_key
            where l.scope = s.scope and (l.filer_kind <> 'fec_committee' or l.link_kind = 'campaign')
              and (l.fec_candidate_id = s.fec_candidate_id or l.state_filer_id = s.state_filer_id))
        order by s.election_date desc, s.finish desc, s.source_key`,
    'objects',
  );
}

/** A contest that filled a seat of an office, as its official result says. */
export type SeatContest = {
  electionDate: string;
  kind: 'general' | 'general_runoff' | 'special';
  certified: boolean;
  contested: boolean | null;
  totalVotes: number | null;
  winnerVotes: number | null;
  marginVotes: number | null;
  /** How many candidates the result lists, and how many of them it says won. */
  candidates: number;
  winners: number;
  /** The person the result's only winner is, where the result names a person and not a name alone. */
  winnerId: string | null;
  /**
   * The person placed second: the one with the most votes of those who did not win, where the result
   * names that person, nobody else has as many, and they are the winner's votes less the margin.
   */
  secondId: string | null;
};

/** What an office's results and elections say of its last races. */
export type SeatContests = {
  /** True where the office is known to have one seat, so a contest has one winner. */
  oneSeat: boolean;
  /** The day of the newest race that is over, whether or not anything else is known of it. */
  newestOn: string | null;
  /** Every contest that filled a seat on the days of the office's last races with a campaign. */
  contests: SeatContest[];
};

/**
 * The contests behind an office's last races. They are read from the results themselves and not from
 * the ones a page lists, so that no contest of a day is missing.
 */
export async function seatContestsOf(
  db: Db | Tx,
  q: { officeId: string; scope: string; races: number; today: string },
): Promise<SeatContests> {
  const deciding = sql`('general', 'general_runoff', 'special')`;
  // index: offices_pkey, results_contest_key, elections_contest_key, money_seat_cycles_office,
  // people_source_key_key, officeholders_office
  const [row] = await db.execute<SeatContests>(
    sql`select (${seatsKnownSql('o')} and o.seats = 1
                 and (o.body_size is null or o.body_size = 1)) as "oneSeat",
               greatest(
                 (select max(r.election_date) from results r
                  where r.office_id = o.id and r.kind in ${deciding}),
                 (select max(e.election_date) from elections e
                  where e.office_id = o.id and e.kind in ${deciding} and e.retired_at is null
                    and e.election_date < ${q.today}::date),
                 (select max(s.election_date) from money_seat_cycles s
                  where s.office_id = o.id))::text as "newestOn",
               coalesce((
                 select jsonb_agg(jsonb_build_object(
                          'electionDate', r.election_date::text, 'kind', r.kind,
                          'certified', r.certified, 'contested', r.contested,
                          'totalVotes', r.total_votes, 'winnerVotes', r.winner_votes,
                          'marginVotes', r.margin_votes, 'candidates', c.listed,
                          'winners', c.winners, 'winnerId', c.winner_id,
                          'secondId', case when c.second_votes = r.winner_votes - r.margin_votes
                                           then c.second_id end)
                        order by r.election_date desc, r.kind, r.source_key)
                 from results r
                 cross join lateral (
                   select count(*)::int as listed,
                          count(*) filter (where e.won)::int as winners,
                          max(p.id::text) filter (where e.won) as winner_id,
                          max(e.votes) filter (where e.place = 1) as second_votes,
                          case when count(*) filter (where e.place = 1) = 1
                               then max(p.id::text) filter (where e.place = 1) end as second_id
                   from (
                     select x ->> 'person_key' as person_key, w.won, w.votes,
                            case when not w.won
                                 then rank() over (partition by w.won order by w.votes desc nulls last)
                            end as place
                     from jsonb_array_elements(
                       case when jsonb_typeof(r.candidates) = 'array' then r.candidates end) x
                     cross join lateral (
                       select coalesce(x -> 'winner' = 'true'::jsonb, false) as won,
                              case when jsonb_typeof(x -> 'votes') = 'number'
                                   then (x ->> 'votes')::numeric end as votes) w) e
                   left join people p on p.source_key = e.person_key) c
                 where r.office_id = o.id and r.kind in ${deciding}
                   and r.election_date in (
                     select distinct s.election_date from money_seat_cycles s
                     where s.office_id = o.id and s.scope = ${q.scope}
                     order by s.election_date desc
                     limit ${q.races})), '[]'::jsonb) as contests
        from offices o
        where o.id = ${q.officeId}::uuid`,
    'objects',
  );
  return row ?? { oneSeat: false, newestOn: null, contests: [] };
}
