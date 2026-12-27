import {
  FALLBACK_TIME_ZONE,
  civicId,
  decideFilingMatch,
  middleConflict,
  nameKey,
  nicknameHit,
  parseName,
  suffixConflict,
} from '@citizenrun/shared';
import type { MatchCandidate, NicknamePairs } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';
import { changeRecorderFor } from './match-changes.ts';
import type { ChangeRecorder } from './match-changes.ts';
import { asSuffix, loadNicknamePairs } from './match-person.ts';
import { historyWith } from './match-status.ts';

// PIPE-loader-results-close: certified results this bundle inserted or changed close
// the election's candidacies and end the office's declarations. No person is created and no
// officeholder is written (P8-56).

// Result kinds whose certified result also ends a declaration with no election, when it was made by the
// day of the vote.
const ENDS_OPEN_DECLARATIONS: ReadonlySet<string> = new Set([
  'general',
  'general_runoff',
  'special',
]);

type CertifiedResult = {
  id: string;
  source_key: string;
  office_id: string;
  election_id: string;
  election_date: string;
  kind: string;
  candidates: unknown;
  source_url: string | null;
  /** Who a certified result of another seat of the same election names as its winner. */
  won_elsewhere: string[];
  state: string;
  /** The zone of the office's place. */
  zone: string;
  office_key: string | null;
};

type Entry = { name: string; party: string | null; votes: number | null; winner: boolean };

function entriesOf(candidates: unknown): Entry[] {
  if (!Array.isArray(candidates)) {
    return [];
  }
  const out: Entry[] = [];
  for (const item of candidates as unknown[]) {
    if (item === null || typeof item !== 'object') {
      continue;
    }
    const e = item as Record<string, unknown>;
    if (typeof e.name !== 'string') {
      continue;
    }
    out.push({
      name: e.name,
      party: typeof e.party === 'string' ? e.party : null,
      votes: typeof e.votes === 'number' ? e.votes : null,
      winner: e.winner === true,
    });
  }
  return out;
}

type PoolRow = {
  person_id: string;
  candidacy_id: string;
  party: string | null;
  status: string;
  status_history: unknown;
  name_sim: number | null;
  last_sim: number | null;
  first_sim: number | null;
  first_name: string | null;
  middle_name: string | null;
  last_name: string | null;
  suffix: string | null;
};

// The people holding a candidacy in the election, as candidates on its office.
async function electionPool(
  tx: Db | Tx,
  electionId: string,
  entry: Entry,
): Promise<readonly PoolRow[]> {
  const parts = parseName(entry.name);
  // index: candidacies_election
  return tx.execute<PoolRow>(
    sql`select p.id as person_id, c.id as candidacy_id, c.party, c.status, c.status_history,
               similarity(p.name_key, os_name_key(${parts.first}::text, ${parts.last}::text)) as name_sim,
               similarity(os_name_key(null, p.last_name), os_name_key(null, ${parts.last}::text)) as last_sim,
               similarity(os_name_key(p.first_name, null), os_name_key(${parts.first}::text, null)) as first_sim,
               p.first_name, p.middle_name, p.last_name, p.suffix
        from candidacies c join people p on p.id = c.person_id
        where c.election_id = ${electionId}::uuid
          and p.retired_at is null and p.merged_into is null
        order by p.id, c.id
        for update of c`,
    'objects',
  );
}

function candidateOf(entry: Entry, p: PoolRow, pairs: NicknamePairs): MatchCandidate {
  const parts = parseName(entry.name);
  const entryLast = nameKey(null, parts.last);
  const personLast = nameKey(null, p.last_name);
  const entryFirst = nameKey(parts.first, null);
  const personFirst = nameKey(p.first_name, null);
  return {
    personId: p.person_id,
    sameOffice: true,
    sameJurisdiction: true,
    nameSim: p.name_sim ?? 0,
    lastSim: p.last_sim ?? 0,
    firstSim: p.first_sim ?? 0,
    sameLast: entryLast !== null && entryLast === personLast,
    sameFirstInitial:
      entryFirst !== null && personFirst !== null && entryFirst.charAt(0) === personFirst.charAt(0),
    nicknameHit: nicknameHit(parts.first, p.first_name, parts.nickname, null, pairs),
    suffixConflict: suffixConflict(parts.suffix, asSuffix(p.suffix)),
    middleConflict: middleConflict(parts.middle, p.middle_name),
    aliasHit: false,
    partyMatch: null,
    notSamePerson: false,
  };
}

// The matched person's candidacy in the election: their only one, else the one of the entry's party.
function candidacyOf(rows: readonly PoolRow[], entry: Entry): PoolRow | null {
  const [only] = rows;
  if (rows.length === 1 && only !== undefined) {
    return only;
  }
  const sameParty = rows.filter((r) => r.party === entry.party);
  return sameParty.length === 1 ? (sameParty[0] ?? null) : null;
}

