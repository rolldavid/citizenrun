import type { Db, Tx } from '@citizenrun/db';
import {
  executiveByIssue,
  lensIssues,
  officeRelevance,
  sponsoredByIssue,
  viewerIssuePicks,
} from '@citizenrun/db/records';
import type { ExecutiveIssueRow, SponsoredMeasureRow } from '@citizenrun/db/records';
import { displayPersonName, ExecutiveActionRowSchema } from '@citizenrun/shared';
import type { IssueLensLine, PersonIssueLens } from '@citizenrun/shared';
import { line, recordShownForScope, topicOrder } from '@citizenrun/shared/record';
import type { RecordContext } from '@citizenrun/shared/record';
import type { Deps } from '../../deps.ts';
import { executiveHoldsOf, executiveLine, executiveReportTarget } from './executive-actions.ts';
import { buildPersonRecord } from './person-record.ts';
import { NOT_LIVE_LINE } from './topic-lines.ts';
import type { TopicLineContext } from './topic-lines.ts';

// The issue lens of a person (E-REC-15, `GET /v1/people/:id/issues`): per chosen issue the office's
// relevance, the votes and family lines exactly as the Record section (E-REC-01) computes them, the
// measures the person sponsored, the current statement, the executive actions and the money topic
// line. The votes, family lines, statement and money line are E-REC-01's own, read from its builder,
// so no second implementation exists. Issues come in `topicOrder`, never by a count, a money value
// or a score (12c 4.4, 13.2). Writes nothing; never cached (INV-87).

type Sponsored = IssueLensLine['sponsored']['latest'][number];
type Executive = IssueLensLine['executive']['latest'][number];
type Relevance = IssueLensLine['officeRelevance'][number]['relevance'];

export type PersonIssueLensInput = {
  id: string;
  viewerId: string | null;
  /** The issues asked for, ids of the reference list; null for the viewer's picks or all. */
  issueIds: readonly string[] | null;
  now: Date;
};

/** The scopes whose record shows (`records_on` and the scope's `lists` on), sorted. */
function shownScopes(ctx: RecordContext): string[] {
  return [...ctx.scopeRules.keys()].filter((scope) => recordShownForScope(ctx, scope)).sort();
}

function isRelevance(value: number): value is Relevance {
  return value === 1 || value === 2 || value === 3;
}

/** A sponsored row as served; a method or status the label shape forbids here is left out. */
function sponsoredOf(row: SponsoredMeasureRow): Sponsored | null {
  if (row.method !== 'two_pass' && row.method !== 'tag_only') {
    return null;
  }
  if (row.status !== 'tagged' && row.status !== 'audited') {
    return null;
  }
  return {
    measureKey: row.measureKey,
    slug: row.slug,
    identifier: row.identifier,
    title: row.title,
    introducedOn: row.introducedOn,
    quote: row.quote,
    method: row.method,
    status: row.status,
  };
}

/**
 * An executive row as served, the same fields E-REC-12 sends; a stored value outside the
 * vocabularies (which the table's checks forbid) leaves the row out. A held act is sent with the
 * under-review line, as E-REC-12 sends it.
 */
function executiveOf(row: ExecutiveIssueRow, held: boolean): Executive | null {
  const { action } = row;
  const person =
    action.personId !== null && action.personName !== null && action.holderBasis !== null
      ? { id: action.personId, name: displayPersonName(action.personName) }
      : null;
  const parsed = ExecutiveActionRowSchema.omit({ line: true }).safeParse({
    underReview: held,
    reportTarget: executiveReportTarget(action.sourceKey),
    key: action.sourceKey,
    kind: action.kind,
    scope: action.scope,
    office: { id: action.officeId, title: action.officeTitle },
    person,
    holderBasis: person === null ? null : action.holderBasis,
    holderConflict: action.holderConflict,
    date: action.actionDate,
    actionText: action.actionText,
    identifier: action.identifier,
    title: action.title,
    number: action.number,
    agreementModel: action.agreementModel,
    measure: action.measure,
    links: action.links,
    checkedAt: action.checkedAt.toISOString(),
  });
  if (!parsed.success) {
    return null;
  }
  const served = parsed.data;
  return {
    action: {
      ...served,
      line: held
        ? line('record.under_review', {})
        : executiveLine({
            kind: served.kind,
            identifier: served.identifier,
            title: served.title,
            number: served.number,
            agreementModel: served.agreementModel,
            actionText: served.actionText,
            date: served.date,
          }),
    },
    via: row.via,
    quote: row.quote,
  };
}

