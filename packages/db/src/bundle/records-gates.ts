import { looksPersonal } from '@citizenrun/shared';
import { POSITION_SUMMARY_SENTENCE_MAX, hostMatchesPattern } from '@citizenrun/shared/kinds';
import type { KindManifest, RecordsBundleFileName } from '@citizenrun/shared/kinds';
import {
  EXPRESS_ADVOCACY,
  RECORD_NEVER_USED,
  SECOND_PERSON,
  countClaim,
} from '@citizenrun/shared/record';
import type { ClaimKind, CountedVote, YesMeans } from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Db } from '../client.ts';
import { BundleChecksumError, BundlePathError } from './errors.ts';
import {
  effectiveRows,
  evidenceCte,
  measurePartOf,
  partsOf,
  stagedFile,
} from './load-records-effective.ts';
import { executivePersonsCte, executiveScopesOf } from './load-records-executive.ts';
import { firstRecordsFailures } from './load-records-resolve.ts';
import { RECORDS_FAILURES_KEPT, recordsFailureDetail } from './load-records-stage.ts';
import type { RecordsGateFailure } from './load-records-stage.ts';
import type { KindBundleReader } from './reader.ts';
import { personSummaryTiersCte } from '../sql/win-path.ts';
import { recordedVoteSql } from '../sql/vote-facts.ts';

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
  /** The bundle's reader, for the document texts records_gate_11 reads; without it no text can be read. */
  readonly reader?: KindBundleReader;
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
  'records_gate_11',
  'records_gate_12',
  'records_gate_13',
  'records_gate_14',
  'records_gate_15',
  'personal_data',
];

/** Staged claims records_gate_02 reads in Node are read in pages of this many. */
export const RECORDS_CLAIM_PAGE_ROWS = 1000;
/** Staged rows the personal-data gate reads in Node are read in pages of this many. */
export const RECORDS_TEXT_PAGE_ROWS = 5000;
/** Staged person documents records_gate_11 reads in Node are read in pages of this many. */
export const RECORDS_DOCUMENT_PAGE_ROWS = 5000;
/** Staged position summaries records_gate_15 reads in Node are read in pages of this many. */
export const RECORDS_SUMMARY_PAGE_ROWS = 2000;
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

const rows = (c: RecordsGateContext, file: RecordsBundleFileName): SQL =>
  stagedFile(c.bundleId, file);

/**
 * records_gate_01: every evidence entry of every staged claim resolves, a roll call to a vote the
 * record names: a vote worked out from the result is evidence of nothing (D-1138).
 */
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
                           join eff_roll_calls r on r.key = v.roll_call_key
                           where v.roll_call_key = ev.entry ->> 'key' and v.person_id = pm.id
                             and ${recordedVoteSql('v', 'r')})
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
const PERSONAL_FIELDS: readonly (readonly [RecordsBundleFileName, string])[] = [
  ['person_quotes', 'quote'],
  ['record_bodies', 'name'],
  ['roll_calls', 'motion_text'],
  ['person_documents', 'title'],
  ['person_documents', 'quote'],
];

/** The host of an https URL, or null when it does not parse. */
function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