async function closeOne(
  tx: Db | Tx,
  result: CertifiedResult,
  entry: Entry,
  pairs: NicknamePairs,
  record: ChangeRecorder,
): Promise<number> {
  const pool = await electionPool(tx, result.election_id, entry);
  const byPerson = new Map<string, PoolRow[]>();
  for (const row of pool) {
    const rows = byPerson.get(row.person_id) ?? [];
    rows.push(row);
    byPerson.set(row.person_id, rows);
  }
  const candidates = [...byPerson.values()].flatMap((rows) =>
    rows[0] === undefined ? [] : [candidateOf(entry, rows[0], pairs)],
  );
  const decision = decideFilingMatch(candidates);
  const target =
    decision.decision === 'match'
      ? candidacyOf(byPerson.get(decision.personId) ?? [], entry)
      : null;
  if (target === null) {
    const filingKey = `result|${result.source_key}|${entry.name}`;
    const id = civicId('unmatched_filings', filingKey);
    const raw = {
      name: entry.name,
      party: entry.party,
      votes: entry.votes,
      winner: entry.winner,
      office_key: result.office_key,
      election_date: result.election_date,
      kind: result.kind,
      source_url: result.source_url,
    };
    // A contest whose key gained a seat asks no second time about a name it asked about before.
    const seatless = `result|${result.source_key.split('|').slice(0, 4).join('|')}|${entry.name}`;
    // index: unmatched_filings_filing_key_key
    const inserted = await tx.execute<{ id: string }>(
      sql`insert into unmatched_filings (id, filing_key, kind, source, state, raw)
          select ${id}::uuid, ${filingKey}, 'result', 'results', ${result.state},
                 ${JSON.stringify(raw)}::jsonb
          where not exists (select 1 from unmatched_filings u where u.filing_key = ${seatless})
          on conflict do nothing
          returning id`,
      'objects',
    );
    if (inserted.length > 0) {
      await record({ table: 'unmatched_filings', rowKey: { id }, op: 'insert', before: null });
    }
    return 0;
  }
  const key = nameKey(entry.name, null);
  if (!entry.winner && result.won_elsewhere.some((name) => nameKey(name, null) === key)) {
    // One person can stand for two seats of a board on one day: who won either has won.
    return 0;
  }
  const status = entry.winner ? 'won' : 'lost';
  if (target.status === status) {
    return 0;
  }
  const history = historyWith(target.status_history, {
    status,
    on: result.election_date,
    source_url: result.source_url,
  });
  await tx.execute(
    sql`update candidacies
        set status = ${status}, status_history = ${JSON.stringify(history)}::jsonb
        where id = ${target.candidacy_id}::uuid`,
  );
  await record({
    table: 'candidacies',
    rowKey: { id: target.candidacy_id },
    op: 'update',
    before: { status: target.status, status_history: target.status_history },
  });
  return 1;
}

/**
 * Ends the open declarations of the result's election and, for a final vote on the seat, those with no
 * election made on or before its day, in the zone of the office's place. A result is read again
 * whenever an edition changes its row, and an old one can be added late: a declaration made after the
 * vote is for a later one.
 */
async function endDeclarations(
  tx: Db | Tx,
  result: CertifiedResult,
  now: Date,
  record: ChangeRecorder,
): Promise<void> {
  const withNoElection = ENDS_OPEN_DECLARATIONS.has(result.kind);
  // index: declarations_office
  const ended = await tx.execute<{ id: string }>(
    sql`update declarations set ended_at = ${now.toISOString()}::timestamptz
        where office_id = ${result.office_id}::uuid and ended_at is null
          and (election_id = ${result.election_id}::uuid
               or (election_id is null and ${withNoElection}
                   and (created_at at time zone ${result.zone}::text)::date <= ${result.election_date}::date))
        returning id`,
    'objects',
  );
  for (const declaration of ended) {
    await record({
      table: 'declarations',
      rowKey: { id: declaration.id },
      op: 'update',
      before: { ended_at: null },
    });
  }
}

/** Closes candidacies from the certified results this bundle inserted or changed; returns the candidacies set won or lost. */
export async function closeFromResults(
  db: Db,
  bundleId: string,
  opts: { now: Date; today: string },
): Promise<number> {
  // index: bundle_rows_key; bundle_changes_bundle; results_pkey; results_contest_key; offices_pkey;
  // jurisdictions_pkey
  const results = await db.execute<CertifiedResult>(
    sql`select r.id, r.source_key, r.office_id, r.election_id, r.election_date::text as election_date,
               r.kind, r.candidates, r.source_url, o.state::text as state,
               coalesce(j.timezone, ${FALLBACK_TIME_ZONE}) as zone, s.data ->> 'office_key' as office_key,
               array(select e ->> 'name'
                     from results w
                     cross join lateral jsonb_array_elements(
                       case when jsonb_typeof(w.candidates) = 'array' then w.candidates else '[]' end) e
                     where w.office_id = r.office_id and w.election_id = r.election_id and w.id <> r.id
                       and w.certified and e -> 'winner' = 'true'::jsonb
                       and e ->> 'name' is not null) as won_elsewhere
        from staging.bundle_rows s
        join results r on r.id = s.id
        join offices o on o.id = r.office_id
        join jurisdictions j on j.id = o.jurisdiction_id
        where s.bundle_id = ${bundleId}::uuid and s.file = 'results'
          and r.certified and r.election_id is not null
          and exists (select 1 from bundle_changes c
                      where c.bundle_id = s.bundle_id and c.table_name = 'results'
                        and c.op in ('insert', 'update') and c.row_key ->> 'id' = s.id::text)
        order by o.state, r.source_key`,
    'objects',
  );
  if (results.length === 0) {
    return 0;
  }
  const pairs = await loadNicknamePairs(db);
  const byState = new Map<string, CertifiedResult[]>();
  for (const result of results) {
    const rows = byState.get(result.state) ?? [];
    rows.push(result);
    byState.set(result.state, rows);
  }
  let closed = 0;
  for (const stateResults of byState.values()) {
    closed += await db.transaction(async (tx) => {
      const record = changeRecorderFor(tx, bundleId);
      let n = 0;
      for (const result of stateResults) {
        for (const entry of entriesOf(result.candidates)) {
          n += await closeOne(tx, result, entry, pairs, record);
        }
        await endDeclarations(tx, result, opts.now, record);
      }
      return n;
    });
  }
  return closed;
}
