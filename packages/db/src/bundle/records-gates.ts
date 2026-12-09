import { looksPersonal } from '@citizenrun/shared';
import type { KindManifest, RecordsFileName } from '@citizenrun/shared/kinds';
import { countClaim } from '@citizenrun/shared/record';
import type { ClaimKind, CountedVote, YesMeans } from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Db } from '../client.ts';
import { effectiveRows, evidenceCte, partsOf, stagedFile } from './load-records-effective.ts';
import { firstRecordsFailures } from './load-records-resolve.ts';
import { RECORDS_FAILURES_KEPT, recordsFailureDetail } from './load-records-stage.ts';
import type { RecordsGateFailure } from './load-records-stage.ts';

export type { RecordsGateFailure } from './load-records-stage.ts';

// Steps 5 and 6 of PIPE-records-loader: the gates of PIPE-records-loader-gates over the staged
// rows joined to the live rows of the parts this load leaves alone (load-records-effective.ts),
// each an exported function, and the records_gate_10 hold. A detail names files, parts, lines and
// counts, never a value or a key.

export type RecordsGateResult = {
  readonly name: string;
  readonly passed: boolean;
  readonly detail: string | null;
  readonly failures: readonly RecordsGateFailure[];
};
export type RecordsGateContext = {
  readonly db: Db;
  readonly bundleId: string;
  readonly manifest: KindManifest;
  readonly now: Date;
  /** Person key to resolved person id. */
  readonly persons: ReadonlyMap<string, string>;
  /** `<file>/<part>` of every staged file. */
  readonly stagedParts: ReadonlySet<string>;
};

/** The gates of step 5, in the order they run and are recorded. */
export const RECORDS_GATE_ORDER: readonly string[] = [
  'records_gate_01',
  'records_gate_02',
  'records_gate_03',
  'records_gate_04',
  'records_gate_05',
  'records_gate_06',
  'records_gate_07',
  'records_gate_08',
  'records_gate_09',
  'personal_data',
];

/** Staged claims records_gate_02 reads in Node are read in pages of this many. */
export const RECORDS_CLAIM_PAGE_ROWS = 1000;
/** Staged rows the personal-data gate reads in Node are read in pages of this many. */
export const RECORDS_TEXT_PAGE_ROWS = 5000;
/** A body's staged roll calls below this share of its live ones hold the load (records_gate_10). */
const HOLD_PERCENT = 95;

function result(
  name: string,
  found: { failures: readonly RecordsGateFailure[]; total: number },
): RecordsGateResult {
  return found.total === 0
    ? { name, passed: true, detail: null, failures: [] }
    : {
        name,
        passed: false,
        detail: recordsFailureDetail(found.total, found.failures),
        failures: found.failures.slice(0, RECORDS_FAILURES_KEPT),
      };
}

async function sqlGate(
  c: RecordsGateContext,
  name: string,
  query: SQL,
): Promise<RecordsGateResult> {
  return result(name, await firstRecordsFailures(c.db, query));
}

const eff = (c: RecordsGateContext): SQL =>
  effectiveRows({ bundleId: c.bundleId, persons: c.persons, stagedParts: c.stagedParts });

const rows = (c: RecordsGateContext, file: RecordsFileName): SQL => stagedFile(c.bundleId, file);

/** records_gate_01: every evidence entry of every staged claim resolves. */
export async function recordsGate01(c: RecordsGateContext): Promise<RecordsGateResult> {
  return sqlGate(
    c,
    'records_gate_01',
    sql`with ${eff(c)}, ${evidenceCte(c.bundleId)}
        select 'position_claims' as file, ev.part, ev.line
        from ev
        left join pm on pm.key = ev.person_key
        where case ev.entry ->> 'type'
          when 'roll_call' then
            not exists (select 1 from eff_roll_calls r where r.key = ev.entry ->> 'key')
            or not exists (select 1 from eff_member_votes v
                           where v.roll_call_key = ev.entry ->> 'key' and v.person_id = pm.id)
            or not exists (select 1 from eff_labels l where l.key = ev.entry ->> 'label')
          when 'measure' then
            not exists (select 1 from eff_measures m where m.key = ev.entry ->> 'key')
            or not exists (select 1 from eff_labels l where l.key = ev.entry ->> 'label')
          when 'money' then
            not exists (select 1 from money_receipts r where r.source_key = ev.entry ->> 'key')
          when 'quote' then
            not exists (select 1 from ${rows(c, 'person_quotes')} q
                        where q.source_key = ev.entry ->> 'key')
          else true end`,
  );
}