/** The UTF-8 text of a listed document text, read whole against its SHA-256 and size; null when it is missing, differs or is not UTF-8. */
async function readDocumentText(
  c: RecordsGateContext,
  entry: { readonly sha256: string; readonly path: string; readonly bytes: number },
): Promise<string | null> {
  if (c.reader === undefined) {
    return null;
  }
  try {
    const bytes = await c.reader.bytes(entry.path, { sha256: entry.sha256, bytes: entry.bytes });
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch (error) {
    if (
      error instanceof BundleChecksumError ||
      error instanceof BundlePathError ||
      error instanceof TypeError
    ) {
      return null;
    }
    throw error;
  }
}

type StagedDocument = {
  part: string;
  line: number;
  sha: string;
  publisher: string;
  document_url: string;
  source_url: string;
  quote: string | null;
};

/**
 * records_gate_11 `person_documents`: both URLs' hosts are on the publisher's hosts in the
 * manifest's `document_publishers`, and an ethics row's quote is a substring of the text its
 * `quote_text_sha256` names in `document_texts`, read whole and checked against that hash. Rows
 * come in text-hash order, so each text is read once and only one is held at a time. Parsing,
 * unique keys and the person key are checked at staging and in `references`.
 */
export async function recordsGate11(c: RecordsGateContext): Promise<RecordsGateResult> {
  const failing: RecordsGateFailure[] = [];
  if (!c.stagedParts.has('person_documents/')) {
    return result('records_gate_11', { failures: [], total: 0 });
  }
  const publishers = c.manifest.document_publishers ?? {};
  const texts = new Map((c.manifest.document_texts ?? []).map((entry) => [entry.sha256, entry]));
  let held: { sha: string; text: string | null } = { sha: '', text: null };
  let after = { sha: '', part: '', line: 0 };
  for (;;) {
    // index: money_records_rows pkey (bundle_id prefix); the staged file is one bundle's documents
    const page = await c.db.execute<StagedDocument>(
      sql`select d.part, d.line, d.sha, d.publisher, d.document_url, d.source_url, d.quote
          from (select s.part, s.line, coalesce(s.data ->> 'quote_text_sha256', '') as sha,
                       s.data ->> 'publisher' as publisher, s.data ->> 'document_url' as document_url,
                       s.data ->> 'source_url' as source_url, s.data ->> 'quote' as quote
                from staging.money_records_rows s
                where s.bundle_id = ${c.bundleId}::uuid and s.file = 'person_documents') d
          where (d.sha, d.part, d.line) > (${after.sha}, ${after.part}, ${after.line})
          order by d.sha, d.part, d.line
          limit ${RECORDS_DOCUMENT_PAGE_ROWS}`,
      'objects',
    );
    for (const row of page) {
      const hosts = Object.hasOwn(publishers, row.publisher)
        ? (publishers[row.publisher] ?? [])
        : [];
      const onHosts = (url: string): boolean => {
        const host = hostOf(url);
        return host !== null && hosts.some((pattern) => hostMatchesPattern(pattern, host));
      };
      let ok = onHosts(row.document_url) && onHosts(row.source_url);
      if (ok && row.quote !== null) {
        const entry = texts.get(row.sha);
        if (held.sha !== row.sha) {
          held = {
            sha: row.sha,
            text: entry === undefined ? null : await readDocumentText(c, entry),
          };
        }
        ok = held.text !== null && held.text.includes(row.quote);
      }
      if (!ok) {
        failing.push({ file: 'person_documents', part: row.part, line: row.line });
      }
    }
    const last = page.at(-1);
    if (last === undefined || page.length < RECORDS_DOCUMENT_PAGE_ROWS) {
      break;
    }
    after = { sha: last.sha, part: last.part, line: last.line };
  }
  // Named in line order, as every other gate names its rows.
  failing.sort((a, b) => (a.part === b.part ? a.line - b.line : a.part < b.part ? -1 : 1));
  return result('records_gate_11', {
    failures: failing.slice(0, RECORDS_FAILURES_KEPT),
    total: failing.length,
  });
}

/**
 * records_gate_12 `executive_actions`, staged with live: an action's office key resolves to no
 * office (by slug); its person key resolves to no person by F9; its person is set while none of
 * that person's officeholder rows for the office has a `since` on or before `action_date` and an
 * `until` null or on or after it; or its fields break a check of T-executive_actions. Dates
 * are compared as their ISO text. The officeholders are the live rows of the `full` kind.
 */
export async function recordsGate12(c: RecordsGateContext): Promise<RecordsGateResult> {
  if (executiveScopesOf(c.stagedParts).length === 0) {
    return result('records_gate_12', { failures: [], total: 0 });
  }
  const d = (name: string): SQL => sql`x.data ->> ${name}`;
  const checks = sql`coalesce(
      x.source_key ~ '^exec:(US|[A-Z]{2}):[a-z_0-9]+:.+$' and char_length(x.source_key) <= 300
      and ${d('kind')} in ('bill_signed', 'bill_vetoed', 'bill_line_item_veto', 'bill_pocket_veto',
        'bill_became_law_unsigned', 'veto_overridden', 'executive_order', 'tie_breaking_vote',
        'agreement_287g', 'matter_vetoed')
      and ${d('scope')} ~ '^(US|[A-Z]{2})$'
      and (${d('person_key')} is null) = (${d('holder_basis')} is null)
      and coalesce(${d('holder_basis')} in ('term_dates', 'term_dates_and_source'), true)
      and (${d('kind')} in ('bill_signed', 'bill_vetoed', 'bill_line_item_veto', 'bill_pocket_veto',
        'bill_became_law_unsigned', 'veto_overridden', 'matter_vetoed')) = (${d('measure_key')} is not null)
      and (${d('kind')} = 'agreement_287g') = (${d('agreement_model')} is not null)
      and coalesce(${d('agreement_model')} in ('jail_enforcement', 'task_force', 'warrant_service_officer'), true)
      and ${d('source_url')} like 'https://%'
      and coalesce(${d('document_url')} like 'https://%', true),
      false)`;
  // index: money_records_rows pkey (bundle_id prefix); offices_slug_key; people_source_key_key;
  // officeholders by person
  return sqlGate(
    c,
    'records_gate_12',
    sql`with recursive ${executivePersonsCte(c.bundleId)},
        x as (
          select s.part, s.line, s.source_key, s.data, o.id as office_id, xp.id as person_id
          from staging.money_records_rows s
          left join offices o on o.slug = s.data ->> 'office_key'
          left join xp on xp.key = s.data ->> 'person_key'
          where s.bundle_id = ${c.bundleId}::uuid and s.file = 'executive_actions'
        )
        select 'executive_actions' as file, x.part, x.line from x
        where x.office_id is null
           or not ${checks}
           or (${d('person_key')} is not null
               and (x.person_id is null
                    or not exists (
                      select 1 from officeholders oh
                      where oh.person_id = x.person_id and oh.office_id = x.office_id
                        and oh.since is not null
                        and oh.since::text <= ${d('action_date')}
                        and (oh.until is null or oh.until::text >= ${d('action_date')}))))`,
  );
}

/**
 * records_gate_13 committees and attendance: a staged committee seat's committee is a committee of
 * its scope part (staged, or live and not retired where the part is not staged) and its person key
 * resolves, once per committee; a staged subcommittee's parent is in its own part; a staged
 * attendance row's body is a staged body, its person key resolves to a person with a member row of
 * that body, once per period, and its counts keep T-member_attendance's checks.
 */
export async function recordsGate13(c: RecordsGateContext): Promise<RecordsGateResult> {
  const committees = partsOf(c.stagedParts, 'record_committees');
  const n = (field: string): SQL => sql`(x.data ->> ${field})::int`;
  return sqlGate(
    c,
    'records_gate_13',
    sql`with ${eff(c)},
        eff_committees as not materialized (
          select s.source_key as key, s.part as scope from ${rows(c, 'record_committees')} s
          union all
          select rc.source_key, rc.scope from record_committees rc
          where rc.retired_at is null
            and not (rc.scope = any(${sql.param(committees)}::text[]))
        )
        select 'committee_seats' as file, x.part, x.line from ${rows(c, 'committee_seats')} x
        where not exists (select 1 from eff_committees y
                          where y.key = x.data ->> 'committee_key' and y.scope = x.part)
           or not exists (select 1 from pm where pm.key = x.data ->> 'person_key')
        union all
        select 'committee_seats', d.part, d.line
        from (select x.part, x.line,
                     count(*) over (partition by x.data ->> 'committee_key', pm.id) as n
              from ${rows(c, 'committee_seats')} x
              join pm on pm.key = x.data ->> 'person_key') d
        where d.n > 1
        union all
        select 'record_committees', x.part, x.line from ${rows(c, 'record_committees')} x
        where x.data ->> 'parent_key' is not null
          and not exists (select 1 from ${rows(c, 'record_committees')} y
                          where y.part = x.part and y.source_key = x.data ->> 'parent_key')
        union all
        select 'member_attendance', x.part, x.line from ${rows(c, 'member_attendance')} x
        left join pm on pm.key = x.data ->> 'person_key'
        where not exists (select 1 from ${rows(c, 'record_bodies')} y
                          where y.source_key = x.data ->> 'body_key')
           or pm.id is null
           or not exists (select 1 from eff_members m
                          where m.body_key = x.data ->> 'body_key' and m.person_id = pm.id)
           or not coalesce(
                ${n('roll_calls_held')} >= 1
                and ${n('recorded')} between 0 and ${n('roll_calls_held')}
                and ${n('present')} >= 0 and ${n('missed')} >= 0
                and coalesce(${n('excused')}, 0) >= 0
                and ${n('present')} + ${n('missed')} + coalesce(${n('excused')}, 0) = ${n('recorded')}
                and (x.data ->> 'complete')::boolean = (${n('recorded')} * 20 >= ${n('roll_calls_held')} * 19)
                and (x.data ->> 'period_from')::date <= (x.data ->> 'period_to')::date,
                false)
        union all
        select 'member_attendance', d.part, d.line
        from (select x.part, x.line,
                     count(*) over (partition by x.data ->> 'body_key', pm.id,
                                                 x.data ->> 'period_key') as n
              from ${rows(c, 'member_attendance')} x
              join pm on pm.key = x.data ->> 'person_key') d
        where d.n > 1`,
  );
}

/**
 * records_gate_14 `executive_action_labels`: a staged label's action is an action of its scope
 * part (staged, or live where the scope's actions are not staged); its family is a staged family
 * of its own issue; and its fields keep T-executive_action_labels' checks, with a rule label on a
 * 287(g) agreement and a pass label on an executive order. Never a direction: the file has none.
 */
export async function recordsGate14(c: RecordsGateContext): Promise<RecordsGateResult> {
  const labelScopes = executiveScopesOf(c.stagedParts, 'executive_action_labels');
  if (labelScopes.length === 0) {
    return result('records_gate_14', { failures: [], total: 0 });
  }
  const actionScopes = executiveScopesOf(c.stagedParts);
  const d = (name: string): SQL => sql`x.data ->> ${name}`;
  const shape = sql`coalesce(
      (${d('method')} = 'two_pass' and ${d('family_id')} is not null and ${d('quote')} is not null
        and ${d('quote_source')} = 'text' and ${d('rubric_version')} is not null
        and ${d('model')} is not null and ${d('rule_basis')} is null)
      or (${d('method')} = 'tag_only' and ${d('family_id')} is null and ${d('quote')} is not null
        and ${d('quote_source')} = 'text' and ${d('model')} is not null and ${d('rule_basis')} is null)
      or (${d('method')} = 'rule' and ${d('family_id')} is null and ${d('quote')} is null
        and ${d('quote_source')} is null and ${d('model')} is null and ${d('rule_basis')} is not null),
      false)
    and coalesce(${d('rubric_version')} ~ '^[0-9]{4}\\.[0-9]+$', true)
    and split_part(${d('action_key')}, ':', 3)
        = case ${d('method')} when 'rule' then 'agreement_287g' else 'executive_order' end`;
  // index: money_records_rows pkey (bundle_id prefix); executive_actions_source_key_key
  return sqlGate(
    c,
    'records_gate_14',
    sql`with eff_actions as not materialized (
          select s.source_key as key, s.part as scope from staging.money_records_rows s
          where s.bundle_id = ${c.bundleId}::uuid and s.file = 'executive_actions'
          union all
          select e.source_key, e.scope from executive_actions e
          where not (e.scope = any(${sql.param(actionScopes)}::text[]))
        )
        select 'executive_action_labels' as file, x.part, x.line
        from staging.money_records_rows x
        where x.bundle_id = ${c.bundleId}::uuid and x.file = 'executive_action_labels'
          and (not exists (select 1 from eff_actions a
                           where a.key = ${d('action_key')} and a.scope = x.part)
               or (${d('family_id')} is not null
                   and not exists (select 1 from ${rows(c, 'issue_families')} f
                                   where f.source_key = ${d('family_id')}
                                     and f.data ->> 'issue_id' = ${d('issue_id')}))
               or not (${shape}))`,
  );
}

/** A span inside straight or curly double quotation marks: a quote of the person's own words. */
const QUOTED_SPAN = /["\u201c]([^"\u201c\u201d]*)["\u201d]/gu;
const SURROGATE_PAIR = /[\uD800-\uDBFF][\uDC00-\uDFFF]/g;

/** Characters as code points: a surrogate pair is one. */
function codePoints(text: string): number {
  return text.length - (text.match(SURROGATE_PAIR)?.length ?? 0);
}

/**
 * Whether a summary sentence breaks L-never-used outside its quoted spans: a record rule that
 * applies everywhere, the express-advocacy or the second-person pattern. A quoted span is the
 * person's own words, verbatim, and is not scanned.
 */
export function summarySentenceBreaksNeverUsed(text: string): boolean {
  const outside = text.replace(QUOTED_SPAN, ' ');
  return (
    RECORD_NEVER_USED.some((rule) => rule.applies === 'everywhere' && rule.pattern.test(outside)) ||
    EXPRESS_ADVOCACY.en.test(outside) ||
    SECOND_PERSON.en.test(outside)
  );
}

/** Whether a stored summary sentence passes records_gate_15's text checks: its length and L-never-used. */
export function summarySentencePasses(text: string): boolean {
  return codePoints(text) <= POSITION_SUMMARY_SENTENCE_MAX && !summarySentenceBreaksNeverUsed(text);
}

/**
 * records_gate_15 `position_summaries` (D-943), staged with live: every cite of every sentence
 * resolves to a record row of the summary's own person and issue (a member vote on a roll call
 * whose measure has a label of the issue that is not withdrawn; a sponsorship of such a measure; an
 * executive action tied to the issue by its own label or its measure's; the person's quote on the
 * issue); the row's tier is one of the person's office tiers (personSummaryTiersCte); and, in Node,
 * each sentence is at most POSITION_SUMMARY_SENTENCE_MAX characters and passes L-never-used outside
 * its quoted spans.
 */
export async function recordsGate15(c: RecordsGateContext): Promise<RecordsGateResult> {
  if (!c.stagedParts.has('position_summaries/')) {
    return result('records_gate_15', { failures: [], total: 0 });
  }
  const b = c.bundleId;
  const quotesStaged = c.stagedParts.has('person_quotes/');
  const actionScopes = executiveScopesOf(c.stagedParts);
  const labelScopes = executiveScopesOf(c.stagedParts, 'executive_action_labels');
  const notWithdrawn = (measure: SQL): SQL => sql`exists (
      select 1 from eff_labels l
      where l.measure_key = ${measure} and l.issue_id = ci.issue_id and l.status <> 'withdrawn')`;
  // A member vote's and a sponsor's key is `<roll call or measure key>|<the summary's person key>`.
  const ownKey = sql`right(ci.cite, length(ci.person_key) + 1) = '|' || ci.person_key`;
  const ref = sql`left(ci.cite, length(ci.cite) - length(ci.person_key) - 1)`;
  const found = await firstRecordsFailures(
    c.db,
    sql`with recursive ${executivePersonsCte(b)}, ${eff(c)},
        eff_sponsors as not materialized (
          select s.data ->> 'measure_key' as measure_key, pm.id as person_id
          from ${rows(c, 'measure_sponsors')} s
          join pm on pm.key = s.data ->> 'person_key'
          union all
          select m.source_key, ms.person_id
          from measure_sponsors ms
          join measures m on m.id = ms.measure_id
          where not (${measurePartOf('m')} = any(${sql.param(partsOf(c.stagedParts, 'measure_sponsors'))}::text[]))
        ),
        eff_quotes as not materialized (
          select s.source_key as key, pm.id as person_id, s.data ->> 'issue_id' as issue_id
          from ${rows(c, 'person_quotes')} s
          join pm on pm.key = s.data ->> 'person_key'
          union all
          select q.source_key, q.person_id, q.issue_id from person_quotes q
          where not ${quotesStaged ? sql`true` : sql`false`}
        ),
        eff_actions as not materialized (
          select s.source_key as key, xp.id as person_id, s.data ->> 'measure_key' as measure_key
          from staging.money_records_rows s
          left join xp on xp.key = s.data ->> 'person_key'
          where s.bundle_id = ${b}::uuid and s.file = 'executive_actions'
          union all
          select e.source_key, e.person_id, e.measure_key from executive_actions e
          where not (e.scope = any(${sql.param(actionScopes)}::text[]))
        ),
        eff_action_labels as not materialized (
          select s.data ->> 'action_key' as action_key, s.data ->> 'issue_id' as issue_id
          from staging.money_records_rows s
          where s.bundle_id = ${b}::uuid and s.file = 'executive_action_labels'
          union all
          select e.source_key, l.issue_id
          from executive_action_labels l
          join executive_actions e on e.id = l.executive_action_id
          where not (e.scope = any(${sql.param(labelScopes)}::text[]))
        ),
        summaries as (
          select x.part, x.line, x.data, pm.id as person_id
          from ${rows(c, 'position_summaries')} x
          left join pm on pm.key = x.data ->> 'person_key'
        ),
        ci as (
          select x.part, x.line, x.person_id, x.data ->> 'person_key' as person_key,
                 x.data ->> 'issue_id' as issue_id, k.cite
          from summaries x
          cross join lateral jsonb_array_elements(x.data -> 'sentences') as sn(v)
          cross join lateral jsonb_array_elements_text(sn.v -> 'cites') as k(cite)
        ),
        ${personSummaryTiersCte('person_tiers', sql`array(select x.person_id from summaries x where x.person_id is not null)`)}
        select 'position_summaries' as file, ci.part, ci.line from ci
        where ci.person_id is null
           or not (
             (${ownKey} and exists (
                select 1 from eff_member_votes mv
                join eff_roll_calls r on r.key = mv.roll_call_key
                where mv.roll_call_key = ${ref} and mv.person_id = ci.person_id
                  and ${recordedVoteSql('mv', 'r')}
                  and ${notWithdrawn(sql`r.measure_key`)}))
             or (${ownKey} and exists (
                select 1 from eff_sponsors sp
                where sp.measure_key = ${ref} and sp.person_id = ci.person_id
                  and ${notWithdrawn(sql`sp.measure_key`)}))
             or exists (
                select 1 from eff_quotes q
                where q.key = ci.cite and q.person_id = ci.person_id and q.issue_id = ci.issue_id)
             or exists (
                select 1 from eff_actions a
                where a.key = ci.cite and a.person_id = ci.person_id
                  and (exists (select 1 from eff_action_labels al
                               where al.action_key = a.key and al.issue_id = ci.issue_id)
                       or (a.measure_key is not null and ${notWithdrawn(sql`a.measure_key`)}))))
        union all
        select 'position_summaries', x.part, x.line from summaries x
        where x.person_id is null
           or not exists (select 1 from person_tiers t
                          where t.person_id = x.person_id and t.tier = (x.data ->> 'tier')::int)`,
  );
  // The sentences' text, in Node: the length in code points and L-never-used.
  const failing = new Map(found.failures.map((f) => [`${f.part}\u0000${String(f.line)}`, f]));
  let extra = 0;
  let after = { part: '', line: 0 };
  for (;;) {
    // index: money_records_rows pkey (bundle_id prefix)
    const page = await c.db.execute<{ part: string; line: number; sentences: unknown }>(
      sql`select s.part, s.line, s.data -> 'sentences' as sentences
          from staging.money_records_rows s
          where s.bundle_id = ${b}::uuid and s.file = 'position_summaries'
            and (s.part, s.line) > (${after.part}, ${after.line})
          order by s.part, s.line
          limit ${RECORDS_SUMMARY_PAGE_ROWS}`,
      'objects',
    );
    for (const row of page) {
      const sentences = Array.isArray(row.sentences) ? (row.sentences as unknown[]) : [];
      const ok = sentences.every((sentence) => {
        const text =
          typeof sentence === 'object' && sentence !== null && 'text' in sentence
            ? sentence.text
            : null;
        return typeof text === 'string' && summarySentencePasses(text);
      });
      const key = `${row.part}\u0000${String(row.line)}`;
      if (!ok && !failing.has(key)) {
        extra += 1;
        failing.set(key, { file: 'position_summaries', part: row.part, line: row.line });
      }
    }
    const last = page.at(-1);
    if (last === undefined || page.length < RECORDS_SUMMARY_PAGE_ROWS) {
      break;
    }
    after = { part: last.part, line: last.line };
  }
  const failures = [...failing.values()].sort((x, y) =>
    x.part === y.part ? x.line - y.line : x.part < y.part ? -1 : 1,
  );
  return result('records_gate_15', {
    failures: failures.slice(0, RECORDS_FAILURES_KEPT),
    total: found.total + extra,
  });
}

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
  records_gate_11: recordsGate11,
  records_gate_12: recordsGate12,
  records_gate_13: recordsGate13,
  records_gate_14: recordsGate14,
  records_gate_15: recordsGate15,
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
