// PIPE-dispute-loop step 3 for the two topic targets the `money` bundle carries (D-586 item 2): an
// `entity_topic_link` is checked against its basis (the committee's name as filed, or its own
// statement re-grounded on its current page), and a `topic_line` through each committee it names.
// Neither can be fixed; their official value is null.
import { allowedHostsFor, hostAllowed } from '@citizenrun/shared/record';
import { tightKey } from '../extract/grounding.ts';
import type { RunContext } from '../lib/runner.ts';
import type { CheckResult, SourceCheck } from './check.ts';
import { readAllowedPage } from './pages.ts';
import { hostOf } from './records-types.ts';
import type { ReportExportRow, TopicsFile } from './records-types.ts';

export type TopicLinkRow = {
  entity_key: string;
  issue_id: string;
  status: string;
  basis: 'name' | 'own_statement' | 'connected_org_statement' | null;
  term: string | null;
  quote: string | null;
  quote_url: string | null;
};

export type TopicDisputeInput = {
  topicLinks: readonly TopicLinkRow[];
  nameAsFiled: (entityKey: string) => string | null;
  /** The entity keys the person's topic line names. */
  lineCommittees: (personKey: string, issueId: string) => readonly string[];
  /** `data/funding/topics/<issue id>.yaml`, parsed, by issue id. */
  topicsFiles: ReadonlyMap<string, TopicsFile>;
};

const ISSUE_ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** `<entity or person key>|<issue id>`, split on its last `|`; null for any other key. */
export function splitTopicKey(key: string): { head: string; issueId: string } | null {
  const bar = key.lastIndexOf('|');
  if (bar <= 0) {
    return null;
  }
  const head = key.slice(0, bar);
  const issueId = key.slice(bar + 1);
  return ISSUE_ID.test(issueId) ? { head, issueId } : null;
}

function listedLink(t: TopicDisputeInput, entityKey: string, issueId: string): TopicLinkRow | null {
  return (
    t.topicLinks.find(
      (l) => l.entity_key === entityKey && l.issue_id === issueId && l.status === 'listed',
    ) ?? null
  );
}

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** One listed link checked against its basis; `citedUrl` is read when it is on the quote's host. */
async function checkLink(
  ctx: RunContext,
  t: TopicDisputeInput,
  link: TopicLinkRow,
  citedUrl: string,
): Promise<SourceCheck> {
  if (link.basis === 'name') {
    if (link.term === null) {
      return 'not_supported';
    }
    const name = t.nameAsFiled(link.entity_key);
    const whole = new RegExp(`\\b${escape(link.term)}\\b`, 'i');
    return name !== null && whole.test(name) ? 'supported' : 'source_differs';
  }
  if (link.basis === null || link.quote === null || link.quote_url === null) {
    return 'not_supported';
  }
  const quoteHost = hostOf(link.quote_url);
  if (quoteHost === null) {
    return 'not_supported';
  }
  // The committee's own current page: the cited page when it is on that host, else the quote's URL.
  const url = hostOf(citedUrl) === quoteHost ? citedUrl : link.quote_url;
  const page = await readAllowedPage(ctx, url, [quoteHost]);
  if (page.kind !== 'ok') {
    return page.kind;
  }
  return tightKey(page.text).includes(tightKey(link.quote)) ? 'supported' : 'source_differs';
}

function combine(checks: readonly SourceCheck[]): SourceCheck {
  if (checks.length === 0) return 'not_supported';
  if (checks.includes('source_differs')) return 'source_differs';
  if (checks.every((check) => check === 'supported')) return 'supported';
  if (checks.includes('unreachable')) return 'unreachable';
  return 'not_supported';
}

/**
 * Checks one open report on a topic target. The host rule runs first: a cited link off the
 * target's hosts is `host_not_allowed` and nothing is fetched.
 */
export async function checkTopicReport(
  ctx: RunContext,
  report: ReportExportRow,
  t: TopicDisputeInput,
): Promise<CheckResult> {
  const result = (sourceCheck: SourceCheck): CheckResult => ({
    reportId: report.report_id,
    sourceCheck,
    officialValue: null,
    checkedAt: ctx.now.toISOString(),
  });
  const parts = splitTopicKey(report.target_key);
  if (
    parts === null ||
    (report.target_type !== 'entity_topic_link' && report.target_type !== 'topic_line')
  ) {
    return result('not_supported');
  }
  const entities =
    report.target_type === 'entity_topic_link'
      ? [parts.head]
      : t.lineCommittees(parts.head, parts.issueId);
  const links = entities.map((entity) => listedLink(t, entity, parts.issueId));
  const entityHosts = links.flatMap((link) => {
    const host = hostOf(link?.quote_url ?? null);
    return host === null ? [] : [host];
  });
  const allowed = allowedHostsFor(report.target_type, {
    bodyHosts: [],
    stateMoneyHosts: [],
    personSiteHosts: [],
    entityHosts,
  });
  if (!hostAllowed(report.source_url, allowed)) {
    return result('host_not_allowed');
  }
  const checks: SourceCheck[] = [];
  for (const link of links) {
    checks.push(link === null ? 'not_supported' : await checkLink(ctx, t, link, report.source_url));
  }
  if (report.target_type === 'entity_topic_link') {
    return result(checks[0] ?? 'not_supported');
  }
  return result(combine(checks));
}
