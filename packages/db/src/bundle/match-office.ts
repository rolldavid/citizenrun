import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';
import { electionStandsSql } from '../sql/ended-government.ts';
import type { StagedFiling } from './match-staged.ts';

// PIPE-filing-match: the office and the election a new filing key names. Every
// similarity is the database's (`pg_trgm`), never computed here.

export type OfficeResolution =
  { officeId: string } | { reason: 'no_jurisdiction' | 'no_office' | 'ambiguous_office' };

const JURISDICTION_SIM_MIN = 0.8; // J-filings.match
const OFFICE_TITLE_SIM_MIN = 0.6; // J-filings.match

/** SQL: os_unaccent(lower(x)) with every run of white space one space, trimmed. */
function folded(expr: SQL): SQL {
  return sql`btrim(regexp_replace(os_unaccent(lower(${expr})), '[[:space:]]+', ' ', 'g'))`;
}

/**
 * Which offices a filing may name: the live ones, or those retired with their government (D-1111)
 * that held an election of the filing's day and kind by its last day. A late filing or a corrected
 * result of such an election still belongs to its office. The government has ended on the day
 * `endedBy`: an office that only went missing from an edition is none of these.
 */
type Reach = 'live' | { readonly endedBy: string };

function reachable(reach: Reach, row: StagedFiling): SQL {
  if (reach === 'live') {
    return sql`o.retired_at is null`;
  }
  // index: jurisdictions_pkey; elections_contest_key
  return sql`o.retired_at is not null
    and exists (select 1 from jurisdictions oj join elections oe on oe.office_id = o.id
                where oj.id = o.jurisdiction_id and ${electionStandsSql('oe', 'oj')}
                  and oj.ended_on <= ${reach.endedBy}::date and oe.retired_at is null
                  and oe.election_date = ${row.raw.election_date}::date
                  and oe.kind = ${row.election_kind})`;
}

async function hintedOffice(db: Db | Tx, row: StagedFiling, reach: Reach): Promise<string | null> {
  if (row.office_hint === null) {
    return null;
  }
  // index: offices_slug_key
  const [found] = await db.execute<{ id: string }>(
    sql`select o.id from offices o
        where o.slug = ${row.office_hint} and o.state = ${row.state} and ${reachable(reach, row)}`,
    'objects',
  );
  return found?.id ?? null;
}

// The live jurisdictions of the state the text names: by exact normalised name, else those of the
// best trigram similarity at or above the floor. Several when they tie.
async function jurisdictionsNamed(
  db: Db | Tx,
  state: string,
  text: string,
): Promise<readonly string[]> {
  // index: jurisdictions_state
  const exact = await db.execute<{ id: string }>(
    sql`select id from jurisdictions
        where state = ${state} and retired_at is null
          and os_unaccent(lower(name)) = os_unaccent(lower(${text}))
        order by id`,
    'objects',
  );
  if (exact.length > 0) {
    return exact.map((j) => j.id);
  }
  // index: jurisdictions_name_trgm (the % operator), then the 0.80 floor
  const near = await db.execute<{ id: string; sim: number }>(
    sql`select id, similarity(name, ${text}) as sim from jurisdictions
        where state = ${state} and retired_at is null and name % ${text}
          and similarity(name, ${text}) >= ${JURISDICTION_SIM_MIN}
        order by id`,
    'objects',
  );
  if (near.length === 0) {
    return [];
  }
  const best = Math.max(...near.map((j) => j.sim));
  return near.filter((j) => j.sim === best).map((j) => j.id);
}

/** Mixed office types whose aliases span distinct roles; only fire an alias when the title carries it. */
const MIXED_OFFICE_TYPES: readonly string[] = [
  'county-row-other',
  'city-officer',
  'township-officer',
  'statewide-executive-other',
  'special-district-other',
];

async function officeIn(
  db: Db | Tx,
  jurisdictionId: string,
  row: StagedFiling,
  reach: Reach,
): Promise<OfficeResolution> {
  const officeText = row.raw.office_text;
  const districtText = row.raw.district_text;
  const foldedOffice = folded(sql`${officeText}::text`);
  const foldedTitle = folded(sql`o.title`);
  const foldedJurisdiction = folded(sql`j.name`);
  // Remove the jurisdiction name (leading or trailing) from the office title so e.g.
  // "Acadia Parish Clerk of Court" equals "Clerk of Court" at score 1.0 even when trigram
  // similarity on the full string falls below 0.60.
  const strippedTitle = sql`btrim(
    case
      when ${foldedTitle} = ${foldedJurisdiction} then ${foldedTitle}
      when left(${foldedTitle}, length(${foldedJurisdiction}) + 1) = ${foldedJurisdiction} || ' '
        then substr(${foldedTitle}, length(${foldedJurisdiction}) + 2)
      when right(${foldedTitle}, length(${foldedJurisdiction}) + 1) = ' ' || ${foldedJurisdiction}
        then left(${foldedTitle}, length(${foldedTitle}) - length(${foldedJurisdiction}) - 1)
      else ${foldedTitle}
    end
  )`;
  const exactTitleHit = sql`${foldedTitle} = ${foldedOffice} or ${strippedTitle} = ${foldedOffice}`;
  const isMixedType = sql`o.office_type_id in (${sql.join(
    MIXED_OFFICE_TYPES.map((id) => sql`${id}`),
    sql`, `,
  )})`;
  // For mixed office types (e.g. county-row-other holding Coroner and Constable), only match an
  // alias when the office's own title actually contains that alias word.
  const aliasHit = sql`exists (
    select 1 from unnest(t.aliases) a
    where ${folded(sql`a`)} = ${foldedOffice}
      and (not (${isMixedType}) or position(${folded(sql`a`)} in ${foldedTitle}) > 0)
  )`;
  const districtHit =
    districtText === null
      ? sql`false`
      : sql`coalesce(${folded(sql`d.name`)} = ${folded(sql`${districtText}::text`)}, false)
            or exists (select 1 from officeholders h
                       where h.office_id = o.id and h.until is null
                         and ${folded(sql`h.seat_label`)} = ${folded(sql`${districtText}::text`)})`;
  // index: offices_jurisdiction; officeholders_office
  const found = await db.execute<{ id: string; score: number; district_hit: boolean }>(
    sql`select o.id,
               case when ${exactTitleHit} or ${aliasHit} then 1.0::float8
                    else similarity(o.title, ${officeText})::float8 end as score,
               (${districtHit}) as district_hit
        from offices o
        join jurisdictions j on j.id = o.jurisdiction_id
        join office_types t on t.id = o.office_type_id
        left join districts d on d.id = o.district_id
        where o.jurisdiction_id = ${jurisdictionId}::uuid and ${reachable(reach, row)}
          and (${exactTitleHit} or ${aliasHit} or similarity(o.title, ${officeText}) >= ${OFFICE_TITLE_SIM_MIN})
        order by o.id`,
    'objects',
  );
  if (found.length === 0) {
    return { reason: 'no_office' };
  }
  let kept = found;
  if (found.length > 1 && districtText !== null) {
    const inDistrict = found.filter((o) => o.district_hit);
    if (inDistrict.length > 0) {
      kept = inDistrict;
    }
  }
  const best = Math.max(...kept.map((o) => o.score));
  const top = kept.filter((o) => o.score === best);
  const [only] = top;
  return top.length === 1 && only !== undefined
    ? { officeId: only.id }
    : { reason: 'ambiguous_office' };
}

