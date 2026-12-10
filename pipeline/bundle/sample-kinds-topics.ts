// The topic tables of the sample `money` folder (PIPE-sample-money-records step 5, from 15; D-581):
// the source run's topic queues read, and the owner's approvals stood in for, for the sample only.
// Every issue's list is approved on the source bundle's date with its queue closed; each kept
// committee the queue holds on a scan term in its own name as filed, that is no identity name and
// of a kind money_gate_10 allows, is listed by that name. Nothing else is placed on a list, and no
// quote, URL or change-log row is written for a stand-in. Pure but for the queue reads.
import { topicLinkKey } from '@citizenrun/shared/funding';
import type { KindManifest } from '@citizenrun/shared/kinds';
import { posix } from 'node:path';
import { BucketJsonError } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import type { MoneyRows } from '../money/bundle-rows.ts';
import { equalTreatmentAggregates } from '../money/reports.ts';
import { TopicQueueFileSchema, containsWords, listableKind } from '../money/topics.ts';
import type { BEntityTopicLink, BIssueMoneyList, TopicQueueFile } from '../money/topics.ts';
import { SampleError, byteOrder } from './sample-kinds-common.ts';

const REPORTS_ROOT = 'reports/funding/';

/** `<reports_path>queues/topics/<issue id>.json` of the source run, for every issue; a missing or unparseable one is refused. */
export async function readTopicQueues(
  store: DataBucket,
  manifest: KindManifest,
  issueIds: readonly string[],
): Promise<Map<string, TopicQueueFile>> {
  const reports = manifest.reports_path;
  if (reports === null) {
    throw new SampleError('sample.source_invalid', 'the manifest names no reports');
  }
  const out = new Map<string, TopicQueueFile>();
  for (const issueId of issueIds) {
    const key = posix.normalize(`${reports}queues/topics/${issueId}.json`);
    if (!key.startsWith(REPORTS_ROOT) || key.split('/').includes('..')) {
      throw new SampleError('sample.source_invalid', `the reports path leaves ${REPORTS_ROOT}`);
    }
    let queue: TopicQueueFile | null;
    try {
      queue = await store.getJson(key, TopicQueueFileSchema);
    } catch (error) {
      if (error instanceof BucketJsonError) {
        throw new SampleError(
          'sample.source_invalid',
          `the topic queue of ${issueId} fails its schema`,
        );
      }
      throw error;
    }
    if (queue === null) {
      throw new SampleError(
        'sample.source_invalid',
        `the topic queue of ${issueId} does not exist`,
      );
    }
    if (queue.issue_id !== issueId) {
      throw new SampleError(
        'sample.source_invalid',
        `the topic queue of ${issueId} names another issue`,
      );
    }
    out.set(issueId, queue);
  }
  return out;
}

/** The UTC date of the source bundle's `created_at`: the stand-ins' approval and review date. */
export function standInDateOf(manifest: Pick<KindManifest, 'created_at'>): string {
  return manifest.created_at.slice(0, 10);
}

/** The term a stand-in is listed by: the first of the block's terms, in its order, found in the name as filed. */
function nameTerm(
  matches: readonly { term: string; in: 'name' | 'connected_org' }[],
  nameAsFiled: string,
  scanTerms: readonly string[],
): string | null {
  const found = matches
    .filter((match) => match.in === 'name' && containsWords(nameAsFiled, match.term))
    .map((match) => match.term);
  if (found.length === 0) {
    return null;
  }
  const place = (term: string): number => {
    const at = scanTerms.indexOf(term);
    return at === -1 ? scanTerms.length : at;
  };
  return [...found].sort((a, b) => place(a) - place(b))[0] ?? null;
}

