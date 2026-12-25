// The pipeline-side money gates (PIPE-money-bundle step 4): money_gate_01 to money_gate_15 of
// PIPE-money-loader-gates on the bundle's own rows, the reader self-test and the personal-data
// scan. The loader runs every gate again and is authoritative; these stop a bad bundle before it
// is published. A detail carries counts and, on a failure, the first 20 failing row keys, never a
// row's content.
import { ISSUE_IDS, STATE_CODES, looksPersonal } from '@citizenrun/shared';
import { isIdentityName } from '@citizenrun/shared/funding';
import {
  BMoneyWinBenchmarkSchema,
  BStateLobbyingRowSchema,
  MONEY_ROW_SCHEMAS,
  PlatformTotalsSchema,
  winBenchmarkMedianCents,
} from '@citizenrun/shared/kinds';
import type { MoneyFileNameR7 } from '@citizenrun/shared/kinds';
import { FEC_HOSTS, hostAllowed } from '@citizenrun/shared/record';
import { z } from 'zod';
import type { FundingFiles } from '../lib/data-files-funding.ts';
import { buildComparisons } from './comparisons.ts';
import type { ComparisonSpender } from './comparisons.ts';
import type { MoneyRows, PreviousBundle } from './bundle-rows.ts';
import { containsWords } from './topics.ts';
import type { BEntityTopicLink, BIssueMoneyList } from './topics.ts';
import type { BMoneyComparison, BMoneyReceipt, RawCheckLine } from './types.ts';

export type GateResult = { name: string; passed: boolean; detail: string };

export type GateContext = {
  currentOfficeholders: readonly { personKey: string; officeType: 'us-house' | 'us-senate' }[];
  previous: PreviousBundle | null;
  files: FundingFiles;
  /** DATA-funding-identity-terms; the funding files' own list when absent. */
  identityTerms?: readonly string[];
  /** The issue ids of `data/issues.yaml`; the shared issue list when absent. */
  issueIds?: readonly string[];
};

/** The failing keys a detail names. */
const FAILURES_KEPT = 20;
const DETAIL_MAX = 2000;
/** The largest single expenditure a row may hold: $50 million (money_receipts_max_single_check). */
export const MAX_SINGLE_CENTS = 5_000_000_000;
/** money_gate_10's detail when the bundle holds no topic link. */
export const GATE_10_NO_LINKS = 'no topic links';

const CONTRIBUTION_CHANNELS: ReadonlySet<string> = new Set([
  'direct',
  'earmarked_through',
  'via_jfc',
  'jfc_transfer',
  'bundled_3l',
]);
const SPENDING_CHANNELS: ReadonlySet<string> = new Set([
  'ie_support',
  'ie_oppose',
  'comm_cost_support',
  'comm_cost_oppose',
  'ec',
]);
const LINK_DESIGNATIONS: ReadonlySet<string> = new Set(['P', 'A', 'D', 'J']);
const STATE_CHANNELS: ReadonlySet<string> = new Set(['state_direct', 'state_ie']);

type PersonCycleRow = MoneyRows['money_person_cycles'][number];

/** A person cycle's platform totals as staged; a row written before 16 has none. */
function platformTotalsOf(
  cycle: PersonCycleRow,
): readonly { entity_key: string; contribution_count: number }[] {
  const value = (cycle as { platform_totals?: unknown }).platform_totals;
  return Array.isArray(value)
    ? (value as { entity_key: string; contribution_count: number }[])
    : [];
}

function clip(text: string): string {
  return text.length <= DETAIL_MAX ? text : `${text.slice(0, DETAIL_MAX - 3)}...`;
}

/** A gate's result from the keys it found failing, the first 20 named. */
function gate(name: string, checked: number, failing: readonly string[]): GateResult {
  if (failing.length === 0) {
    return { name, passed: true, detail: `checked ${String(checked)} rows` };
  }
  const unique = [...new Set(failing)];
  return {
    name,
    passed: false,
    detail: clip(
      `${String(unique.length)} failing of ${String(checked)}: ${unique.slice(0, FAILURES_KEPT).join(', ')}`,
    ),
  };
}

const filerKeyOf = (entityKey: string, cycle: number) => `${entityKey}|${String(cycle)}`;

/**
 * Scope and election cycle are part of every identity. Keep *all* matching links
 * in source order so a conflicting second link still fails its gate. With several
 * thousand links and half a million receipts a per-row linear search is costly.
 * Rebuild per gate, as callers may replace a link between checks.
 */