type Direction = { for: number; of: number; passed: number };
type ClaimData = {
  kind: ClaimKind;
  advances: Direction;
  reverses: Direction;
  k_side: number;
  m_counted: number;
  not_voting: number;
  fast_track: number;
  category: 'mostly_for' | 'mostly_against' | null;
  window: { from: string; to: string };
  evidence: {
    type: string;
    key: string;
    vote?: string;
    yes_means?: YesMeans | null;
    counted: boolean;
  }[];
};
type RollFacts = { measure_key: string; vote_date: string; kind: string; passed: boolean | null };

/** True when the claim's numbers are what L-claim-rule and L-wilson compute from its evidence. */
export function claimMatchesEvidence(
  claim: ClaimData,
  rolls: Readonly<Record<string, RollFacts>>,
): boolean {
  const votes: CountedVote[] = [];
  let notVoting = 0;
  for (const entry of claim.evidence) {
    if (entry.type === 'roll_call') {
      if (!entry.counted) {
        notVoting += 1;
        continue;
      }
      const roll = rolls[entry.key];
      if (
        roll === undefined ||
        (entry.vote !== 'yes' && entry.vote !== 'no') ||
        (entry.yes_means !== 'advances' && entry.yes_means !== 'reverses')
      ) {
        return false;
      }
      votes.push({
        rollCallKey: entry.key,
        measureKey: roll.measure_key,
        date: roll.vote_date,
        vote: entry.vote,
        yesMeans: entry.yes_means,
        fastTrack: roll.kind === 'fast_track',
        bodyPassed: roll.passed === true,
      });
    } else if (entry.type === 'measure' && entry.counted) {
      if (entry.yes_means !== 'advances' && entry.yes_means !== 'reverses') {
        return false;
      }
      votes.push({
        rollCallKey: '',
        measureKey: entry.key,
        date: claim.window.from,
        vote: 'yes',
        yesMeans: entry.yes_means,
        fastTrack: false,
        bodyPassed: false,
      });
    }
  }
  let counts: ReturnType<typeof countClaim>;
  try {
    counts = countClaim(votes, claim.kind);
  } catch {
    return false;
  }
  const { advances: a, reverses: r } = claim;
  const same =
    a.for === counts.advances.for &&
    a.of === counts.advances.of &&
    r.for === counts.reverses.for &&
    r.of === counts.reverses.of &&
    claim.k_side === counts.kSide &&
    claim.m_counted === counts.mCounted &&
    claim.category === counts.category &&
    claim.fast_track === counts.fastTrack.advances + counts.fastTrack.reverses &&
    claim.not_voting === notVoting;
  if (!same) {
    return false;
  }
  if (claim.kind === 'sponsorship') {
    return a.passed >= 0 && a.passed <= a.of && r.passed >= 0 && r.passed <= r.of;
  }
  return a.passed === counts.bodyPassed.advances && r.passed === counts.bodyPassed.reverses;
}

/** records_gate_02: each staged claim's numbers are a recomputation of its evidence, in pages of claims. */
export async function recordsGate02(c: RecordsGateContext): Promise<RecordsGateResult> {
  const failures: RecordsGateFailure[] = [];
  let total = 0;
  let after = { part: '', line: 0 };
  for (;;) {
    // index: money_records_rows pkey
    const page = await c.db.execute<{
      part: string;
      line: number;
      data: ClaimData;
      rolls: Record<string, RollFacts>;
    }>(
      sql`with ${eff(c)}
          select s.part, s.line, s.data,
                 (select coalesce(jsonb_object_agg(r.key, jsonb_build_object(
                           'measure_key', r.measure_key, 'vote_date', r.vote_date,
                           'kind', r.kind, 'passed', r.passed)), '{}'::jsonb)
                  from eff_roll_calls r
                  where r.key in (select e ->> 'key' from jsonb_array_elements(s.data -> 'evidence') e
                                  where e ->> 'type' = 'roll_call')) as rolls
          from staging.money_records_rows s
          where s.bundle_id = ${c.bundleId}::uuid and s.file = 'position_claims'
            and (s.part, s.line) > (${after.part}, ${after.line})
          order by s.part, s.line
          limit ${RECORDS_CLAIM_PAGE_ROWS}`,
      'objects',
    );
    for (const row of page) {
      if (!claimMatchesEvidence(row.data, row.rolls)) {
        total += 1;
        if (failures.length < RECORDS_FAILURES_KEPT) {
          failures.push({ file: 'position_claims', part: row.part, line: row.line });
        }
      }
    }
    const last = page.at(-1);
    if (last === undefined || page.length < RECORDS_CLAIM_PAGE_ROWS) {
      break;
    }
    after = { part: last.part, line: last.line };
  }
  return result('records_gate_02', { failures, total });
}

/** records_gate_03: a category from fewer than 5 counted votes, or on a kind that takes none. */
export async function recordsGate03(c: RecordsGateContext): Promise<RecordsGateResult> {
  return sqlGate(
    c,
    'records_gate_03',
    sql`select 'position_claims' as file, x.part, x.line from ${rows(c, 'position_claims')} x
        where x.data ->> 'category' is not null
          and ((x.data ->> 'm_counted')::int < 5
               or x.data ->> 'kind' not in ('votes', 'prior_office_votes'))`,
  );
}