/** The stand-in rows of one issue's queue: kept, listable committees queued on a term in their own name. */
export function standInLinks(
  queue: TopicQueueFile,
  rows: Pick<MoneyRows, 'donor_entities'>,
  scanTerms: readonly string[],
  standInDate: string,
): BEntityTopicLink[] {
  const entities = new Map(rows.donor_entities.map((entity) => [entity.source_key, entity]));
  const out: BEntityTopicLink[] = [];
  for (const entry of queue.entries) {
    if (entry.reason !== 'new_hit' || entry.identity_name || entry.method !== 'term_scan') {
      continue;
    }
    const entity = entities.get(entry.entity_key);
    if (
      entity?.entity_type !== 'fec_committee' ||
      !listableKind({
        committeeType: entity.fec_committee_type,
        designation: entity.fec_designation,
        isPlatform: entity.is_platform === true,
      })
    ) {
      continue;
    }
    const term = nameTerm(entry.matches, entity.name_as_filed, scanTerms);
    if (term === null) {
      continue;
    }
    out.push({
      source_key: topicLinkKey({ entityKey: entity.source_key, issueId: queue.issue_id }),
      entity_key: entity.source_key,
      issue_id: queue.issue_id,
      basis: 'name',
      term,
      quote: null,
      quote_url: null,
      quote_read_on: null,
      saved_copy_sha256: null,
      connected_org_name: null,
      connected_org_source: null,
      status: 'listed',
      method: 'term_scan',
      reviewed_on: standInDate,
    });
  }
  return out;
}

/**
 * Step 5's topic stand-ins over the selected rows: the kept entities' own links with each issue's
 * stand-ins added, every list approved on `standInDate` with its queue closed, its listed count
 * and equal-treatment aggregate those of the sample, and the federal scope's topic lines live.
 */
export function applyTopicStandIns(
  rows: MoneyRows,
  queues: ReadonlyMap<string, TopicQueueFile>,
  opts: { standInDate: string; partyOf: (personKey: string) => string | null },
): MoneyRows {
  const links = new Map(rows.entity_topic_links.map((link) => [link.source_key, link]));
  const termsOf = new Map(rows.issue_money_lists.map((list) => [list.issue_id, list.scan_terms]));
  for (const [issueId, queue] of queues) {
    for (const link of standInLinks(queue, rows, termsOf.get(issueId) ?? [], opts.standInDate)) {
      if (!links.has(link.source_key)) {
        links.set(link.source_key, link);
      }
    }
  }
  const allLinks = [...links.values()].sort((a, b) => byteOrder(a.source_key, b.source_key));
  const listed = (issueId: string) =>
    allLinks.filter((link) => link.issue_id === issueId && link.status === 'listed').length;
  const lists: BIssueMoneyList[] = rows.issue_money_lists.map((list) => ({
    ...list,
    approved_on: opts.standInDate,
    queued_count: 0,
    listed_count: listed(list.issue_id),
  }));
  const aggregates = equalTreatmentAggregates({
    lists,
    links: allLinks,
    entities: rows.donor_entities,
    receipts: rows.money_receipts,
    financeLinks: rows.finance_filer_links,
    personCycles: rows.money_person_cycles,
    partyOf: opts.partyOf,
    asOf: opts.standInDate,
  });
  return {
    ...rows,
    entity_topic_links: allLinks,
    issue_money_lists: lists.map((list) => ({
      ...list,
      equal_treatment: aggregates.get(list.issue_id) ?? null,
    })),
    money_scopes: rows.money_scopes.map((scope) =>
      scope.scope === 'federal' ? { ...scope, topic_lines_live: true } : scope,
    ),
  };
}

/** The checks the sample's own run gives in place of the source's (PIPE-sample-money-records step 6). */
export const OWN_TOPIC_CHECKS = [
  'money_gate_10',
  'money_gate_11',
  'topic_lines_queue_open',
  'topic_references',
] as const;

/**
 * The source's checks with the four topic entries replaced by this run's results, in place; an
 * entry the source lacks is added after the rest, in OWN_TOPIC_CHECKS order.
 */
export function sampleChecks(
  source: KindManifest['checks'],
  own: readonly { name: string; passed: boolean; detail: string }[],
): KindManifest['checks'] {
  const mine = new Map<string, { name: string; passed: boolean; detail: string }>();
  for (const name of OWN_TOPIC_CHECKS) {
    const result = own.find((check) => check.name === name);
    if (result === undefined) {
      throw new SampleError('sample.gate_failed', `${name} was not run`);
    }
    mine.set(name, { name, passed: result.passed, detail: result.detail });
  }
  const out = source.map((check) => mine.get(check.name) ?? { ...check });
  for (const name of OWN_TOPIC_CHECKS) {
    if (!source.some((check) => check.name === name)) {
      const result = mine.get(name);
      if (result !== undefined) {
        out.push(result);
      }
    }
  }
  return out;
}
