import type { Db, Tx } from '@citizenrun/db';
import { activeHoldsFor } from '@citizenrun/db/records';
import type { MoneyMethod, TopicMoneyList } from '@citizenrun/shared';
import { basisLine, basisOf } from '@citizenrun/shared/funding';
import type { TopicPlacementBasis } from '@citizenrun/shared/funding';
import { EqualTreatmentSchema } from '@citizenrun/shared/kinds';
import { itemUrl } from '@citizenrun/shared/record';
import type { RenderedLine } from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { z } from 'zod';
import { decodeCursor, encodeCursor } from '../../lib/cursor.ts';
import { topicListsPublished } from '../records/context.ts';
import type { FundingReadContext } from './rows.ts';

// The topic lists (E-FND-05, E-FND-03's topics, E-FND-04's topics): served only while they are
// published, together with the topic lines, every topic at once (PC12C-42, INV-78). A placement
// is a committee's `listed` row of entity_topic_links; one with an active `withdraw` override is
// left out, and one with an active hold is marked and still listed with its basis (INV-74).

const FEDERAL = 'federal';
const PLACEMENT = 'entity_topic_link';

/** The cursor of E-FND-05: the FEC id of the last committee sent. */
const TopicListCursorSchema = z.object({ f: z.string().regex(/^C\d{8}$/) });

/** True when the placement row `t` has no active `withdraw` override. */
// index: record_overrides_one_target
const NOT_WITHDRAWN: SQL = sql`not exists (
  select 1 from record_overrides o
  where o.status = 'active' and o.target_type = ${PLACEMENT}
    and o.target_key = t.source_key and o.value->>'action' = 'withdraw')`;

/** The issue `i`'s neutral topic name, equal on every family of the issue (`issue_topic_name`). */
// index: issue_families_sort_key (issue prefix)
const TOPIC_NAME: SQL = sql`(select f.issue_topic_name from issue_families f
  where f.issue_id = i.id
  order by f.retired_at is not null, f.sort limit 1)`;

type PlacementDbRow = {
  key: string;
  issue_id: string;
  status: string;
  basis: string | null;
  term: string | null;
  quote: string | null;
  quote_url: string | null;
  quote_read_on: string | null;
  connected_org_name: string | null;
  reviewed_on: string | null;
};

/** A placement as a list or a committee page sends it. */
type ShownPlacement = {
  key: string;
  basis: TopicPlacementBasis;
  line: RenderedLine;
  reviewedOn: string;
  underReview: boolean;
};

/** The shown placements of rows already read, held ones marked; a row whose basis is broken is skipped. */
async function shownPlacements(
  tx: Db | Tx,
  ctx: FundingReadContext,
  rows: readonly PlacementDbRow[],
): Promise<Map<string, ShownPlacement>> {
  const holds = await activeHoldsFor(
    tx,
    rows.map((row) => ({ targetType: PLACEMENT, targetKey: row.key })),
  );
  const held = new Set(holds.map((hold) => hold.targetKey));
  const shown = new Map<string, ShownPlacement>();
  for (const row of rows) {
    let basis: TopicPlacementBasis | null;
    try {
      basis = basisOf({
        status: row.status,
        basis: row.basis,
        term: row.term,
        quote: row.quote,
        quoteUrl: row.quote_url,
        quoteReadOn: row.quote_read_on,
        connectedOrgName: row.connected_org_name,
      });
    } catch {
      basis = null;
    }
    if (basis === null || row.reviewed_on === null) {
      ctx.log.warn('funding.topic_placement_broken', { key: row.key });
      continue;
    }
    shown.set(row.key, {
      key: row.key,
      basis,
      line: basisLine(basis),
      reviewedOn: row.reviewed_on,
      underReview: held.has(row.key),
    });
  }
  return shown;
}

const PLACEMENT_COLUMNS = sql`t.source_key as key, t.issue_id, t.status, t.basis, t.term, t.quote,
  t.quote_url, t.quote_read_on::text as quote_read_on, t.connected_org_name,
  t.reviewed_on::text as reviewed_on`;