function indexReceiptLinks(rows: MoneyRows) {
  type Links = MoneyRows['finance_filer_links'];
  const groups = new Map<string, Links>();
  const key = (scope: string, cycle: number, kind: string, id: string | null) =>
    JSON.stringify([scope, cycle, kind, id]);
  for (const l of rows.finance_filer_links) {
    if (l.filer_kind === 'fec_committee' && !LINK_DESIGNATIONS.has(l.fec_designation ?? ''))
      continue;
    const id =
      l.filer_kind === 'fec_committee'
        ? l.fec_committee_id
        : l.filer_kind === 'fec_candidate'
          ? l.fec_candidate_id
          : l.state_filer_id;
    if (!id) continue;
    const k = key(l.scope, l.cycle, l.filer_kind, id);
    const links = groups.get(k) ?? [];
    links.push(l);
    groups.set(k, links);
  }
  return (row: BMoneyReceipt): Links => {
    const by = (kind: string, id: string | null) =>
      id ? (groups.get(key(row.scope, row.cycle, kind, id)) ?? []) : [];
    if (CONTRIBUTION_CHANNELS.has(row.channel))
      return by('fec_committee', row.recipient_committee_id);
    if (SPENDING_CHANNELS.has(row.channel)) return by('fec_candidate', row.candidate_id);
    if (STATE_CHANNELS.has(row.channel)) return by('state_filer', row.state_filer_id);
    return [];
  };
}

/**
 * money_gate_01 on a state row (money_receipts_small_group_check): it resolves its entity and a
 * state filer's link of its scope and cycle (which names its person); it needs no money_filers row;
 * its link is on one of its scope's official hosts (a scope the bundle does not carry has none);
 * its source_files is null; and its matched_by_name agrees with each link's method.
 */
function stateRowResolves(
  row: BMoneyReceipt,
  links: MoneyRows['finance_filer_links'],
  entities: ReadonlySet<string>,
  hosts: ReadonlyMap<string, readonly string[]>,
): boolean {
  return (
    entities.has(row.entity_key) &&
    links.length > 0 &&
    hostAllowed(row.source_url, hosts.get(row.scope) ?? []) &&
    row.source_files === null &&
    links.every((link) => row.matched_by_name === (link.method === 'name_match'))
  );
}

/** money_gate_01: every receipt resolves its entity, filer, link and filings, and cites an FEC host. */
export function gate01(rows: MoneyRows): GateResult {
  const linksOf = indexReceiptLinks(rows);
  const entities = new Set(rows.donor_entities.map((e) => e.source_key));
  const filers = new Set(rows.money_filers.map((f) => filerKeyOf(f.entity_key, f.cycle)));
  const filings = new Set(rows.money_filings.map((f) => f.source_key));
  const hosts = new Map(
    rows.money_scopes
      .filter((scope) => scope.scope !== 'federal')
      .map((scope) => [scope.scope, scope.official_hosts ?? []]),
  );
  const failing: string[] = [];
  for (const row of rows.money_receipts) {
    if (STATE_CHANNELS.has(row.channel)) {
      if (!stateRowResolves(row, linksOf(row), entities, hosts)) {
        failing.push(row.source_key);
      }
      continue;
    }
    const resolves =
      entities.has(row.entity_key) &&
      filers.has(filerKeyOf(row.entity_key, row.cycle)) &&
      linksOf(row).length > 0 &&
      hostAllowed(row.source_url, FEC_HOSTS) &&
      (row.source_files ?? []).every((n) => filings.has(String(n)));
    if (!resolves) {
      failing.push(row.source_key);
    }
  }
  for (const link of rows.finance_filer_links) {
    if (link.filer_kind === 'fec_committee' && !LINK_DESIGNATIONS.has(link.fec_designation ?? '')) {
      failing.push(link.source_key);
    }
  }
  return gate('money_gate_01', rows.money_receipts.length, failing);
}

function statusFor(row: BMoneyReceipt, filer: MoneyRows['money_filers'][number]): string | null {
  if (CONTRIBUTION_CHANNELS.has(row.channel)) {
    return filer.line23_status;
  }
  return SPENDING_CHANNELS.has(row.channel) ? filer.spend_status : null;
}

/**
 * money_gate_02: no row of an unreconciled or held filer, and every row carries its filer's status;
 * a state row is joined to no filer and is complete (money_receipts_small_group_check).
 */
export function gate02(rows: MoneyRows): GateResult {
  const filers = new Map(rows.money_filers.map((f) => [filerKeyOf(f.entity_key, f.cycle), f]));
  const failing: string[] = [];
  for (const row of rows.money_receipts) {
    if (STATE_CHANNELS.has(row.channel)) {
      if (row.filer_status !== 'complete') {
        failing.push(row.source_key);
      }
      continue;
    }
    const filer = filers.get(filerKeyOf(row.entity_key, row.cycle));
    if (filer === undefined) {
      continue; // money_gate_01's case
    }
    const status = statusFor(row, filer);
    if (status === 'unreconciled' || status === 'held' || row.filer_status !== status) {
      failing.push(row.source_key);
    }
  }
  return gate('money_gate_02', rows.money_receipts.length, failing);
}

/** `|a − b| × factor > b`, in integers (the 0.1% rule with factor 1000). */
const beyond = (itemised: number, summary: number, factor: number) =>
  Math.abs(itemised - summary) * factor > summary;

