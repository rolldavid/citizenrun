// PIPE-dispute-loop steps 2 and 3 for the record targets: the host rule of L-record-source-hosts
// first (nothing off the list is requested, INV-88), then one read of the cited page and a check
// against it. A `person_quote` report's page is also queued as an `own_words` entry. No report id,
// target key, cited link or page text is logged.
import { ownWordsFixedBlock } from '@citizenrun/ai';
import { IsoInstantSchema } from '@citizenrun/shared';
import {
  allowedHostsFor,
  hostAllowed,
  normaliseSourceUrl,
  parseClaimKey,
  parseMemberVoteKey,
} from '@citizenrun/shared/record';
import type { HostPattern } from '@citizenrun/shared/record';
import { z } from 'zod';
import { storeText } from '../crawlers/text-store.ts';
import { tightKey } from '../extract/grounding.ts';
import { loadIssues } from '../lib/data-files.ts';
import { loadRecordsFiles } from '../lib/data-files-records.ts';
import { dataDir, repoRoot } from '../lib/paths.ts';
import type { RunContext } from '../lib/runner.ts';
import {
  labelFindingsKey,
  mergeLabelsQueue,
  orderLabelsQueue,
  ownWordsEntries,
  readLabelQueue,
  writeLabelQueue,
} from '../records/label-queue.ts';
import { pageNamesMeasure } from './identifiers.ts';
import { readAllowedPage } from './pages.ts';
import type { PageRead } from './pages.ts';
import { hostOf } from './records-types.ts';
import type {
  BodyRow,
  MeasureRow,
  MemberVoteRow,
  QuoteRow,
  ReportExportRow,
  RollCallRow,
} from './records-types.ts';
import { readOfficialOption, senateXmlTwin } from './vote-pages.ts';
import type { OfficialOption } from './vote-pages.ts';

export type RecordSourceCheck =
  'supported' | 'source_differs' | 'not_supported' | 'host_not_allowed' | 'unreachable';

export type RecordCheckResult = {
  reportId: string;
  sourceCheck: RecordSourceCheck;
  officialValue: { option: MemberVoteRow['option'] } | null;
  via: OfficialOption['via'];
  goneQuoteKey: string | null;
  checkedAt: string;
};

const OPTIONS = ['yes', 'no', 'present', 'abstain', 'absent', 'excused', 'not_voting'] as const;

export const RecordCheckResultSchema = z.strictObject({
  reportId: z.uuid(),
  sourceCheck: z.enum([
    'supported',
    'source_differs',
    'not_supported',
    'host_not_allowed',
    'unreachable',
  ]),
  officialValue: z.strictObject({ option: z.enum(OPTIONS) }).nullable(),
  via: z.enum(['clerk_xml', 'senate_xml', 'text']).nullable(),
  goneQuoteKey: z.string().min(1).max(600).nullable(),
  checkedAt: IsoInstantSchema,
});

export type RecordsCheckContext = {
  bodies: ReadonlyMap<string, BodyRow>;
  rollCalls: ReadonlyMap<string, RollCallRow>;
  measures: ReadonlyMap<string, MeasureRow>;
  rollCallsByMeasure: ReadonlyMap<string, readonly RollCallRow[]>;
  quotes: ReadonlyMap<string, QuoteRow>;
  /** The last published bundle's rows (what the reporter saw); the build's when none. */
  publishedVotes: ReadonlyMap<string, MemberVoteRow>;
  personSiteHosts: (personKey: string) => readonly string[];
  lastNameOf: (personKey: string) => string | null;
  /** The Senate's `lis_member_id` to bioguide id, to read a Senate vote file; none read when absent. */
  bioguideByLis?: ReadonlyMap<string, string>;
};

const NO_HOSTS = { bodyHosts: [], stateMoneyHosts: [], personSiteHosts: [], entityHosts: [] };

function bodyHosts(c: RecordsCheckContext, bodyKeys: Iterable<string | null>): HostPattern[] {
  const hosts: HostPattern[] = [];
  for (const key of bodyKeys) {
    const body = key === null ? undefined : c.bodies.get(key);
    if (body !== undefined) hosts.push(...body.official_hosts);
  }
  return hosts;
}

/** The labels queue gains the cited page as an `own_words` entry, as every queue writer does it. */
async function enqueueCitedPage(ctx: RunContext, pageUrl: string, text: string): Promise<void> {
  if (ctx.bucket.dryRun) {
    return;
  }
  const textSha256 = await storeText(ctx.bucket, text);
  const issues = [...(await loadIssues(dataDir()))].sort((a, b) => a.sort - b.sort);
  const fixedBlockChars = ownWordsFixedBlock(
    issues.map((issue) => ({ id: issue.id, name: issue.name })),
  ).length;
  const added = ownWordsEntries(
    [{ pageUrl, textSha256, textChars: text.length }],
    fixedBlockChars,
    ctx.now,
  );
  const done = (await ctx.bucket.head(labelFindingsKey(textSha256, 'W'))) !== null;
  const existing = await readLabelQueue(ctx.bucket);
  const merged = mergeLabelsQueue(
    existing,
    added,
    (sha, pass) => done && sha === textSha256 && pass === 'W',
    new Set(),
  );
  const bodySort = new Map(
    (loadRecordsFiles(repoRoot()).bodies ?? []).map((body) => [body.key, body.sort]),
  );
  await writeLabelQueue(ctx.bucket, orderLabelsQueue(merged, bodySort));
}