/** The one office of the reach that the filing's jurisdiction and office texts name. */
async function namedByText(
  db: Db | Tx,
  row: StagedFiling,
  reach: Reach,
): Promise<OfficeResolution> {
  const text = row.raw.jurisdiction_text;
  if (text === null) {
    return { reason: 'no_jurisdiction' };
  }
  const named = await jurisdictionsNamed(db, row.state, text);
  if (named.length === 0) {
    return { reason: 'no_jurisdiction' };
  }
  const tried: OfficeResolution[] = [];
  for (const jurisdictionId of named) {
    tried.push(await officeIn(db, jurisdictionId, row, reach));
  }
  if (named.length === 1) {
    return tried[0] ?? { reason: 'no_jurisdiction' };
  }
  // Tied jurisdictions: the one that yields exactly one office wins.
  const won = tried.filter((r): r is { officeId: string } => 'officeId' in r);
  const [winner] = won;
  return won.length === 1 && winner !== undefined ? winner : { reason: 'ambiguous_office' };
}

/** Whether the office has a live election on the filing's date and kind, whatever its party. */
async function heldElection(db: Db | Tx, officeId: string, row: StagedFiling): Promise<boolean> {
  // index: elections_contest_key
  const found = await db.execute<{ id: string }>(
    sql`select id from elections
        where office_id = ${officeId}::uuid and retired_at is null
          and election_date = ${row.raw.election_date}::date and kind = ${row.election_kind}
        limit 1`,
    'objects',
  );
  return found.length > 0;
}

/** Whether a government of the state that has ended still stood on the filing's election day. */
async function endedAfter(db: Db | Tx, row: StagedFiling, today: string): Promise<boolean> {
  // index: jurisdictions_state
  const found = await db.execute<{ id: string }>(
    sql`select id from jurisdictions
        where state = ${row.state} and retired_at is null
          and ended_on between ${row.raw.election_date}::date and ${today}::date
        limit 1`,
    'objects',
  );
  return found.length > 0;
}

/**
 * The office a new filing names on the day `today`: its live hint, else the jurisdiction and title
 * match (J-filings.match). A late filing may name an office retired with its government instead
 * (D-1111), where no live office that the text names held its election. A live hint and a tie of live
 * offices are never settled by an ended one, and where both held the election an admin says which.
 */
export async function resolveOffice(
  db: Db | Tx,
  row: StagedFiling,
  today: string,
): Promise<OfficeResolution> {
  const hinted = await hintedOffice(db, row, 'live');
  if (hinted !== null) {
    return { officeId: hinted };
  }
  const live = await namedByText(db, row, 'live');
  if (
    ('reason' in live && live.reason === 'ambiguous_office') ||
    !(await endedAfter(db, row, today))
  ) {
    return live;
  }
  const reach: Reach = { endedBy: today };
  const endedHint = await hintedOffice(db, row, reach);
  const ended = endedHint === null ? await namedByText(db, row, reach) : { officeId: endedHint };
  if ('officeId' in live && (await heldElection(db, live.officeId, row))) {
    const alone = 'reason' in ended && ended.reason !== 'ambiguous_office';
    return alone ? live : { reason: 'ambiguous_office' };
  }
  return 'officeId' in ended ? ended : live;
}

/** The office's live election on the filing's date and kind: the filing's party first, then the null-party election. */
export async function resolveElection(
  db: Db | Tx,
  officeId: string,
  row: StagedFiling,
): Promise<{ electionId: string } | { reason: 'no_election' }> {
  // index: elections_contest_key
  const found = await db.execute<{ id: string; party: string | null }>(
    sql`select id, party from elections
        where office_id = ${officeId}::uuid and retired_at is null
          and election_date = ${row.raw.election_date}::date and kind = ${row.election_kind}
        order by id`,
    'objects',
  );
  const sameParty =
    row.raw.party === null ? undefined : found.find((e) => e.party === row.raw.party);
  const chosen = sameParty ?? found.find((e) => e.party === null);
  return chosen === undefined ? { reason: 'no_election' } : { electionId: chosen.id };
}