/** money_gate_03: a reconciled filer's filings equal their line 23; a complete filer is within 0.1%. */
export function gate03(rows: MoneyRows): GateResult {
  const failing: string[] = [];
  for (const filer of rows.money_filers) {
    let bad = false;
    if (filer.line23_status === 'reconciled') {
      for (const filing of filer.raw_filings ?? []) {
        const tolerance = filer.tolerance_bp;
        const differs =
          tolerance === null
            ? filing.rows_cents !== filing.line23_cents
            : Math.abs(filing.rows_cents - filing.line23_cents) * 10_000 >
              tolerance * filing.line23_cents;
        if (differs || (filing.rows === 0 && filing.line23_cents !== 0)) {
          bad = true;
        }
      }
    }
    if (filer.line23_status === 'complete') {
      const summary = filer.line23_summary_cents;
      const itemised = filer.line23_itemised_cents;
      if (summary === null || itemised === null || beyond(itemised, summary, 1000)) {
        bad = true;
      }
    }
    if (filer.spend_status === 'complete') {
      const summary = filer.ie_summary_cents;
      const itemised = filer.ie_itemised_cents;
      if (summary === null || itemised === null || beyond(itemised, summary, 1000)) {
        bad = true;
      }
    }
    if (bad) {
      failing.push(filer.source_key);
    }
  }
  return gate('money_gate_03', rows.money_filers.length, failing);
}

/** money_gate_04: earmarked rows come from raw filings with the earmark text; direct and via_jfc rows never. */
export function gate04(rows: MoneyRows): GateResult {
  const designation = new Map(rows.donor_entities.map((e) => [e.source_key, e.fec_designation]));
  const failing: string[] = [];
  for (const row of rows.money_receipts) {
    const bad =
      (row.channel === 'earmarked_through' &&
        (row.built_from !== 'raw_filing' || !row.earmark_text)) ||
      (row.channel === 'direct' && (row.earmark_text || designation.get(row.entity_key) === 'J')) ||
      (row.channel === 'via_jfc' &&
        (row.earmark_text || row.jfc_own_cents === null || row.jfc_own_cents <= 0));
    if (bad) {
      failing.push(row.source_key);
    }
  }
  return gate('money_gate_04', rows.money_receipts.length, failing);
}

/** money_gate_05: one row per row key, no notice within the periodic reports, no expenditure over $50 million. */
export function gate05(rows: MoneyRows): GateResult {
  const filers = new Map(rows.money_filers.map((f) => [filerKeyOf(f.entity_key, f.cycle), f]));
  const byIdentity = new Map<string, number>();
  const byKey = new Map<string, number>();
  const identity = (r: BMoneyReceipt) =>
    JSON.stringify([
      r.scope,
      r.cycle,
      r.recipient_committee_id,
      r.candidate_id,
      r.state_filer_id,
      r.entity_key,
      r.channel,
      r.election,
      r.via_committee_id,
      r.position,
    ]);
  for (const row of rows.money_receipts) {
    byIdentity.set(identity(row), (byIdentity.get(identity(row)) ?? 0) + 1);
    byKey.set(row.source_key, (byKey.get(row.source_key) ?? 0) + 1);
  }
  const failing: string[] = [];
  for (const row of rows.money_receipts) {
    const through = filers.get(filerKeyOf(row.entity_key, row.cycle))?.ie_periodic_through ?? null;
    const bad =
      (byIdentity.get(identity(row)) ?? 0) > 1 ||
      (byKey.get(row.source_key) ?? 0) > 1 ||
      ((row.channel === 'ie_support' || row.channel === 'ie_oppose') &&
        (row.notice_cents ?? 0) > 0 &&
        row.notices_from !== null &&
        through !== null &&
        row.notices_from <= through) ||
      (row.max_single_cents !== null && row.max_single_cents > MAX_SINGLE_CENTS);
    if (bad) {
      failing.push(row.source_key);
    }
  }
  return gate('money_gate_05', rows.money_receipts.length, failing);
}

/** money_gate_06: a row that is not a small group nets its parts, and a refund names its source. */
export function gate06(rows: MoneyRows): GateResult {
  const failing: string[] = [];
  for (const row of rows.money_receipts) {
    const parts = [row.gross_cents, row.voids_cents, row.refunds_cents];
    const nets =
      row.amount_net_cents !== null &&
      parts.every((n) => n !== null) &&
      row.amount_net_cents ===
        (row.gross_cents ?? 0) - (row.voids_cents ?? 0) - (row.refunds_cents ?? 0);
    if (
      (!row.small_group && !nets) ||
      ((row.refunds_cents ?? 0) > 0 && row.refund_source === null)
    ) {
      failing.push(row.source_key);
    }
  }
  return gate('money_gate_06', rows.money_receipts.length, failing);
}

/** The only link a small group's row may carry: the giving committee's FEC page for the cycle. */
export function smallGroupUrl(committeeId: string | null, cycle: number): string {
  return `https://www.fec.gov/data/committee/${committeeId ?? ''}/?cycle=${String(cycle)}`;
}

