import type { Db, Tx } from '@citizenrun/db';
import { issueFamilies, personLabelledVotes } from '@citizenrun/db/records';
import type { FamilyRow, PriorMembershipRow, RecordBodyRow } from '@citizenrun/db/records';
import type {
  FamilyClaim,
  PersonQuote,
  PersonRecord,
  PersonReply,
  RecordBodyView,
  RecordTopic,
  RenderedLine,
} from '@citizenrun/shared';
import { PartyTallySchema } from '@citizenrun/shared/kinds';
import {
  bodyStageShown,
  compositionLines,
  familyLines,
  line,
  recordShownForScope,
  replyShown,
  sideRule,
  summaryLines,
  topicLineKey,
  topicOrder,
} from '@citizenrun/shared/record';
import type { FamilyLinesInput, ViewerPicks } from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { flagsOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';
import { loadShownClaims } from './claims.ts';
import type { ShownClaim } from './claims.ts';
import { personExecutiveBlock } from './executive-actions.ts';
import { currentQuotes } from './quotes.ts';
import {
  memberCoverageOf,
  ownScopeOf,
  ownWordsInSection,
  resolveRecordSection,
} from './section-gate.ts';
import type { RecordSection } from './section-gate.ts';
import { NOT_LIVE_LINE, topicLinesFor } from './topic-lines.ts';
import type { TopicLineContext } from './topic-lines.ts';
import { chooseRows, familyIndex } from './votes.ts';
import type { ShownRow } from './votes.ts';

// A person's Record section (E-REC-01): the bodies shown, the topics in the viewer's order, each
// family's lines recomputed from its evidence minus the holds and overrides in force (INV-71), the
// summary and composition of a directed body, own words, the reply and every topic's money line.
// Writes nothing; a fixed number of statements whatever the number of topics, rows and claims.

/** A body shown for the person; `prior` is the ended membership of an earlier-office body. */
type BodyShown = {
  body: RecordBodyRow;
  stage: 'listed' | 'directed';
  prior: PriorMembershipRow | null;
};

type IssueRows = {
  rows: ShownRow[];
  listedCount: number;
  largerCount: number;
  bodyIds: Set<string>;
};

/** The stored composition of a body (12a `record_bodies.composition`). */
const StoredCompositionSchema = z.object({
  since_year: z.number().int(),
  measures_counted: z.number().int().min(0),
  r_for_d_against: z.number().int().min(0),
  d_for_r_against: z.number().int().min(0),
  both_majorities: z.number().int().min(0),
  procedural_only: z.number().int().min(0),
});

const PartyTalliesSchema = z.array(PartyTallySchema);

type HeldMeasureDbRow = { body_id: string; measure_id: string; party_tallies: unknown };
type ReplyDbRow = { issue_id: string; body: string; updated_at: Date | string };

/** The UTC year of a `YYYY-MM-DD` date. */
function yearOf(date: string): number {
  return Number(date.slice(0, 4));
}

/** The rows of each issue: what is listed, the larger bills and the bodies with rows. */
function issueRowsOf(chosen: ReadonlyMap<string, ShownRow[]>): Map<string, IssueRows> {
  const out = new Map<string, IssueRows>();
  for (const [issueId, rows] of chosen) {
    out.set(issueId, {
      rows,
      listedCount: new Set(rows.map((row) => row.rollCallId)).size,
      largerCount: new Set(rows.filter((row) => row.clean === 'mixed').map((row) => row.measureId))
        .size,
      bodyIds: new Set(rows.map((row) => row.bodyId)),
    });
  }
  return out;
}

/** The viewer's issue picks, read in this request and never echoed (INV-02); null logged out or with none. */
async function viewerPicks(tx: Db | Tx, viewerId: string | null): Promise<ViewerPicks> {
  if (viewerId === null) {
    return null;
  }
  // index: user_issues_pkey
  const rows = await tx.execute<{ issue_id: string; starred: boolean }>(
    sql`select issue_id, starred from user_issues where user_id = ${viewerId}::uuid`,
    'objects',
  );
  return rows.length === 0
    ? null
    : rows.map((row) => ({ issueId: row.issue_id, starred: row.starred }));
}

/** Whether the person's state has candidate tools on (L-person-resolve rule 4). */
async function candidateToolsOn(deps: Deps, section: RecordSection): Promise<boolean> {
  const state = section.person.toolsState;
  if (state === null) {
    return false;
  }
  return (await flagsOf(deps).stateRule(state))?.candidateTools === true;
}

/** The claimed owner's replies, by issue; a reply by anyone else is not shown. */
async function ownerReplies(
  tx: Db | Tx,
  section: RecordSection,
): Promise<Map<string, PersonReply>> {
  const owner = section.person.claimedBy;
  const replies = new Map<string, PersonReply>();
  if (owner === null) {
    return replies;
  }
  // index: person_replies_person_issue_key
  const rows = await tx.execute<ReplyDbRow>(
    sql`select issue_id, body, updated_at
        from person_replies
        where person_id = ${section.person.id}::uuid and author_id = ${owner}::uuid`,
    'objects',
  );
  for (const row of rows) {
    const updatedAt = row.updated_at instanceof Date ? row.updated_at : new Date(row.updated_at);
    replies.set(row.issue_id, {
      issueId: row.issue_id,
      text: row.body,
      updatedAt: updatedAt.toISOString(),
    });
  }
  return replies;
}

/**
 * The measures each directed body counted that carry an active `measure_label` hold, each with the
 * party tallies of its latest counted deciding roll call in the body. One statement for every body.
 */
async function heldCountedMeasures(
  tx: Db | Tx,
  bodyIds: readonly string[],
): Promise<HeldMeasureDbRow[]> {
  if (bodyIds.length === 0) {
    return [];
  }
  // index: record_holds_active_measure, roll_calls_measure, position_claim_evidence_roll_call
  return tx.execute<HeldMeasureDbRow>(
    sql`select distinct on (rc.body_id, rc.measure_id) rc.body_id, rc.measure_id, rc.party_tallies
        from record_holds h
        join roll_calls rc on rc.measure_id = h.measure_id
          and rc.body_id = any(${sql.param([...bodyIds])}::uuid[])
        where h.status = 'active' and h.target_type = 'measure_label' and rc.not_counted_reason is null
          and rc.kind in ('passage', 'fast_track')
          and exists (select 1 from position_claim_evidence e where e.roll_call_id = rc.id and e.counted)
        order by rc.body_id, rc.measure_id, rc.vote_date desc`,
    'objects',
  );
}

/** Which class of the composition a held measure lowers, from its party tallies; null for none. */
function compositionClass(stored: unknown): 'r' | 'd' | 'both' | null {
  const parsed = PartyTalliesSchema.safeParse(stored);
  if (!parsed.success) {
    return null;
  }
  const republican = parsed.data.find((tally) => tally.party === 'republican');
  const democratic = parsed.data.find((tally) => tally.party === 'democratic');
  if (republican === undefined || democratic === undefined) {
    return null;
  }
  const rFor = republican.yes > republican.no;
  const dFor = democratic.yes > democratic.no;
  const rAgainst = republican.no > republican.yes;
  const dAgainst = democratic.no > democratic.yes;
  if (rFor && dFor) {
    return 'both';
  }
  if (rFor && dAgainst) {
    return 'r';
  }
  if (dFor && rAgainst) {
    return 'd';
  }
  return null;
}

/** The composition lines of a directed body, the measures under a hold taken out (PC12C-38). */
function compositionOf(
  body: RecordBodyRow,
  held: readonly HeldMeasureDbRow[],
): RenderedLine[] | null {
  if (body.composition === null || body.composition === undefined) {
    return null;
  }
  const stored = StoredCompositionSchema.safeParse(body.composition);
  if (!stored.success) {
    throw new RangeError('not a stored composition');
  }
  const c = stored.data;
  let counted = c.measures_counted;
  let rBackedDOpposed = c.r_for_d_against;
  let dBackedROpposed = c.d_for_r_against;
  let both = c.both_majorities;
  for (const measure of held) {
    if (measure.body_id !== body.id) {
      continue;
    }
    counted -= 1;
    const cls = compositionClass(measure.party_tallies);
    if (cls === 'r') {
      rBackedDOpposed -= 1;
    } else if (cls === 'd') {
      dBackedROpposed -= 1;
    } else if (cls === 'both') {
      both -= 1;
    }
  }
  return compositionLines({
    counted: Math.max(0, counted),
    rBackedDOpposed: Math.max(0, rBackedDOpposed),
    dBackedROpposed: Math.max(0, dBackedROpposed),
    both: Math.max(0, both),
    proceduralOnly: c.procedural_only,
    sinceYear: c.since_year,
    bodyName: body.name,
  });
}

/**
 * The earlier office of a `prior_office_votes` family: the office type's stored name and the UTC
 * years of the membership's first and last days, not the counted votes' years.
 */
function priorOfficeOf(member: PriorMembershipRow): FamilyLinesInput['priorOffice'] {
  return {
    officeTitle: member.officeTypeName,
    fromYear: yearOf(member.firstDay),
    toYear: yearOf(member.lastDay ?? member.firstDay),
  };
}

/**
 * One family's line for the person in one body, or null when it has nothing to say. `prior` is the
 * membership of an earlier-office body, null for a current one.
 */
function familyClaimOut(
  shown: ShownClaim,
  body: RecordBodyRow,
  relatedRows: number,
  prior: PriorMembershipRow | null,
): FamilyClaim | null {
  const { claim, family, recomputed } = shown;
  if (claim.kind === 'sponsorship' && prior !== null) {
    // An earlier office gives votes only.
    return null;
  }
  const { advances, reverses, kSide, mCounted, fastTrack, bodyPassed, years, category } =
    recomputed.counts;
  const priorOffice =
    claim.kind === 'prior_office_votes' && prior !== null ? priorOfficeOf(prior) : null;
  if (claim.kind === 'prior_office_votes' && priorOffice === null) {
    // A prior-office claim outside an earlier-office body has no office to name.
    return null;
  }
  const input: FamilyLinesInput = {
    kind: claim.kind,
    counts: recomputed.counts,
    notVoting: recomputed.notVoting,
    relatedRows,
    phrases: {
      effect: family.effectPhrase,
      reverse: family.reversePhrase,
      outcome: family.outcomeName,
    },
    bodyName: body.name,
    priorOffice,
  };
  const lines = recomputed.underReview ? [line('record.under_review', {})] : familyLines(input);
  if (lines.length === 0) {
    return null;
  }
  return {
    claimKey: claim.sourceKey,
    reportTarget: { targetType: 'claim', targetKey: claim.sourceKey },
    bodyKey: claim.bodyKey,
    familyId: family.sourceKey,
    kind: claim.kind,
    outcomeName: family.outcomeName,
    effectPhrase: family.effectPhrase,
    reversePhrase: family.reversePhrase,
    advances,
    reverses,
    kSide,
    mCounted,
    notVoting: recomputed.notVoting,
    fastTrack,
    bodyPassed,
    category,
    years,
    heldCount: recomputed.heldCount,
    ruleVersion: claim.ruleVersion,
    rubricVersion: claim.rubricVersion,
    lines,
    sideRule: recomputed.underReview ? null : sideRule(input),
  };
}

/** The coverage line of a person whose record is not `covered`. */
function coverageLineOf(section: RecordSection): RenderedLine | null {
  switch (section.coverage) {
    case 'covered':
      return null;
    case 'no_votes_yet':
      return line('record.no_votes_yet', {});
    case 'incomplete':
      return line('record.member_incomplete', {});
    case 'no_vote_data':
      return line('record.no_vote_data', {
        reason: section.fixedBodies[0]?.coverageReason ?? null,
      });
    case 'prior_office_only':
      return line('record.prior_office_only', {});
    case 'no_covered_office':
      return line('record.no_covered_office', {});
    case 'documents_only':
      return line('record.documents_only', {});
    case 'no_recorded_votes':
      return line('record.no_recorded_votes', {});
  }
}

/** The topic name of each issue with a family: the rubric's neutral name (L-25), never the goal name. */
function topicNames(families: readonly FamilyRow[]): {
  names: Map<string, string>;
  sorts: Map<string, number>;
} {
  const names = new Map<string, string>();
  const sorts = new Map<string, number>();
  for (const family of families) {
    if (!names.has(family.issueId)) {
      names.set(family.issueId, family.issueTopicName);
      sorts.set(family.issueId, family.issueSort);
    }
  }
  return { names, sorts };
}

/**
 * A topic shown for its reply on an issue with no family takes the issue's own name: the issues
 * list is the neutral list (D-319).
 */
async function addReplyTopicNames(
  tx: Db | Tx,
  issueIds: readonly string[],
  into: { names: Map<string, string>; sorts: Map<string, number> },
): Promise<void> {
  if (issueIds.length === 0) {
    return;
  }
  // index: issues_pkey
  const rows = await tx.execute<{ id: string; name: string; sort: number }>(
    sql`select id, name, sort from issues where id = any(${sql.param(issueIds)}::text[])`,
    'objects',
  );
  for (const row of rows) {
    into.names.set(row.id, row.name);
    into.sorts.set(row.id, row.sort);
  }
}

export type PersonRecordInput = { id: string; viewerId: string | null; now: Date };

/**
 * E-REC-01: the person's Record section, or `not_found` when it does not show for the person
 * (unknown, roster-only, `records_on` off, or no seat, candidacy or earlier office that shows).
 */
export async function buildPersonRecord(
  tx: Db | Tx,
  deps: Deps,
  ctx: TopicLineContext,
  input: PersonRecordInput,
): Promise<PersonRecord | 'not_found'> {
  const section = await resolveRecordSection(tx, ctx, input.id);
  if (section === 'not_found') {
    return 'not_found';
  }
  const { person } = section;
  const recordScope = ownScopeOf(section);
  const shownBodies: BodyShown[] = section.bodies.flatMap((body) => {
    const stage = bodyStageShown(ctx, body);
    return stage === 'off' ? [] : [{ body, stage, prior: null }];
  });
  // Earlier offices follow the current bodies, each under its own name and never merged.
  const priorBodies: BodyShown[] = section.priorBodies.flatMap(({ body, member }) => {
    const stage = bodyStageShown(ctx, body);
    return stage === 'off' ? [] : [{ body, stage, prior: member }];
  });
  const allBodies = [...shownBodies, ...priorBodies];
  const bodyById = new Map(allBodies.map((shown) => [shown.body.id, shown]));
  const directedIds = allBodies
    .filter((shown) => shown.stage === 'directed')
    .map((shown) => shown.body.id);
  // Family lines only for a covered member: the bundle keeps an incomplete member's counts out
  // (gate 05), and the API never shows a count the member's coverage does not support.
  const claimBodyIds = allBodies
    .filter(
      (shown) =>
        shown.stage === 'directed' &&
        memberCoverageOf(shown.prior ?? section.members.get(shown.body.id)) === 'covered',
    )
    .map((shown) => shown.body.id);

  // Steps 2 and 3: the rows, then the claims of the directed bodies.
  const chosen = chooseRows(
    await personLabelledVotes(tx, {
      personId: person.id,
      bodyIds: allBodies.map((shown) => shown.body.id),
      issueId: null,
    }),
  );
  const byIssue = issueRowsOf(chosen);
  const familyRows = await issueFamilies(tx);
  const families = familyIndex(familyRows);
  const { names, sorts } = topicNames(familyRows);
  const claims =
    claimBodyIds.length === 0
      ? []
      : ((
          await loadShownClaims(
            tx,
            [{ personId: person.id, personKey: person.key, bodyIds: claimBodyIds }],
            families,
          )
        ).get(person.id) ?? []);

  // Steps 4 to 6: own words, replies and topic lines.
  const quotes = ownWordsInSection(ctx, section)
    ? await currentQuotes(tx, { id: person.id, key: person.key, slug: person.slug })
    : new Map<string, PersonQuote>();
  const replies = replyShown(ctx, recordScope, await candidateToolsOn(deps, section))
    ? await ownerReplies(tx, section)
    : new Map<string, PersonReply>();
  const money = await topicLinesFor(tx, ctx, { id: person.id, key: person.key, recordScope });

  // Steps 7 and 8: the topic list in the viewer's order.
  const candidates = new Set<string>([
    ...byIssue.keys(),
    ...quotes.keys(),
    ...replies.keys(),
    ...money.issuesWithListed,
  ]);
  await addReplyTopicNames(
    tx,
    [...replies.keys()].filter((issueId) => !names.has(issueId)),
    { names, sorts },
  );
  const topicIds: string[] = [];
  for (const issueId of candidates) {
    if (names.has(issueId)) {
      topicIds.push(issueId);
    } else {
      ctx.log.warn('record.topic_name_missing', { issueId });
    }
  }
  const order = topicOrder(topicIds, await viewerPicks(tx, input.viewerId), sorts);

  // Step 9: each topic.
  const anyDirected = directedIds.length > 0;
  const topics: RecordTopic[] = order.map((issueId) => {
    const rows = byIssue.get(issueId);
    const familyClaims = claims
      .filter((shown) => shown.claim.issueId === issueId)
      .sort(
        (a, b) =>
          a.family.sort - b.family.sort ||
          (bodyById.get(a.claim.bodyId)?.body.sort ?? 0) -
            (bodyById.get(b.claim.bodyId)?.body.sort ?? 0),
      )
      .flatMap((shown) => {
        const bodyShown = bodyById.get(shown.claim.bodyId);
        if (bodyShown === undefined) {
          return [];
        }
        const { body } = bodyShown;
        const related = new Set(
          (rows?.rows ?? [])
            .filter((row) => row.bodyId === body.id && row.familyId === shown.claim.familyId)
            .map((row) => row.rollCallId),
        ).size;
        const out = familyClaimOut(shown, body, related, bodyShown.prior);
        return out === null ? [] : [out];
      });
    const largerCount = rows?.largerCount ?? 0;
    const moneyLine = money.lines.get(issueId) ?? NOT_LIVE_LINE;
    return {
      issueId,
      reportTarget:
        moneyLine.status === 'names' || moneyLine.status === 'none'
          ? { targetType: 'topic_line', targetKey: topicLineKey(person.key, issueId) }
          : null,
      topicName: names.get(issueId) ?? '',
      families: familyClaims,
      listedCount: rows?.listedCount ?? 0,
      largerCount,
      lines:
        largerCount >= 1 && anyDirected
          ? [line('record.larger_bills', { count: largerCount })]
          : [],
      ownWords: quotes.get(issueId) ?? null,
      reply: replies.get(issueId) ?? null,
      moneyLine,
      votesHref: `/c/${person.slug}/record/${issueId}`,
    };
  });

  // Steps 10 to 12: each body, its summary and its composition.
  const held = await heldCountedMeasures(tx, directedIds);
  const bodies: RecordBodyView[] = [];
  for (const { body, stage, prior } of allBodies) {
    if (body.asOf === null) {
      ctx.log.warn('record.as_of_missing', { bodyKey: body.sourceKey });
      continue;
    }
    const member = prior ?? section.members.get(body.id);
    const memberCoverage =
      prior === null
        ? (section.memberCoverage.get(body.id) ?? memberCoverageOf(member))
        : memberCoverageOf(member);
    const bodyRows = [...chosen.values()].flat().filter((row) => row.bodyId === body.id);
    const yearsSeen = bodyRows.map((row) => yearOf(row.voteDate));
    const lines = [line('record.as_of', { date: body.asOf, body: body.name })];
    if (memberCoverage === 'incomplete') {
      lines.push(line('record.member_incomplete', {}));
    }
    // The summary is the current body's only; an earlier office's votes never join it.
    let summary: RenderedLine[] | null = null;
    if (prior === null && stage === 'directed' && memberCoverage === 'covered') {
      if (body.windowFrom === null) {
        ctx.log.warn('record.window_missing', { bodyKey: body.sourceKey });
      } else {
        const votesClaims = claims.filter(
          (shown) => shown.claim.bodyId === body.id && shown.claim.kind === 'votes',
        );
        summary = summaryLines({
          bodyName: body.name,
          sinceYear: yearOf(body.windowFrom),
          counted: new Set(votesClaims.flatMap((shown) => shown.countedRollCallKeys)).size,
          recordedCast: member?.votesCast ?? 0,
          families: votesClaims.flatMap((shown) => {
            const topicName = names.get(shown.claim.issueId);
            return topicName === undefined
              ? []
              : [
                  {
                    issueId: shown.claim.issueId,
                    topicName,
                    familySort: shown.family.sort,
                    kSide: shown.recomputed.counts.kSide,
                    mCounted: shown.recomputed.counts.mCounted,
                    outcome: shown.family.outcomeName,
                  },
                ];
          }),
          topicsWithRows: [...byIssue]
            .filter(([, issueRows]) => issueRows.bodyIds.has(body.id))
            .map(([issueId]) => issueId),
          order,
        });
      }
    }
    bodies.push({
      bodyKey: body.sourceKey,
      name: body.name,
      tier: body.tier,
      scope: body.scope,
      relation: prior === null ? 'current' : 'prior_office',
      stage,
      memberCoverage,
      asOf: body.asOf,
      years:
        yearsSeen.length === 0
          ? null
          : { from: Math.min(...yearsSeen), to: Math.max(...yearsSeen) },
      lines,
      summary,
      composition: stage === 'directed' ? compositionOf(body, held) : null,
    });
  }

  // The executive block: acts of the scopes whose record shows, as E-REC-12 lists them. A section
  // of earlier offices alone holds their votes and nothing else.
  const executive = recordShownForScope(ctx, recordScope)
    ? await personExecutiveBlock(tx, ctx, { id: person.id, slug: person.slug })
    : null;

  return {
    personId: person.id,
    coverage: section.coverage,
    coverageLine: coverageLineOf(section),
    minutesUrl: section.minutesUrl,
    bodies,
    topics,
    executive,
    footers:
      bodies.length === 0
        ? []
        : [line('record.footer_recorded_only', {}), line('record.footer_one_part', {})],
    itemUrl: `/c/${person.slug}/record`,
  };
}