/**
 * E-REC-15: the person's record on each chosen issue, or `not_found` exactly when E-REC-01 is
 * (unknown, roster-only, `records_on` off, the scope's lists rule off, or no record scope). The
 * issues: `issueIds` when given, else the viewer's picks, else every issue; in `topicOrder`.
 */
export async function buildPersonIssueLens(
  tx: Db | Tx,
  deps: Deps,
  ctx: TopicLineContext,
  input: PersonIssueLensInput,
): Promise<PersonIssueLens | 'not_found'> {
  // Steps 1 and 3 of E-REC-01 through its own builder; the viewer's picks are read here, once.
  const record = await buildPersonRecord(tx, deps, ctx, {
    id: input.id,
    viewerId: null,
    now: input.now,
  });
  if (record === 'not_found') {
    return 'not_found';
  }
  const personId = record.personId;
  const issues = await lensIssues(tx);
  const issueById = new Map(issues.map((issue) => [issue.id, issue]));
  const sorts = new Map(issues.map((issue) => [issue.id, issue.sort]));
  const picks = await viewerIssuePicks(tx, input.viewerId);
  const viewerPicks = picks.length === 0 ? null : picks;
  const asked =
    input.issueIds ??
    (viewerPicks === null ? issues.map((issue) => issue.id) : picks.map((pick) => pick.issueId));
  const order = topicOrder(
    asked.filter((issueId) => issueById.has(issueId)),
    viewerPicks,
    sorts,
  );

  const relevance = await officeRelevance(tx, personId, order);
  // An earlier office gives votes only: sponsored measures are read in the current bodies.
  const sponsored = await sponsoredByIssue(
    tx,
    personId,
    order,
    record.bodies.filter((body) => body.relation === 'current').map((body) => body.bodyKey),
  );
  // No executive block in the Record, no act here.
  const executive = await executiveByIssue(
    tx,
    personId,
    order,
    record.executive === null ? [] : shownScopes(ctx),
  );
  const holds = await executiveHoldsOf(
    tx,
    [...executive.values()].flatMap((entry) => entry.latest.map((row) => row.action.sourceKey)),
  );

  const topics = new Map(record.topics.map((topic) => [topic.issueId, topic]));
  // An earlier office's votes are never in the count, so its body gives none to send.
  const anyDirected = record.bodies.some(
    (body) => body.relation === 'current' && body.stage === 'directed',
  );
  const lines: IssueLensLine[] = order.map((issueId) => {
    const topic = topics.get(issueId);
    const listed = topic?.listedCount ?? 0;
    const familyLines = topic?.families ?? [];
    const sponsoredLine = sponsored.get(issueId);
    const executiveLine = executive.get(issueId);
    return {
      issueId,
      topicName: topic?.topicName ?? issueById.get(issueId)?.topicName ?? '',
      officeRelevance: relevance.flatMap((row) =>
        row.issueId === issueId && isRelevance(row.relevance)
          ? [{ officeId: row.officeId, relevance: row.relevance }]
          : [],
      ),
      votes: {
        listed,
        larger: topic?.largerCount ?? 0,
        counted: anyDirected
          ? familyLines
              .filter((claim) => claim.kind === 'votes')
              .reduce((sum, claim) => sum + claim.mCounted, 0)
          : null,
        familyLines,
        votesHref: listed >= 1 && topic !== undefined ? topic.votesHref : null,
      },
      sponsored: {
        count: sponsoredLine?.count ?? 0,
        latest: (sponsoredLine?.latest ?? []).flatMap((row) => {
          const out = sponsoredOf(row);
          return out === null ? [] : [out];
        }),
      },
      statement: topic?.ownWords ?? null,
      executive: {
        count: executiveLine?.count ?? 0,
        latest: (executiveLine?.latest ?? []).flatMap((row) => {
          if (holds.withdrawn.has(row.action.sourceKey)) {
            return [];
          }
          const out = executiveOf(row, holds.held.has(row.action.sourceKey));
          return out === null ? [] : [out];
        }),
      },
      moneyLine: topic?.moneyLine ?? NOT_LIVE_LINE,
    };
  });
  return { personId, issues: lines };
}