/** money_gate_07: nothing rests on fewer than five individuals. */
export function gate07(rows: MoneyRows): GateResult {
  const failing: string[] = [];
  for (const row of rows.money_receipts) {
    const smallBad =
      row.small_group &&
      (row.amount_net_cents !== null ||
        row.gross_cents !== null ||
        row.voids_cents !== null ||
        row.refunds_cents !== null ||
        row.count !== null ||
        row.source_files !== null ||
        row.source_url !== smallGroupUrl(row.committee_id, row.cycle));
    const fewBad =
      row.channel === 'earmarked_through' &&
      !row.small_group &&
      row.count !== null &&
      row.count < 5;
    if (smallBad || fewBad) {
      failing.push(row.source_key);
    }
  }
  let platformEntries = 0;
  for (const cycle of rows.money_person_cycles) {
    const count = cycle.form3l_lobbyist_count;
    if (
      (count !== null && count < 5) ||
      (cycle.form3l_lobbyist_cents !== null && (count === null || count < 5))
    ) {
      failing.push(cycle.source_key);
    }
    // From 16: a platform total rests on five or more contributions (PlatformTotalsSchema).
    const totals = platformTotalsOf(cycle);
    platformEntries += totals.length;
    for (const entry of totals) {
      if (!(entry.contribution_count >= 5)) {
        failing.push(`${cycle.source_key}|${entry.entity_key}`);
      }
    }
    if (totals.length > 0 && !PlatformTotalsSchema.safeParse(totals).success) {
      failing.push(`${cycle.source_key}|platform_totals`);
    }
  }
  for (const filer of rows.money_filers) {
    const count = filer.receipts_individual_contributors;
    if (
      (count !== null && count < 5) ||
      (filer.receipts_individuals_cents !== null && (count === null || count < 5))
    ) {
      failing.push(filer.source_key);
    }
  }
  const checked =
    rows.money_receipts.length +
    rows.money_person_cycles.length +
    rows.money_filers.length +
    platformEntries;
  return gate('money_gate_07', checked, failing);
}

/**
 * The row checks whose subject is another gate's: a row failing only these fails that gate, not
 * money_gate_08, so each gate's case is told apart (the names are the tables' check names).
 */
const OTHER_GATES_CHECKS: ReadonlySet<string> = new Set([
  'money_receipts_source_rules_check', // 04
  'money_receipts_via_check', // 04
  'money_receipts_max_single_check', // 05
  'money_receipts_net_check', // 06
  'money_receipts_refund_source_check', // 06
  'money_receipts_small_group_check', // 07
  'money_receipts_individuals_count_check', // 07
  'money_filers_receipts_mix_check', // 07
  'money_person_cycles_form3l_check', // 07
  'money_scopes_state_topics_check', // 11
]);

/** Field names no money row may carry (the same list as the shared schemas' own test). */
const PRIVATE_FIELD_PARTS = [
  'transaction',
  'tran_id',
  'memo',
  'purpose',
  'contributor_name',
  'individual_name',
  'employer',
  'occupation',
  'address',
  'lobbyist_name',
  'treasurer',
  'contact',
  'email',
  'phone',
  'street',
  'zip',
];

function propertyNames(node: unknown, out: Set<string>): Set<string> {
  if (Array.isArray(node)) {
    for (const child of node) {
      propertyNames(child, out);
    }
  } else if (typeof node === 'object' && node !== null) {
    for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
      if (key === 'properties' && typeof value === 'object' && value !== null) {
        for (const name of Object.keys(value)) {
          out.add(name);
        }
      }
      propertyNames(value, out);
    }
  }
  return out;
}

/** Every field name of the money row schemas that names a transaction id, memo, purpose or lobbyist. */
export function privateFieldNames(): string[] {
  const found: string[] = [];
  for (const [file, schema] of Object.entries(MONEY_ROW_SCHEMAS)) {
    const names = propertyNames(z.toJSONSchema(schema, { unrepresentable: 'any' }), new Set());
    for (const name of names) {
      if (PRIVATE_FIELD_PARTS.some((part) => name.includes(part))) {
        found.push(`${file}.${name}`);
      }
    }
  }
  return found;
}

function sourceKeyOf(row: unknown): string {
  const key = (row as { source_key?: unknown }).source_key;
  return typeof key === 'string' ? key : '(no source_key)';
}

/** money_gate_08: every row holds exactly its schema's keys (strict parse), personal_data passes, and no schema names a private field. */
export function gate08(rows: MoneyRows, personal: GateResult): GateResult {
  const failing: string[] = [];
  let checked = 0;
  for (const [file, list] of Object.entries(rows) as [MoneyFileNameR7, unknown[]][]) {
    const schema = MONEY_ROW_SCHEMAS[file];
    for (const row of list) {
      checked += 1;
      const parsed = schema.safeParse(row);
      if (
        !parsed.success &&
        parsed.error.issues.some(
          (issue) => !(issue.code === 'custom' && OTHER_GATES_CHECKS.has(issue.message)),
        )
      ) {
        failing.push(`${file}:${sourceKeyOf(row)}`);
      }
    }
  }
  const privateFields = privateFieldNames();
  failing.push(...privateFields.map((name) => `schema:${name}`));
  const result = gate('money_gate_08', checked, failing);
  if (!personal.passed) {
    return {
      name: 'money_gate_08',
      passed: false,
      detail: clip(`personal_data failed; ${result.detail}`),
    };
  }
  return result;
}