/**
 * records_gate_04: a counted vote whose label is not audited, clean and binding with the entry's
 * direction and the claim's family, made from whole text or an abstract, on the version voted on,
 * or whose roll call has a not-counted reason.
 */
export async function recordsGate04(c: RecordsGateContext): Promise<RecordsGateResult> {
  return sqlGate(
    c,
    'records_gate_04',
    sql`with ${eff(c)}, ${evidenceCte(c.bundleId)}
        select 'position_claims' as file, ev.part, ev.line
        from ev
        join eff_labels l on l.key = ev.entry ->> 'label'
        join eff_roll_calls r on r.key = ev.entry ->> 'key'
        left join eff_versions v on v.key = l.version_key
        where ev.entry ->> 'type' = 'roll_call' and (ev.entry ->> 'counted')::boolean
          and (l.status <> 'audited' or l.clean is distinct from 'clean' or l.binding is not true
            or l.yes_means is distinct from ev.entry ->> 'yes_means'
            or l.family_id is distinct from ev.family_id
            or v.text_basis is null or v.text_basis not in ('whole', 'abstract')
            or r.version_key is distinct from l.version_key
            or r.not_counted_reason is not null)`,
  );
}

/** records_gate_05: a count for a member whose body member row is missing or not complete. */
export async function recordsGate05(c: RecordsGateContext): Promise<RecordsGateResult> {
  return sqlGate(
    c,
    'records_gate_05',
    sql`with ${eff(c)}
        select 'position_claims' as file, x.part, x.line
        from ${rows(c, 'position_claims')} x
        left join pm on pm.key = x.data ->> 'person_key'
        where x.data ->> 'kind' in ('votes', 'prior_office_votes')
          and (x.data ->> 'm_counted')::int > 0
          and not exists (select 1 from eff_members m
                          where m.body_key = x.data ->> 'body_key' and m.person_id = pm.id
                            and m.complete)`,
  );
}

/** records_gate_06: a claim with both money and roll-call evidence. */
export async function recordsGate06(c: RecordsGateContext): Promise<RecordsGateResult> {
  return sqlGate(
    c,
    'records_gate_06',
    sql`select 'position_claims' as file, x.part, x.line from ${rows(c, 'position_claims')} x
        where exists (select 1 from jsonb_array_elements(x.data -> 'evidence') e where e ->> 'type' = 'money')
          and exists (select 1 from jsonb_array_elements(x.data -> 'evidence') e where e ->> 'type' = 'roll_call')`,
  );
}

/** records_gate_07: a directed body without a passed audit, a directed local body, or a claim on a body not directed or local. */
export async function recordsGate07(c: RecordsGateContext): Promise<RecordsGateResult> {
  return sqlGate(
    c,
    'records_gate_07',
    sql`select 'record_bodies' as file, x.part, x.line from ${rows(c, 'record_bodies')} x
        where x.data ->> 'stage' = 'directed'
          and (x.data ->> 'audit_status' <> 'passed' or x.data ->> 'tier' = 'local')
        union all
        select 'position_claims', x.part, x.line from ${rows(c, 'position_claims')} x
        left join ${rows(c, 'record_bodies')} y on y.source_key = x.data ->> 'body_key'
        where y.data is null or y.data ->> 'stage' <> 'directed' or y.data ->> 'tier' = 'local'`,
  );
}

/** records_gate_08: an evidence entry whose label rests on a title alone. */
export async function recordsGate08(c: RecordsGateContext): Promise<RecordsGateResult> {
  return sqlGate(
    c,
    'records_gate_08',
    sql`with ${eff(c)}, ${evidenceCte(c.bundleId)}
        select 'position_claims' as file, ev.part, ev.line
        from ev
        join eff_labels l on l.key = ev.entry ->> 'label'
        left join eff_versions v on v.key = l.version_key
        where l.method = 'title_only' or v.text_basis = 'title'`,
  );
}

/**
 * records_gate_09: a label whose family is of another issue or another country; two families of
 * one issue with different issue topic names; a label with a direction and no family; a roll call
 * whose version is not a version of its measure.
 */
