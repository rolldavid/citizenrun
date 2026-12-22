// PIPE-dispute-loop steps 2 and 3 for the money targets: the host rule, then a check of the cited
// filing or page against the build. Every request goes through PIPE-fetch. A report-view link is
// only read for its committee and file number: the posted `.fec` file stands in for it
// (D-331). No report id, target key or cited link is logged.
import { IsoInstantSchema } from '@citizenrun/shared';
import {
  parseEntityLinkKey,
  parseFinanceLinkKey,
  parseFundingNoneTargetKey,
  parseMoneyRowKey,
} from '@citizenrun/shared/funding';
import { CentsSchema } from '@citizenrun/shared/kinds';
import type { RecordReportExportRow } from '@citizenrun/shared/kinds';
import { allowedHostsFor, hostAllowed } from '@citizenrun/shared/record';
import { z } from 'zod';
import { decodeHtml } from '../crawlers/text-decode.ts';
import { tightKey } from '../extract/grounding.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { FundingFiles } from '../lib/data-files-funding.ts';
import { repoRoot } from '../lib/paths.ts';
import { readStageRows } from '../lib/runner.ts';
import type { RunContext } from '../lib/runner.ts';
import { bulkFileName } from '../money/bulk.ts';
import type { MoneyRows, PreviousBundle } from '../money/bundle-rows.ts';
import { cycleOfDate } from '../money/period.ts';
import { deletePostedFiling, fetchPostedFiling } from '../money/posted.ts';
import {
  CclRowSchema,
  CmRowSchema,
  CnRowSchema,
  DisputeFilingsStateSchema,
} from '../money/types.ts';
import type { BMoneyReceipt, DisputeFilingsState } from '../money/types.ts';
import { loadFecMapping } from '../sources/fec-raw/mapping.ts';
import type { FecMapping } from '../sources/fec-raw/mapping.ts';
import { readFiling } from '../sources/fec-raw/reader.ts';
import type { FecLineType, FecRow } from '../sources/fec-raw/reader.ts';

export type SourceCheck =
  'supported' | 'source_differs' | 'not_supported' | 'host_not_allowed' | 'unreachable';

export type CheckResult = {
  reportId: string;
  sourceCheck: SourceCheck;
  officialValue: { amount_net_cents: number; count: number | null } | null;
  checkedAt: string;
};

export const CheckResultSchema = z.strictObject({
  reportId: z.uuid(),
  sourceCheck: z.enum([
    'supported',
    'source_differs',
    'not_supported',
    'host_not_allowed',
    'unreachable',
  ]),
  officialValue: z
    .strictObject({ amount_net_cents: CentsSchema, count: z.int().min(0).nullable() })
    .nullable(),
  checkedAt: IsoInstantSchema,
});

/** The money targets the loop checks; every other target type is counted and left. */
export const MONEY_TARGETS: ReadonlySet<string> = new Set([
  'money_row',
  'funding_none',
  'finance_link',
  'entity_link',
  'entity_platform',
]);

/** The leading `<ST>:` of a state money row key or of a state filer id. */
const STATE_PREFIX = /^[A-Z]{2}:/;

/**
 * True for a report on a state target: a state money row, a state filer's finance link, or a state
 * scope's Funding "none". No check exists for one, so the loop never fetches it and writes no
 * resolution for it; it stays open with the admin.
 */
export function isStateTarget(
  report: Pick<RecordReportExportRow, 'target_type' | 'target_key'>,
): boolean {
  const key = report.target_key;
  if (report.target_type === 'money_row') {
    return parseMoneyRowKey(key)?.form === 'state' || STATE_PREFIX.test(key);
  }
  if (report.target_type === 'finance_link') {
    const parsed = parseFinanceLinkKey(key);
    return parsed !== null && STATE_PREFIX.test(parsed.filerId);
  }
  if (report.target_type === 'funding_none') {
    const parsed = parseFundingNoneTargetKey(key);
    return parsed !== null && parsed.scope !== 'federal';
  }
  return false;
}