/**
 * money_gate_09: no named row's giver is a payment platform, and from 16 every `platform_totals`
 * entry names a staged entity flagged a platform.
 */
export function gate09(rows: MoneyRows): GateResult {
  const platforms = new Set(
    rows.donor_entities.filter((e) => e.is_platform === true).map((e) => e.source_key),
  );
  const failing = rows.money_receipts
    .filter((row) => platforms.has(row.entity_key))
    .map((row) => row.source_key);
  let entries = 0;
  for (const cycle of rows.money_person_cycles) {
    for (const entry of platformTotalsOf(cycle)) {
      entries += 1;
      if (!platforms.has(entry.entity_key)) {
        failing.push(`${cycle.source_key}|${entry.entity_key}`);
      }
    }
  }
  return gate('money_gate_09', rows.money_receipts.length + entries, failing);
}

/** Committee types and designations never listed on a topic (party X Y Z, candidate H S P, leadership PAC D). */
const NEVER_LISTED_TYPES: ReadonlySet<string> = new Set(['X', 'Y', 'Z', 'H', 'S', 'P']);

function identityTermsOf(ctx: GateContext): readonly string[] {
  return ctx.identityTerms ?? ctx.files.identityTerms?.identity_terms ?? [];
}

function issueIdsOf(ctx: GateContext): readonly string[] {
  return ctx.issueIds ?? ISSUE_IDS;
}

/**
 * money_gate_10 (rule P, L-33, L-44): a listed topic link has its basis and review date, an own
 * words basis its quote, URL, date read and saved copy, a connected organisation's statement its
 * name and source; its committee is no party, candidate or leadership committee and no platform;
 * and, the identity clause the loader trusts this writer for, a `name` basis is never an identity
 * term and is contained in the committee's name as filed or a filed spelling. A withdrawn row is
 * never failed for its committee's kind. The detail names keys only, never a quote.
 */
export function gate10(rows: MoneyRows, identityTerms: readonly string[]): GateResult {
  const links = rows.entity_topic_links;
  if (links.length === 0) {
    return { name: 'money_gate_10', passed: true, detail: GATE_10_NO_LINKS };
  }
  const entities = new Map(rows.donor_entities.map((e) => [e.source_key, e]));
  const spellings = new Map<string, string[]>();
  for (const name of rows.donor_entity_names) {
    const list = spellings.get(name.entity_key) ?? [];
    list.push(name.spelling);
    spellings.set(name.entity_key, list);
  }
  const failing: string[] = [];
  for (const link of links) {
    if (link.status !== 'listed') {
      continue;
    }
    const entity = entities.get(link.entity_key);
    const ownWords = link.basis === 'own_statement' || link.basis === 'connected_org_statement';
    const names = [entity?.name_as_filed ?? '', ...(spellings.get(link.entity_key) ?? [])];
    const bad =
      (link.basis as string | null) === null ||
      (link.reviewed_on as string | null) === null ||
      (ownWords &&
        (link.quote === null ||
          link.quote_url === null ||
          link.quote_read_on === null ||
          link.saved_copy_sha256 === null)) ||
      (link.basis === 'connected_org_statement' &&
        (link.quote === null ||
          link.connected_org_name === null ||
          link.connected_org_source === null)) ||
      NEVER_LISTED_TYPES.has(entity?.fec_committee_type ?? '') ||
      entity?.fec_designation === 'D' ||
      entity?.is_platform === true ||
      (link.basis === 'name' &&
        (link.term === null ||
          isIdentityName(link.term, identityTerms) ||
          !names.some((name) => link.term !== null && containsWords(name, link.term))));
    if (bad) {
      failing.push(link.source_key);
    }
  }
  return gate('money_gate_10', links.length, failing);
}

/**
 * money_gate_11 (every topic or none, L-31, INV-78): a scope with its topic lines live fails while
 * any issue has a queued committee, an unapproved money block or no row (all of `issueIds`, not
 * the rows the bundle holds); a state scope also needs its topics matched and the federal scope live.
 */
export function gate11(rows: MoneyRows, issueIds: readonly string[]): GateResult {
  const lists = rows.issue_money_lists;
  const issues = new Set(issueIds);
  const present = new Set(lists.map((l) => l.issue_id).filter((id) => issues.has(id)));
  const listsOpen =
    lists.some((l) => l.queued_count > 0 || l.approved_on === null) || present.size < issues.size;
  const federalLive =
    rows.money_scopes.find((scope) => scope.scope === 'federal')?.topic_lines_live === true;
  const failing = rows.money_scopes
    .filter(
      (scope) =>
        scope.topic_lines_live &&
        (listsOpen ||
          (scope.scope !== 'federal' && (scope.topics_matched_on === null || !federalLive))),
    )
    .map((scope) => scope.source_key);
  return gate('money_gate_11', rows.money_scopes.length, failing);
}