/** True when the committee is listed on a topic: a `listed` placement with no withdrawal (L-39). */
export async function listedOnATopic(tx: Db | Tx, entityId: string): Promise<boolean> {
  // index: entity_topic_links_entity_issue_key (entity prefix)
  const [row] = await tx.execute<{ listed: boolean }>(
    sql`select exists (
          select 1 from entity_topic_links t
          where t.entity_id = ${entityId}::uuid and t.status = 'listed' and ${NOT_WITHDRAWN}
        ) as listed`,
    'objects',
  );
  return row?.listed === true;
}

/**
 * E-FND-03 `topics`: the committee's shown placements in `issues.sort`, each with its basis line;
 * `[]` while the lists are not published.
 */
export async function committeeTopics(
  tx: Db | Tx,
  ctx: FundingReadContext,
  entity: { id: string; fecId: string },
): Promise<
  Array<{
    issueId: string;
    topicName: string;
    basis: TopicPlacementBasis['basis'];
    line: RenderedLine;
    underReview: boolean;
    itemUrl: string;
    reportTarget: { targetType: 'entity_topic_link'; targetKey: string };
  }>
> {
  if (!topicListsPublished(ctx)) {
    return [];
  }
  // index: entity_topic_links_entity_issue_key (entity prefix), issues_pkey
  const rows = await tx.execute<PlacementDbRow & { topic_name: string | null }>(
    sql`select ${PLACEMENT_COLUMNS}, ${TOPIC_NAME} as topic_name
        from entity_topic_links t
        join issues i on i.id = t.issue_id
        where t.entity_id = ${entity.id}::uuid and t.status = 'listed' and ${NOT_WITHDRAWN}
        order by i.sort`,
    'objects',
  );
  const shown = await shownPlacements(tx, ctx, rows);
  return rows.flatMap((row) => {
    const placement = shown.get(row.key);
    if (placement === undefined || row.topic_name === null) {
      return [];
    }
    return [
      {
        issueId: row.issue_id,
        topicName: row.topic_name,
        basis: placement.basis.basis,
        line: placement.line,
        underReview: placement.underReview,
        itemUrl: itemUrl({
          targetType: PLACEMENT,
          targetKey: row.key,
          personSlug: null,
          committeeFecId: entity.fecId,
          issueId: row.issue_id,
        }),
        reportTarget: { targetType: PLACEMENT, targetKey: row.key },
      },
    ];
  });
}

type MoneyListDbRow = {
  issue_id: string;
  topic_name: string | null;
  subject: string;
  scan_terms: string[];
  exclusions: string[];
  queued_count: number;
  listed_count: number;
  rejected_count: number;
  equal_treatment: unknown;
};

const MONEY_LIST_COLUMNS = sql`l.issue_id, ${TOPIC_NAME} as topic_name, l.subject,
  l.scan_terms, l.exclusions, l.queued_count, l.listed_count, l.rejected_count, l.equal_treatment`;

/** The published aggregates per topic; a list with none stored counts its listed committees only. */
function equalTreatmentOf(
  row: MoneyListDbRow,
  ctx: FundingReadContext,
): NonNullable<MoneyMethod['topics']>[number]['equalTreatment'] {
  if (row.equal_treatment === null) {
    return { committeesListed: row.listed_count, peopleNamedByParty: [] };
  }
  const parsed = EqualTreatmentSchema.safeParse(row.equal_treatment);
  if (!parsed.success) {
    ctx.log.warn('funding.equal_treatment_broken', { issueId: row.issue_id });
    return { committeesListed: row.listed_count, peopleNamedByParty: [] };
  }
  const byKey = Object.entries(parsed.data.people_named).sort(([a], [b]) =>
    Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8')),
  );
  return {
    committeesListed: parsed.data.committees_listed,
    peopleNamedByParty: byKey.map(([party, count]) => ({ party, count })),
  };
}

/**
 * E-FND-04 `topics`: every issue's subject, scan terms, exclusions, queue counts and
 * equal-treatment aggregates per topic, in `issues.sort`; null while the lists are not published.
 * No per-committee figure by recipients' party exists anywhere.
 */