export async function recordsGate09(c: RecordsGateContext): Promise<RecordsGateResult> {
  return sqlGate(
    c,
    'records_gate_09',
    sql`with ${eff(c)}
        select 'measure_labels' as file, x.part, x.line from ${rows(c, 'measure_labels')} x
        join ${rows(c, 'issue_families')} f on f.source_key = x.data ->> 'family_id'
        where f.data ->> 'issue_id' <> x.data ->> 'issue_id'
           or (x.data ->> 'country') is distinct from (f.data ->> 'country')
        union all
        select 'issue_families', x.part, x.line from ${rows(c, 'issue_families')} x
        where exists (select 1 from ${rows(c, 'issue_families')} y
                      where y.data ->> 'issue_id' = x.data ->> 'issue_id'
                        and y.data ->> 'issue_topic_name' <> x.data ->> 'issue_topic_name')
        union all
        select 'measure_labels', x.part, x.line from ${rows(c, 'measure_labels')} x
        where x.data ->> 'yes_means' is not null and x.data ->> 'family_id' is null
        union all
        select 'roll_calls', x.part, x.line from ${rows(c, 'roll_calls')} x
        join eff_versions v on v.key = x.data ->> 'version_key'
        where v.measure_key <> x.data ->> 'measure_key'`,
  );
}

/** The fields the personal-data gate reads, by file; never a label's quote, which is bill text. */
const PERSONAL_FIELDS: readonly (readonly [RecordsFileName, string])[] = [
  ['person_quotes', 'quote'],
  ['record_bodies', 'name'],
  ['roll_calls', 'motion_text'],
];

/** `personal_data`: no staged quote, body name or motion text matches the personal-data patterns. */
export async function recordsPersonalDataGate(c: RecordsGateContext): Promise<RecordsGateResult> {
  const failures: RecordsGateFailure[] = [];
  let total = 0;
  for (const [file, field] of PERSONAL_FIELDS) {
    let after = { part: '', line: 0 };
    for (;;) {
      // index: money_records_rows pkey
      const page = await c.db.execute<{ part: string; line: number; text: string | null }>(
        sql`select s.part, s.line, s.data ->> ${field} as text from staging.money_records_rows s
            where s.bundle_id = ${c.bundleId}::uuid and s.file = ${file}
              and (s.part, s.line) > (${after.part}, ${after.line})
            order by s.part, s.line
            limit ${RECORDS_TEXT_PAGE_ROWS}`,
        'objects',
      );
      for (const row of page) {
        if (row.text !== null && looksPersonal(row.text)) {
          total += 1;
          if (failures.length < RECORDS_FAILURES_KEPT) {
            failures.push({ file, part: row.part, line: row.line });
          }
        }
      }
      const last = page.at(-1);
      if (last === undefined || page.length < RECORDS_TEXT_PAGE_ROWS) {
        break;
      }
      after = { part: last.part, line: last.line };
    }
  }
  return result('personal_data', { failures, total });
}

const GATES: Readonly<Record<string, (c: RecordsGateContext) => Promise<RecordsGateResult>>> = {
  records_gate_01: recordsGate01,
  records_gate_02: recordsGate02,
  records_gate_03: recordsGate03,
  records_gate_04: recordsGate04,
  records_gate_05: recordsGate05,
  records_gate_06: recordsGate06,
  records_gate_07: recordsGate07,
  records_gate_08: recordsGate08,
  records_gate_09: recordsGate09,
  personal_data: recordsPersonalDataGate,
};

/** Runs every gate of RECORDS_GATE_ORDER, all of them, in order. */
export async function runRecordsGates(c: RecordsGateContext): Promise<RecordsGateResult[]> {
  const results: RecordsGateResult[] = [];
  for (const name of RECORDS_GATE_ORDER) {
    const gate = GATES[name];
    if (gate !== undefined) {
      results.push(await gate(c));
    }
  }
  return results;
}

/**
 * records_gate_10, a hold: for each body whose roll_calls file is staged and whose staged body row
 * has coverage `votes`, the staged roll calls are fewer than 95% of the body's live ones (none
 * live: no hold). A body that stops having votes retires its roll calls by design.
 */
export async function recordsGate10(
  c: RecordsGateContext,
): Promise<{ readonly holds: readonly string[] }> {
  const bodies = partsOf(c.stagedParts, 'roll_calls');
  if (bodies.length === 0) {
    return { holds: [] };
  }
  // index: roll_calls_body
  const found = await c.db.execute<{ body: string; staged: number; live: number }>(
    sql`select p.body,
               (select count(*) from staging.money_records_rows s
                where s.bundle_id = ${c.bundleId}::uuid and s.file = 'roll_calls'
                  and s.part = p.body)::int as staged,
               (select count(*) from roll_calls r
                join record_bodies rb on rb.id = r.body_id
                where rb.source_key = p.body)::int as live
        from unnest(${sql.param(bodies)}::text[]) as p(body)
        where exists (select 1 from ${rows(c, 'record_bodies')} y
                      where y.source_key = p.body and y.data ->> 'coverage' = 'votes')
        order by p.body`,
    'objects',
  );
  const holds = found
    .filter((row) => row.live > 0 && row.staged * 100 < row.live * HOLD_PERCENT)
    .map((row) => `records_gate_10:${row.body}`);
  return { holds };
}