/**
 * `topic_references`: every topic link's entity is a `donor_entities` row of the bundle, every
 * issue id of either file is one of `issueIds`, and no issue has two `issue_money_lists` rows.
 */
export function topicReferencesCheck(
  links: readonly BEntityTopicLink[],
  entityKeys: ReadonlySet<string>,
  lists: readonly BIssueMoneyList[],
  issueIds: readonly string[],
): { name: 'topic_references'; passed: boolean; detail: string } {
  const issues = new Set(issueIds);
  const failing: string[] = [];
  for (const link of links) {
    if (!entityKeys.has(link.entity_key) || !issues.has(link.issue_id)) {
      failing.push(link.source_key);
    }
  }
  const seen = new Set<string>();
  for (const list of lists) {
    if (!issues.has(list.issue_id) || seen.has(list.issue_id)) {
      failing.push(`issue_money_lists:${list.issue_id}`);
    }
    seen.add(list.issue_id);
  }
  const result = gate('topic_references', links.length + lists.length, failing);
  return { name: 'topic_references', passed: result.passed, detail: result.detail };
}

/**
 * money_gate_12: every person with rows has a person cycle of the row's scope and cycle (a state
 * row's person through its state filer's link), a covered federal cycle has a campaign link, and a
 * race is covered for all or none in every scope.
 */
export function gate12(rows: MoneyRows): GateResult {
  const linksOf = indexReceiptLinks(rows);
  const cycles = new Set(
    rows.money_person_cycles.map((p) => `${p.person_key}|${p.scope}|${String(p.cycle)}`),
  );
  const failing: string[] = [];
  for (const row of rows.money_receipts) {
    for (const link of linksOf(row)) {
      if (!cycles.has(`${link.person_key}|${row.scope}|${String(row.cycle)}`)) {
        failing.push(row.source_key);
      }
    }
  }
  const campaignLinks = new Set(
    rows.finance_filer_links
      .filter(
        (l) =>
          l.scope === 'federal' &&
          l.filer_kind === 'fec_committee' &&
          (l.fec_designation === 'P' || l.fec_designation === 'A'),
      )
      .map((l) => `${l.person_key}|${String(l.cycle)}`),
  );
  const scopeByName = new Map(rows.money_scopes.map((s) => [s.scope, s]));
  const byElection = new Map<string, string[]>();
  for (const cycle of rows.money_person_cycles) {
    if (
      cycle.scope === 'federal' &&
      cycle.coverage === 'covered' &&
      !campaignLinks.has(`${cycle.person_key}|${String(cycle.cycle)}`)
    ) {
      failing.push(cycle.source_key);
    }
    if (
      cycle.itemisation_threshold_cents !== undefined &&
      cycle.itemisation_threshold_cents !== null &&
      (scopeByName.get(cycle.scope)?.itemisation_rule_url ?? null) === null
    ) {
      failing.push(cycle.source_key);
    }
    if (cycle.election_key !== null) {
      const coverages = byElection.get(cycle.election_key) ?? [];
      coverages.push(cycle.coverage);
      byElection.set(cycle.election_key, coverages);
    }
  }
  for (const cycle of rows.money_person_cycles) {
    const coverages = cycle.election_key === null ? [] : (byElection.get(cycle.election_key) ?? []);
    if (
      coverages.includes('covered') &&
      coverages.some((c) => c !== 'covered' && c !== 'no_registration' && c !== 'no_report')
    ) {
      failing.push(cycle.source_key);
    }
  }
  return gate(
    'money_gate_12',
    rows.money_receipts.length + rows.money_person_cycles.length,
    failing,
  );
}

/** The spender facts of the filer rows: a spender's reported total and candidate count. */
export function spendersOf(rows: MoneyRows): ComparisonSpender[] {
  const out: ComparisonSpender[] = [];
  for (const filer of rows.money_filers) {
    const committee = /^fec:(C\d{8})$/.exec(filer.entity_key)?.[1];
    if (
      committee !== undefined &&
      filer.ie_summary_cents !== null &&
      filer.ie_candidate_count !== null
    ) {
      out.push({
        committeeId: committee,
        cycle: filer.cycle,
        candidateCount: filer.ie_candidate_count,
        reportedCents: filer.ie_summary_cents,
        reportedThrough: filer.ie_summary_through,
      });
    }
  }
  return out;
}

/**
 * The comparisons recomputed from the bundle's own federal receipts, links and filers with the
 * build's own builder; comparisons exclude the state channels.
 */