const BULK_STAGE = 's07-money-bulk' as const;
const LINK_DESIGNATIONS: ReadonlySet<string> = new Set(['P', 'A', 'D', 'J']);
const COMMITTEE_ID = /^C\d{8}$/;
const CANDIDATE_ID = /^[HSP]\d[A-Z0-9]{2}\d{5}$/;

// The two FEC links a money report cites: the posted file, and the report view whose path carries
// the committee and the file number. The view is parsed here and never requested.
const POSTED_PATH = /^\/dcdev\/posted\/([1-9]\d{0,7})\.fec$/;
const VIEW_PATH = /^\/cgi-bin\/forms\/(C\d{8})\/([1-9]\d{0,7})(\/.*)?$/;

/** The committee (when the link names it) and the file number of a cited FEC filing link; null for any other link. */
export function citedFiling(
  url: string,
): { committeeId: string | null; fileNumber: number } | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.hostname.toLowerCase() !== 'docquery.fec.gov') {
    return null;
  }
  const posted = POSTED_PATH.exec(parsed.pathname);
  if (posted?.[1] !== undefined) {
    return { committeeId: null, fileNumber: Number(posted[1]) };
  }
  const view = VIEW_PATH.exec(parsed.pathname);
  if (view?.[1] !== undefined && view[2] !== undefined) {
    return { committeeId: view[1], fileNumber: Number(view[2]) };
  }
  return null;
}