export async function methodTopics(
  tx: Db | Tx,
  ctx: FundingReadContext,
): Promise<MoneyMethod['topics']> {
  if (!topicListsPublished(ctx)) {
    return null;
  }
  // index: issue_money_lists_issue_key, issues_pkey; the few lists are read whole
  const rows = await tx.execute<MoneyListDbRow>(
    sql`select ${MONEY_LIST_COLUMNS}
        from issue_money_lists l
        join issues i on i.id = l.issue_id
        order by i.sort`,
    'objects',
  );
  return rows.flatMap((row) => {
    if (row.topic_name === null) {
      ctx.log.warn('funding.topic_name_missing', { issueId: row.issue_id });
      return [];
    }
    return [
      {
        issueId: row.issue_id,
        topicName: row.topic_name,
        subject: row.subject,
        scanTerms: row.scan_terms,
        exclusions: row.exclusions,
        queued: row.queued_count,
        listed: row.listed_count,
        rejected: row.rejected_count,
        equalTreatment: equalTreatmentOf(row, ctx),
      },
    ];
  });
}

/**
 * E-FND-05: one topic's list of committees, the `listed` placements of committees with an FEC id
 * in FEC id order, or `not_found` (an unknown issue, the lists not published, or no list row).
 */
export async function buildTopicMoneyList(
  tx: Db | Tx,
  ctx: FundingReadContext,
  input: { issueId: string; cursor: string | null; limit: number },
): Promise<TopicMoneyList | 'not_found'> {
  const after = input.cursor === null ? null : decodeCursor(TopicListCursorSchema, input.cursor).f;
  if (!topicListsPublished(ctx)) {
    return 'not_found';
  }
  // index: issues_pkey, issue_money_lists_issue_key
  const [list] = await tx.execute<MoneyListDbRow>(
    sql`select ${MONEY_LIST_COLUMNS}
        from issues i
        join issue_money_lists l on l.issue_id = i.id
        where i.id = ${input.issueId}`,
    'objects',
  );
  if (list === undefined || list.topic_name === null) {
    return 'not_found';
  }
  // Only `listed` rows are read: the bundle carries `listed` and `withdrawn` rows, and a queued or
  // rejected committee is never shown.
  // index: entity_topic_links_issue, donor_entities_pkey
  const rows = await tx.execute<
    PlacementDbRow & { entity_key: string; fec_id: string; name: string }
  >(
    sql`select ${PLACEMENT_COLUMNS}, e.source_key as entity_key, e.fec_committee_id as fec_id,
               coalesce(e.display_name, e.name_as_filed) as name
        from entity_topic_links t
        join donor_entities e on e.id = t.entity_id
        where t.issue_id = ${input.issueId} and t.status = 'listed'
          and e.fec_committee_id is not null and e.retired_at is null
          and ${NOT_WITHDRAWN}
          ${after === null ? sql`` : sql`and e.fec_committee_id > ${after}`}
        order by e.fec_committee_id
        limit ${input.limit + 1}`,
    'objects',
  );
  const page = rows.slice(0, input.limit);
  const shown = await shownPlacements(tx, ctx, page);
  const items: TopicMoneyList['items'] = page.flatMap((row) => {
    const placement = shown.get(row.key);
    if (placement === undefined) {
      return [];
    }
    return [
      {
        key: row.entity_key,
        fecId: row.fec_id,
        name: row.name,
        basis: placement.basis.basis,
        line: placement.line,
        reviewedOn: placement.reviewedOn,
        underReview: placement.underReview,
        itemUrl: itemUrl({
          targetType: PLACEMENT,
          targetKey: row.key,
          personSlug: null,
          committeeFecId: row.fec_id,
          issueId: row.issue_id,
        }),
        reportTarget: { targetType: PLACEMENT, targetKey: row.key },
      },
    ];
  });
  const last = page.at(-1);
  return {
    issueId: list.issue_id,
    topicName: list.topic_name,
    subject: list.subject,
    scanTerms: list.scan_terms,
    exclusions: list.exclusions,
    counts: {
      queued: list.queued_count,
      listed: list.listed_count,
      rejected: list.rejected_count,
    },
    live: ctx.moneyScopes.get(FEDERAL)?.topicLinesLive ?? false,
    items,
    nextCursor:
      rows.length > input.limit && last !== undefined
        ? encodeCursor(TopicListCursorSchema, { f: last.fec_id })
        : null,
  };
}