export function recomputeComparisons(
  rows: MoneyRows,
  currentOfficeholders: GateContext['currentOfficeholders'],
  now: string,
): BMoneyComparison[] {
  return buildComparisons({
    rows: rows.money_receipts.filter((row) => row.scope === 'federal'),
    links: rows.finance_filer_links.filter((link) => link.scope === 'federal'),
    currentOfficeholders,
    spenders: spendersOf(rows),
    now,
  });
}

function withoutCheckedAt(row: BMoneyComparison): string {
  return JSON.stringify(
    Object.entries(row)
      .filter(([key]) => key !== 'checked_at')
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );
}

/** money_gate_13: the comparisons equal their recomputation from the bundle's rows, row for row. */
export function gate13(rows: MoneyRows, ctx: GateContext): GateResult {
  let expected: BMoneyComparison[];
  try {
    expected = recomputeComparisons(rows, ctx.currentOfficeholders, '1970-01-01T00:00:00.000Z');
  } catch {
    return {
      name: 'money_gate_13',
      passed: false,
      detail: 'the comparisons could not be recomputed from the receipts',
    };
  }
  const want = new Map(expected.map((row) => [row.source_key, withoutCheckedAt(row)]));
  const have = new Map<string, string>();
  const failing: string[] = [];
  for (const row of rows.money_comparisons) {
    if (have.has(row.source_key)) {
      failing.push(row.source_key);
    }
    have.set(row.source_key, withoutCheckedAt(row));
  }
  for (const key of new Set([...want.keys(), ...have.keys()])) {
    if (want.get(key) !== have.get(key)) {
      failing.push(key);
    }
  }
  return gate('money_gate_13', rows.money_comparisons.length, failing.sort());
}

/** A fall to under 95% of the previous count holds the load: `staged × 100 < previous × 95`. */
export function holdExpected(staged: number, previous: number): boolean {
  return previous > 0 && staged * 100 < previous * 95;
}

/** money_gate_14, a hold: recorded passed, with each closed cycle's counts and whether the loader will hold. */
export function gate14(rows: MoneyRows, previous: PreviousBundle | null): GateResult {
  if (previous === null) {
    return { name: 'money_gate_14', passed: true, detail: 'no_previous_bundle' };
  }
  const count = (list: readonly BMoneyReceipt[], scope: string, cycle: number) =>
    list.filter((r) => r.scope === scope && r.cycle === cycle).length;
  const cycles: {
    scope: string;
    cycle: number;
    staged: number;
    previous: number;
    hold_expected: boolean;
  }[] = [];
  for (const scope of rows.money_scopes) {
    for (const cycle of scope.cycles) {
      if (cycle >= scope.current_cycle) {
        continue;
      }
      const staged = count(rows.money_receipts, scope.scope, cycle);
      const before = count(previous.rows.money_receipts, scope.scope, cycle);
      cycles.push({
        scope: scope.scope,
        cycle,
        staged,
        previous: before,
        hold_expected: holdExpected(staged, before),
      });
    }
  }
  return {
    name: 'money_gate_14',
    passed: true,
    detail: clip(JSON.stringify({ hold_expected: cycles.some((c) => c.hold_expected), cycles })),
  };
}

/** Every string value of a row with its field path; object keys are not values. */
function* stringFields(value: unknown, path: string): Generator<{ path: string; text: string }> {
  if (typeof value === 'string') {
    yield { path, text: value };
  } else if (Array.isArray(value)) {
    for (const [i, item] of value.entries()) {
      yield* stringFields(item, `${path}[${String(i)}]`);
    }
  } else if (typeof value === 'object' && value !== null) {
    for (const [key, item] of Object.entries(value)) {
      yield* stringFields(item, path === '' ? key : `${path}.${key}`);
    }
  }
}

/** `personal_data`: the shared personal-data patterns over every string field of every row; a hit names the file, key and field only. */
export function personalDataCheck(rows: MoneyRows): GateResult {
  const hits: string[] = [];
  let checked = 0;
  for (const [file, list] of Object.entries(rows) as [MoneyFileNameR7, unknown[]][]) {
    for (const row of list) {
      checked += 1;
      for (const field of stringFields(row, '')) {
        if (looksPersonal(field.text)) {
          hits.push(`${file} ${sourceKeyOf(row)} ${field.path}`);
        }
      }
    }
  }
  return gate('personal_data', checked, hits);
}

/**
 * `fec_reader_selftest` (D-583 item 6): the committees raw-read and each filing's self-test. A
 * reader fault stops its committee, never the bundle, so the check passes and lists the faults.
 */
export function readerSelftestCheck(rawChecks: readonly RawCheckLine[]): GateResult {
  const outcomes: Record<string, number> = {};
  let filings = 0;
  const faults: string[] = [];
  for (const line of rawChecks) {
    outcomes[line.outcome] = (outcomes[line.outcome] ?? 0) + 1;
    filings += line.checks.length;
    if (line.outcome === 'reader_error') {
      faults.push(`${line.committeeId}:${String(line.cycle)}`);
    }
  }
  const detail = {
    committees: rawChecks.length,
    filings,
    outcomes,
    faults: faults.length,
    fault_committees: [...new Set(faults)].sort().slice(0, 40),
  };
  return { name: 'fec_reader_selftest', passed: true, detail: clip(JSON.stringify(detail)) };
}