/**
 * Checks one open report on a record target. A target with no row in the build or the last
 * published bundle is `not_supported` with no fetch; a cited link off the target's hosts is
 * `host_not_allowed` with no fetch; a page that does not answer is `unreachable`.
 */
export async function checkRecordReport(
  ctx: RunContext,
  report: ReportExportRow,
  c: RecordsCheckContext,
): Promise<RecordCheckResult> {
  const result = (
    sourceCheck: RecordSourceCheck,
    extra: Partial<Pick<RecordCheckResult, 'officialValue' | 'via' | 'goneQuoteKey'>> = {},
  ): RecordCheckResult => ({
    reportId: report.report_id,
    sourceCheck,
    officialValue: extra.officialValue ?? null,
    via: extra.via ?? null,
    goneQuoteKey: extra.goneQuoteKey ?? null,
    checkedAt: ctx.now.toISOString(),
  });
  const unread = (page: PageRead) => result(page.kind === 'ok' ? 'not_supported' : page.kind);

  switch (report.target_type) {
    case 'member_vote': {
      const parts = parseMemberVoteKey(report.target_key);
      const vote = c.publishedVotes.get(report.target_key);
      const rollCall = parts === null ? undefined : c.rollCalls.get(parts.rollCallKey);
      const measure = rollCall === undefined ? undefined : c.measures.get(rollCall.measure_key);
      if (parts === null || vote === undefined || rollCall === undefined || measure === undefined) {
        return result('not_supported');
      }
      const allowed = allowedHostsFor('member_vote', {
        ...NO_HOSTS,
        bodyHosts: bodyHosts(c, [rollCall.body_key]),
      });
      if (!hostAllowed(report.source_url, allowed)) {
        return result('host_not_allowed');
      }
      // A Senate vote page is read through its XML twin on the same host and path.
      const page = await readAllowedPage(
        ctx,
        senateXmlTwin(report.source_url) ?? report.source_url,
        allowed,
      );
      if (page.kind !== 'ok') {
        return unread(page);
      }
      const official = readOfficialOption(
        page,
        rollCall,
        measure,
        parts.personKey,
        c.lastNameOf(parts.personKey),
        c.bioguideByLis,
      );
      if (official.option === null) {
        return result('not_supported');
      }
      return result(official.option === vote.option ? 'supported' : 'source_differs', {
        officialValue: { option: official.option },
        via: official.via,
      });
    }
    case 'measure_label': {
      const measure = c.measures.get(report.target_key);
      if (measure === undefined) {
        return result('not_supported');
      }
      const voted = (c.rollCallsByMeasure.get(measure.source_key) ?? []).map((r) => r.body_key);
      const allowed = allowedHostsFor('measure_label', {
        ...NO_HOSTS,
        bodyHosts: bodyHosts(c, [measure.body_key, ...voted]),
      });
      const page = await readAllowedPage(ctx, report.source_url, allowed);
      if (page.kind !== 'ok') {
        return unread(page);
      }
      return result(pageNamesMeasure(page.text, measure) ? 'supported' : 'not_supported');
    }
    case 'claim': {
      const parts = parseClaimKey(report.target_key);
      const body = parts === null ? undefined : c.bodies.get(parts.bodyKey);
      if (body === undefined) {
        return result('not_supported');
      }
      const allowed = allowedHostsFor('claim', { ...NO_HOSTS, bodyHosts: body.official_hosts });
      if (!hostAllowed(report.source_url, allowed)) {
        return result('host_not_allowed');
      }
      // D-586 item 7: a claim report is checked only against the measure it names.
      const measure = report.measure_key === null ? undefined : c.measures.get(report.measure_key);
      if (measure === undefined) {
        return result('not_supported');
      }
      const page = await readAllowedPage(ctx, report.source_url, allowed);
      if (page.kind !== 'ok') {
        return unread(page);
      }
      return result(pageNamesMeasure(page.text, measure) ? 'supported' : 'not_supported');
    }
    case 'person_quote': {
      const quote = c.quotes.get(report.target_key);
      if (quote === undefined) {
        return result('not_supported');
      }
      const own = hostOf(quote.source_url);
      const allowed = allowedHostsFor('person_quote', {
        ...NO_HOSTS,
        personSiteHosts: [...(own === null ? [] : [own]), ...c.personSiteHosts(quote.person_key)],
      });
      const page = await readAllowedPage(ctx, report.source_url, allowed);
      if (page.kind !== 'ok') {
        return unread(page);
      }
      // D-726: the cited page is queued whatever the report's reason, carrying nothing about the person.
      await enqueueCitedPage(ctx, report.source_url, page.text);
      if (tightKey(page.text).includes(tightKey(quote.quote))) {
        return result('supported');
      }
      const cited = normaliseSourceUrl(report.source_url);
      if (cited !== null && cited === normaliseSourceUrl(quote.source_url)) {
        return result('source_differs', { goneQuoteKey: quote.source_key });
      }
      return result('not_supported');
    }
    case 'money_row':
    case 'topic_line':
    case 'funding_none':
    case 'entity_topic_link':
    case 'entity_link':
    case 'entity_platform':
    case 'finance_link':
      // The money bundle's targets: never checked here.
      return result('not_supported');
    case 'person_document':
    case 'committee_assignment':
    case 'executive_action':
      // A document's, a committee seat's or an executive act's report waits for the owner's
      // review: no check reads its page yet.
      return result('not_supported');
  }
}