function hostOf(url: string | null): string | null {
  if (url === null) {
    return null;
  }
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/** The hosts of an entity's own quoted pages: its links' `quote_url` and `source_url`, and its platform entry's page. */
export function entityHosts(entityKey: string, build: MoneyRows, files: FundingFiles): string[] {
  const hosts = new Set<string>();
  for (const link of build.entity_links) {
    if (link.from_entity_key === entityKey) {
      for (const url of [link.quote_url, link.source_url]) {
        const host = hostOf(url);
        if (host !== null) {
          hosts.add(host);
        }
      }
    }
  }
  const platform = files.platforms.find((entry) => entry.entity === entityKey);
  const host = hostOf(platform?.quote_url ?? null);
  if (host !== null) {
    hosts.add(host);
  }
  return [...hosts].sort();
}

function entityOfTarget(report: RecordReportExportRow): string | null {
  if (report.target_type === 'entity_platform') {
    return report.target_key;
  }
  if (report.target_type === 'entity_link') {
    return parseEntityLinkKey(report.target_key)?.fromEntityKey ?? null;
  }
  return null;
}

let mappingCache: FecMapping | null = null;
function mapping(): FecMapping {
  mappingCache ??= loadFecMapping(repoRoot());
  return mappingCache;
}

type Read = { kind: 'ok'; rows: readonly FecRow[] } | { kind: 'unreachable' };

/** The cited filing's rows through `fetchPostedFiling`; the raw object is deleted once read (INV-86). */
async function readPosted(
  ctx: RunContext,
  committeeId: string,
  fileNumber: number,
  lines: readonly FecLineType[],
): Promise<Read> {
  const req = { committeeId, fileNumber, filedOn: null };
  const fetched = await fetchPostedFiling(ctx, req);
  if (fetched.kind !== 'ok') {
    return { kind: 'unreachable' };
  }
  try {
    const read = readFiling(fetched.bytes, mapping(), { fileNumber, lines });
    return read.kind === 'ok' ? { kind: 'ok', rows: read.rows } : { kind: 'unreachable' };
  } finally {
    await deletePostedFiling(ctx, req);
  }
}

function result(
  report: RecordReportExportRow,
  ctx: RunContext,
  sourceCheck: SourceCheck,
  officialValue: CheckResult['officialValue'] = null,
): CheckResult {
  return {
    reportId: report.report_id,
    sourceCheck,
    officialValue,
    checkedAt: ctx.now.toISOString(),
  };
}

/** Adds a file number newer than every file the build read for the committee and cycle (DisputeFilingsState). */
async function queueNewerFiling(
  ctx: RunContext,
  build: MoneyRows,
  committeeId: string,
  cycle: number,
  fileNumber: number,
): Promise<void> {
  const filer = build.money_filers.find(
    (f) => f.entity_key === `fec:${committeeId}` && f.cycle === cycle,
  );
  const newest = Math.max(0, ...(filer?.file_numbers ?? []));
  if (fileNumber <= newest) {
    return;
  }
  const key = bucketKeys.fundingStateKey('dispute-filings.json');
  const state: DisputeFilingsState = (await ctx.bucket.getJson(key, DisputeFilingsStateSchema)) ?? {
    version: 1,
    entries: [],
  };
  if (state.entries.some((e) => e.committeeId === committeeId && e.fileNumber === fileNumber)) {
    return;
  }
  await ctx.bucket.putJson(
    key,
    {
      version: 1,
      entries: [
        ...state.entries,
        { committeeId, cycle, fileNumber, addedAt: ctx.now.toISOString() },
      ],
    },
    DisputeFilingsStateSchema,
  );
}

/** The official value of a money row in one filing: the giver's rows to the recipient (or candidate), net of voids and refunds. */
export function officialValueOf(
  row: { channel: string; recipientCommitteeId: string | null; candidateId: string | null },
  rows: readonly FecRow[],
  countKind: 'contributions' | 'none',
): { amount_net_cents: number; count: number | null } | null {
  let amount = 0;
  let count = 0;
  if (row.channel === 'direct' || row.channel === 'earmarked_through') {
    const earmarked = row.channel === 'earmarked_through';
    for (const line of rows) {
      if (
        line.type === 'SB23' &&
        !line.memo &&
        line.recipientCommitteeId === row.recipientCommitteeId &&
        line.earmarkText === earmarked
      ) {
        amount += line.cents;
        count += line.cents < 0 ? -1 : 1;
      }
      if (
        line.type === 'SA16' &&
        !line.memo &&
        line.refundingCommitteeId === row.recipientCommitteeId
      ) {
        amount -= line.cents;
      }
    }
    return { amount_net_cents: amount, count: countKind === 'contributions' ? count : null };
  }
  if (row.channel === 'ie_support' || row.channel === 'ie_oppose') {
    const position = row.channel === 'ie_support' ? 'S' : 'O';
    for (const line of rows) {
      if (
        line.type === 'SE' &&
        !line.memo &&
        line.candidateId === row.candidateId &&
        line.supportOppose === position
      ) {
        amount += line.cents;
      }
    }
    return { amount_net_cents: amount, count: null };
  }
  return null;
}

async function checkMoneyRow(
  ctx: RunContext,
  report: RecordReportExportRow,
  build: MoneyRows,
  previous: PreviousBundle | null,
): Promise<CheckResult> {
  const parts = parseMoneyRowKey(report.target_key);
  const cited = citedFiling(report.source_url);
  if (parts === null || parts.form === 'state' || cited === null) {
    return result(report, ctx, 'not_supported');
  }
  const seen: BMoneyReceipt | undefined =
    previous?.rows.money_receipts.find((r) => r.source_key === report.target_key) ??
    build.money_receipts.find((r) => r.source_key === report.target_key);
  const row = {
    channel: parts.channel,
    recipientCommitteeId: parts.form === 'federal_contribution' ? parts.recipientCommitteeId : null,
    candidateId: parts.form === 'federal_spending' ? parts.candidateId : null,
  };
  if (officialValueOf(row, [], 'none') === null || seen?.small_group === true) {
    // A channel the loop cannot sum from one filing, or a row that shows no amount.
    return result(report, ctx, 'not_supported');
  }
  const read = await readPosted(ctx, cited.committeeId ?? parts.committeeId, cited.fileNumber, [
    'SB23',
    'SA16',
    'SE',
  ]);
  if (read.kind !== 'ok') {
    return result(report, ctx, 'unreachable');
  }
  await queueNewerFiling(ctx, build, parts.committeeId, parts.cycle, cited.fileNumber);
  const official = officialValueOf(row, read.rows, seen?.count_kind ?? 'contributions');
  if (official === null) {
    return result(report, ctx, 'not_supported');
  }
  const differs =
    seen === undefined
      ? official.amount_net_cents !== 0
      : seen.amount_net_cents !== official.amount_net_cents ||
        (official.count !== null && seen.count !== official.count);
  return result(report, ctx, differs ? 'source_differs' : 'supported', official);
}

/** The candidate ids and the P and A committees of a person in a cycle, from the build's links and person cycle. */
function personFacts(
  build: MoneyRows,
  personKey: string,
  cycle: number,
): { candidateIds: Set<string>; campaigns: Set<string> } {
  const candidateIds = new Set<string>();
  const campaigns = new Set<string>();
  for (const link of build.finance_filer_links) {
    if (link.person_key !== personKey || link.scope !== 'federal' || link.cycle !== cycle) {
      continue;
    }
    if (link.fec_candidate_id !== null) {
      candidateIds.add(link.fec_candidate_id);
    }
    if (
      link.filer_kind === 'fec_committee' &&
      link.fec_committee_id !== null &&
      (link.fec_designation === 'P' || link.fec_designation === 'A')
    ) {
      campaigns.add(link.fec_committee_id);
    }
  }
  for (const p of build.money_person_cycles) {
    if (p.person_key === personKey && p.scope === 'federal' && p.cycle === cycle) {
      for (const id of p.candidate_ids) {
        candidateIds.add(id);
      }
    }
  }
  return { candidateIds, campaigns };
}

const inCycle = (date: string | null, cycle: number) =>
  date === null || cycleOfDate(date) === cycle;

async function checkFundingNone(
  ctx: RunContext,
  report: RecordReportExportRow,
  build: MoneyRows,
): Promise<CheckResult> {
  const target = parseFundingNoneTargetKey(report.target_key);
  const cited = citedFiling(report.source_url);
  if (target === null || target.scope !== 'federal' || cited === null) {
    return result(report, ctx, 'not_supported');
  }
  const filer =
    cited.committeeId ??
    build.money_filings.find((f) => f.file_number === cited.fileNumber)?.filer_committee_id ??
    null;
  if (filer === null) {
    return result(report, ctx, 'unreachable');
  }
  const read = await readPosted(ctx, filer, cited.fileNumber, ['SB23', 'SE']);
  if (read.kind !== 'ok') {
    return result(report, ctx, 'unreachable');
  }
  const { candidateIds, campaigns } = personFacts(build, target.personKey, target.cycle);
  const held = (r: BMoneyReceipt) => r.committee_id === filer && r.cycle === target.cycle;
  let lacking = false;
  for (const line of read.rows) {
    if (line.type === 'F1' || line.memo) {
      continue;
    }
    if (
      target.line === 'ie_none' &&
      line.type === 'SE' &&
      line.candidateId !== null &&
      candidateIds.has(line.candidateId) &&
      inCycle(line.date, target.cycle)
    ) {
      lacking ||= !build.money_receipts.some(
        (r) =>
          held(r) &&
          (r.channel === 'ie_support' || r.channel === 'ie_oppose') &&
          r.candidate_id === line.candidateId,
      );
    }
    if (
      target.line === 'no_committee_money' &&
      line.type === 'SB23' &&
      line.recipientCommitteeId !== null &&
      campaigns.has(line.recipientCommitteeId) &&
      inCycle(line.date, target.cycle)
    ) {
      lacking ||= !build.money_receipts.some(
        (r) => held(r) && r.recipient_committee_id === line.recipientCommitteeId,
      );
    }
  }
  return result(report, ctx, lacking ? 'source_differs' : 'not_supported');
}

async function bulkRows<T>(
  ctx: RunContext,
  dataset: string,
  cycle: number,
  schema: z.ZodType<T>,
): Promise<T[] | null> {
  const out: T[] = [];
  try {
    for await (const row of readStageRows(
      ctx.bucket,
      BULK_STAGE,
      'US',
      bulkFileName(dataset, cycle),
      schema,
    )) {
      out.push(row);
    }
  } catch {
    return null;
  }
  return out;
}

async function checkFinanceLink(
  ctx: RunContext,
  report: RecordReportExportRow,
  build: MoneyRows,
): Promise<CheckResult> {
  const target = parseFinanceLinkKey(report.target_key);
  if (target === null) {
    return result(report, ctx, 'not_supported');
  }
  const { candidateIds } = personFacts(build, target.personKey, target.cycle);
  if (COMMITTEE_ID.test(target.filerId)) {
    // The period's ccl rows (designations P, A, D, J) and cn rows (the principal committee, a P link).
    const ccl = await bulkRows(ctx, 'fec-ccl', target.cycle, CclRowSchema);
    const cn = await bulkRows(ctx, 'fec-cn', target.cycle, CnRowSchema);
    if (ccl === null || cn === null) {
      return result(report, ctx, 'unreachable');
    }
    const linked =
      ccl.some(
        (r) =>
          r.committeeId === target.filerId &&
          candidateIds.has(r.candidateId) &&
          LINK_DESIGNATIONS.has(r.designation ?? ''),
      ) ||
      cn.some((r) => r.principalCommitteeId === target.filerId && candidateIds.has(r.candidateId));
    return result(report, ctx, linked ? 'not_supported' : 'source_differs');
  }
  if (CANDIDATE_ID.test(target.filerId)) {
    const cn = await bulkRows(ctx, 'fec-cn', target.cycle, CnRowSchema);
    if (cn === null) {
      return result(report, ctx, 'unreachable');
    }
    const known = cn.some((r) => r.candidateId === target.filerId);
    return result(report, ctx, known ? 'not_supported' : 'source_differs');
  }
  return result(report, ctx, 'not_supported');
}

/** Page text for the tight-key test: scripts and styles dropped, tags replaced by spaces, five entities decoded. */
function pageText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

/**
 * Fetches a committee's own page again (`crawl` class) and re-grounds the quote by the tight key.
 * A page off the target's hosts is never requested (INV-88).
 */
async function grounds(
  ctx: RunContext,
  url: string,
  quote: string,
  allowed: readonly string[],
): Promise<'grounded' | 'absent' | 'unreachable'> {
  if (!hostAllowed(url, allowed)) {
    return 'unreachable';
  }
  const fetched = await ctx.fetcher.fetch({ url, class: 'crawl' });
  if (fetched.kind !== 'ok') {
    return 'unreachable';
  }
  const bytes = await ctx.bucket.getBytes(fetched.cacheKey);
  if (bytes === null) {
    return 'unreachable';
  }
  const text = tightKey(pageText(decodeHtml(bytes, fetched.contentType)));
  return text.includes(tightKey(quote)) ? 'grounded' : 'absent';
}

function fromGrounding(
  report: RecordReportExportRow,
  ctx: RunContext,
  found: 'grounded' | 'absent' | 'unreachable',
): CheckResult {
  if (found === 'unreachable') {
    return result(report, ctx, 'unreachable');
  }
  return result(report, ctx, found === 'absent' ? 'source_differs' : 'not_supported');
}

async function checkEntityLink(
  ctx: RunContext,
  report: RecordReportExportRow,
  build: MoneyRows,
  allowed: readonly string[],
): Promise<CheckResult> {
  const link = build.entity_links.find((l) => l.source_key === report.target_key);
  if (link === undefined) {
    return result(report, ctx, 'source_differs'); // the fact is no longer in the build
  }
  if (link.link_type === 'own_words') {
    if (link.quote_url === null || link.quote === null) {
      return result(report, ctx, 'source_differs');
    }
    return fromGrounding(report, ctx, await grounds(ctx, link.quote_url, link.quote, allowed));
  }
  if (link.link_type === 'connected_org') {
    const committee = /^fec:(C\d{8})$/.exec(link.from_entity_key)?.[1];
    const to = build.donor_entities.find((e) => e.source_key === link.to_entity_key);
    const scope = build.money_scopes.find((s) => s.scope === 'federal');
    if (committee === undefined || to === undefined || scope === undefined) {
      return result(report, ctx, 'not_supported');
    }
    const cm = await bulkRows(ctx, 'fec-cm', scope.current_cycle, CmRowSchema);
    const row = cm?.find((r) => r.committeeId === committee);
    if (row === undefined) {
      return result(report, ctx, 'unreachable');
    }
    const same =
      row.connectedOrgName !== null &&
      tightKey(row.connectedOrgName) === tightKey(to.name_as_filed);
    return result(report, ctx, same ? 'not_supported' : 'source_differs');
  }
  // affiliated_transfer, funded_by, transfer_to: the build's own facts, present above.
  return result(report, ctx, 'not_supported');
}

async function checkEntityPlatform(
  ctx: RunContext,
  report: RecordReportExportRow,
  build: MoneyRows,
  files: FundingFiles,
  allowed: readonly string[],
): Promise<CheckResult> {
  const entity = build.donor_entities.find((e) => e.source_key === report.target_key);
  if (entity === undefined || entity.is_platform !== true) {
    return result(report, ctx, 'source_differs');
  }
  const entry = files.platforms.find((p) => p.entity === entity.source_key);
  if (
    entity.platform_basis === 'own_words' &&
    entry !== undefined &&
    entry.quote_url !== null &&
    entry.quote !== null
  ) {
    return fromGrounding(report, ctx, await grounds(ctx, entry.quote_url, entry.quote, allowed));
  }
  // A recipient-count basis is counted in the conduits stream, which the loop never runs.
  return result(report, ctx, 'not_supported');
}

/**
 * Checks one open report on a money target: the host rule first (nothing is fetched for a link off
 * L-record-source-hosts), then the target's check. A fetch that fails, is refused or is deferred
 * is `unreachable`.
 */
export async function checkReport(
  ctx: RunContext,
  report: RecordReportExportRow,
  build: MoneyRows,
  previous: PreviousBundle | null,
  files: FundingFiles,
): Promise<CheckResult> {
  if (isStateTarget(report)) {
    // The loop never brings a state target here; nothing is fetched for one.
    return result(report, ctx, 'not_supported');
  }
  const entity = entityOfTarget(report);
  const allowed = allowedHostsFor(report.target_type, {
    bodyHosts: [],
    stateMoneyHosts: [],
    personSiteHosts: [],
    entityHosts: entity === null ? [] : entityHosts(entity, build, files),
  });
  if (!hostAllowed(report.source_url, allowed)) {
    return result(report, ctx, 'host_not_allowed');
  }
  switch (report.target_type) {
    case 'money_row':
      return checkMoneyRow(ctx, report, build, previous);
    case 'funding_none':
      return checkFundingNone(ctx, report, build);
    case 'finance_link':
      return checkFinanceLink(ctx, report, build);
    case 'entity_link':
      return checkEntityLink(ctx, report, build, allowed);
    case 'entity_platform':
      return checkEntityPlatform(ctx, report, build, files, allowed);
    case 'member_vote':
    case 'measure_label':
    case 'claim':
    case 'person_quote':
    case 'topic_line':
    case 'entity_topic_link':
    case 'person_document':
    case 'committee_assignment':
    case 'executive_action':
      // The record targets: the loop counts them and never checks them.
      return result(report, ctx, 'not_supported');
  }
}