/** Gates 1 to 14 on the final rows, in order; gate 08 includes the personal-data scan. */
export function checkMoneyGates(rows: MoneyRows, ctx: GateContext): GateResult[] {
  const personal = personalDataCheck(rows);
  return [
    gate01(rows),
    gate02(rows),
    gate03(rows),
    gate04(rows),
    gate05(rows),
    gate06(rows),
    gate07(rows),
    gate08(rows, personal),
    gate09(rows),
    gate10(rows, identityTermsOf(ctx)),
    gate11(rows, issueIdsOf(ctx)),
    gate12(rows),
    gate13(rows, ctx),
    gate14(rows, ctx.previous),
  ];
}

const LOBBYING_STATES: ReadonlySet<string> = new Set(STATE_CODES);

/** The clause of money_gate_15 a state lobbying row fails first, or null. */
function lobbyingClause(row: unknown, entities: ReadonlySet<string>): string | null {
  const parsed = BStateLobbyingRowSchema.safeParse(row);
  if (!parsed.success) {
    return 'row does not parse';
  }
  const r = parsed.data;
  if (!LOBBYING_STATES.has(r.scope)) {
    return 'scope is not a state code';
  }
  if ((r.kind === 'employer_year') !== (r.person_key === null)) {
    return 'person_key set for an employer year or missing on an official row';
  }
  if (r.entity_key !== null && !entities.has(r.entity_key)) {
    return 'entity_key names no donor_entities row of the bundle';
  }
  for (const field of stringFields(r, '')) {
    if (looksPersonal(field.text)) {
      return 'a string field looks personal';
    }
  }
  return null;
}

/**
 * money_gate_15 `state_lobbying` on the bundle's `state_lobbying_rows`: every row parses; its
 * source_key is unique; person_key is set exactly on the official kinds; entity_key, when set,
 * names a donor entity of the same bundle; scope is a state code; no string field looks personal.
 * That a person_key resolves (F9) is the loader's to check. The detail names each failing
 * source_key (a `lobby:` key holds no name) with its clause.
 */
export function gate15(
  lobbying: readonly unknown[],
  donorEntities: readonly { source_key: string }[],
): GateResult {
  const entities = new Set(donorEntities.map((entity) => entity.source_key));
  const seen = new Set<string>();
  const failing: string[] = [];
  for (const row of lobbying) {
    const key = sourceKeyOf(row);
    const clause = seen.has(key) ? 'source_key is not unique' : lobbyingClause(row, entities);
    seen.add(key);
    if (clause !== null) {
      failing.push(`${key} (${clause})`);
    }
  }
  return gate('money_gate_15', lobbying.length, failing);
}

/** The clause of money_gate_17 a win benchmark fails first, or null. */
function benchmarkClause(
  row: unknown,
  cycles: ReadonlyMap<string, PersonCycleRow>,
): { key: string; clause: string | null } {
  const parsed = BMoneyWinBenchmarkSchema.safeParse(row);
  if (!parsed.success) {
    return { key: sourceKeyOf(row), clause: 'row does not parse' };
  }
  const benchmark = parsed.data;
  const totals: number[] = [];
  for (const key of benchmark.winner_person_cycles) {
    const cycle = cycles.get(key);
    if (cycle === undefined) {
      return { key: benchmark.source_key, clause: 'a winner is no person cycle of the bundle' };
    }
    if (
      cycle.coverage !== 'covered' ||
      cycle.total_receipts_cents === null ||
      cycle.scope !== benchmark.scope ||
      !benchmark.cycles.includes(cycle.cycle)
    ) {
      return {
        key: benchmark.source_key,
        clause: 'a winner is not a covered total of its scope and cycles',
      };
    }
    totals.push(cycle.total_receipts_cents);
  }
  if (benchmark.median_receipts_cents !== winBenchmarkMedianCents(totals)) {
    return { key: benchmark.source_key, clause: 'the median does not recompute' };
  }
  return { key: benchmark.source_key, clause: null };
}

/**
 * money_gate_17 `win_benchmarks` (D-943) on the bundle's money_win_benchmarks: every row parses
 * (so its median is null exactly under five winners); each winner it names is a covered person
 * cycle of the bundle in its scope and cycles; its median recomputes with the arithmetic of
 * medianCents over their totals. The detail names benchmark keys, never a person or an amount.
 */
export function gate17(
  benchmarks: readonly unknown[],
  personCycles: readonly PersonCycleRow[],
): GateResult {
  const cycles = new Map(personCycles.map((cycle) => [cycle.source_key, cycle]));
  const failing: string[] = [];
  for (const row of benchmarks) {
    const { key, clause } = benchmarkClause(row, cycles);
    if (clause !== null) {
      failing.push(`${key} (${clause})`);
    }
  }
  return gate('money_gate_17', benchmarks.length, failing.sort());
}
