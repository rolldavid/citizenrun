import type { Db } from '@citizenrun/db';
import {
  issueFamilies,
  winPathOffices,
  winPathRecordRows,
  winPathSummaryRows,
} from '@citizenrun/db/records';
import type {
  FamilyRow,
  RecordBodyRow,
  WinPathLatestRow,
  WinPathRecordPerson,
  WinPathRecordRows,
  WinPathSummaryCite,
  WinPathSummaryRow,
} from '@citizenrun/db/records';
import { WIN_RECORD_LATEST, WIN_RECORD_TOPICS } from '@citizenrun/shared';
import type {
  OfficeWinLine,
  PositionSummary,
  RenderedLine,
  WinRecordPart,
  WinRecordTopic,
} from '@citizenrun/shared';
import {
  bodyStageShown,
  familyLines,
  itemUrl,
  line,
  castsNoRecordedVotes,
  recordShownForScope,
} from '@citizenrun/shared/record';
import type { FamilyLinesInput, RecordContext } from '@citizenrun/shared/record';
import { flagsOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';
import { httpsOrNull } from '../funding/figures.ts';
import { loadShownClaims } from '../records/claims.ts';
import type { ShownClaim } from '../records/claims.ts';
import { resolveRecordContext } from '../records/context.ts';
import { loadRecordChanges } from '../records/read-changes.ts';
import type { RecordReadChanges } from '../records/read-changes.ts';
import { recordScopesOf } from '../records/record-scope.ts';
import {
  currentOfficeShown,
  memberCoverageOf,
  ownWordsInSection,
  recordSectionsOf,
} from '../records/section-gate.ts';
import { familyIndex } from '../records/votes.ts';
import { servablePositionSummary } from './position-summary.ts';
import type { ShownCite } from './position-summary.ts';
import type { HolderUpNextRef } from './win-path-money.ts';

// The record part of "What it takes to win" (D-943) and the record item of the card line (D-948).
// They show what the person's Record section shows on the viewer's issues, under the same switches,
// scope rules, holds and overrides (12c L-record-visibility, L-record-hold), with one batched read.
// A topic of the part carries the stored position summary only while every item it cites shows.

/** What buildWinPathRecord reads about the office and the viewer. */
export type WinPathRecordInput = {
  officeId: string;
  officeTypeId: string;
  holdersUpNext: readonly HolderUpNextRef[];
  viewerIssueIds: readonly string[];
  publicPage: boolean;
  now: Date;
};

/** What buildWinLineRecord reads about a page of offices and the viewer. */
export type WinLineRecordInput = {
  offices: readonly { officeId: string; officeTypeId: string; holder: HolderUpNextRef | null }[];
  viewerIssueIds: readonly string[];
  publicPage: boolean;
  now: Date;
};

/**
 * The record part of an office's win path: the featured or first holder up next on the viewer's
 * issues (starred first, then issues.sort; at most WIN_RECORD_TOPICS). `viewerIssueIds` is the
 * office's impactIssueId for no viewer or a public page (D-949). not_shown while the person's
 * Record section would not show (D-577), and where an office that casts no recorded votes has
 * nothing on file of its holder: it lacks nothing.
 */
export type BuildWinPathRecord = (deps: Deps, input: WinPathRecordInput) => Promise<WinRecordPart>;

/**
 * The record item of each office's win line on the viewer's first issue, for a page of summaries
 * in one batched read (D-948); an empty `viewerIssueIds` (no viewer, a public page) reads each
 * office's impactIssueId. An office whose item shows is in the map: its item, or null when nothing
 * is known. An office left out of the map shows no item.
 */
export type BuildWinLineRecord = (
  deps: Deps,
  input: WinLineRecordInput,
) => Promise<Map<string, OfficeWinLine['record']>>;

type ShownBody = { body: RecordBodyRow; stage: 'listed' | 'directed' };

/** How the holder's record shows: withheld, or the bodies and parts it is read from. */
type HolderView =
  | { shown: false }
  | {
      shown: true;
      /** The person's key; null for a person with no record scope, who has no votes to key. */
      personKey: string | null;
      bodies: ShownBody[];
      /** Directed bodies where the member is covered: the only bodies whose family lines show. */
      claimBodyIds: string[];
      ownWords: boolean;
      executiveScopes: string[];
    };

type RecordItem = NonNullable<OfficeWinLine['record']>;

const NOT_SHOWN: WinRecordPart = {
  status: 'not_shown',
  personId: null,
  name: null,
  topics: [],
  recordHref: null,
  checkUrl: null,
};

/** The host of an official link, lower case. */
function hostOf(url: string): string {
  return new URL(url).host.toLowerCase();
}

/**
 * How each holder's record shows (L-record-visibility): withheld with `records_on` off, while the
 * scope's lists rule is off, or when every body of a sitting member is shown `off`; a person with
 * no record scope reads only their executive actions of the scopes whose record shows. A fixed
 * number of statements whatever the number of people; none with `records_on` off.
 */
async function holderViews(
  db: Db,
  ctx: RecordContext,
  personIds: readonly string[],
): Promise<Map<string, HolderView>> {
  const views = new Map<string, HolderView>();
  const ids = [...new Set(personIds)];
  if (!ctx.switches.recordsOn) {
    ids.forEach((id) => views.set(id, { shown: false }));
    return views;
  }
  const executiveScopes = [...ctx.scopeRules.keys()]
    .filter((scope) => recordShownForScope(ctx, scope))
    .sort();
  const sections = await recordSectionsOf(db, ctx, ids);
  const shownSections = new Map([...sections].filter(([, section]) => currentOfficeShown(section)));
  const missing = ids.filter((id) => !shownSections.has(id));
  const scopes: ReadonlyMap<string, unknown> =
    missing.length === 0 ? new Map<string, unknown>() : await recordScopesOf(db, missing, ctx.now);
  for (const id of ids) {
    const section = shownSections.get(id);
    if (section === undefined) {
      // A record scope that does not show is withheld, whatever the holder's earlier offices show;
      // with none, nothing is withheld.
      views.set(
        id,
        scopes.has(id)
          ? { shown: false }
          : {
              shown: true,
              personKey: null,
              bodies: [],
              claimBodyIds: [],
              ownWords: false,
              executiveScopes,
            },
      );
      continue;
    }
    const bodies = section.bodies.flatMap((body): ShownBody[] => {
      const stage = bodyStageShown(ctx, body);
      return stage === 'off' ? [] : [{ body, stage }];
    });
    views.set(id, {
      shown: true,
      personKey: section.person.key,
      bodies,
      claimBodyIds: bodies
        .filter(
          (shown) =>
            shown.stage === 'directed' &&
            memberCoverageOf(section.members.get(shown.body.id)) === 'covered',
        )
        .map((shown) => shown.body.id),
      ownWords: ownWordsInSection(ctx, section),
      executiveScopes,
    });
  }
  return views;
}

/** The rows read for a shown holder. */
function recordPerson(
  personId: string,
  view: HolderView & { shown: true },
  parts: { executive: boolean; ownWords: boolean },
): WinPathRecordPerson {
  return {
    personId,
    bodyIds: view.bodies.map((shown) => shown.body.id),
    executiveScopes: parts.executive ? view.executiveScopes : [],
    ownWords: parts.ownWords && view.ownWords,
  };
}

/**
 * The holds and overrides in force on the rows read and on the items the stored summaries cite
 * (12c L-record-hold, PC12C-01).
 */
function changesFor(
  db: Db,
  rows: WinPathRecordRows,
  summaries: readonly WinPathSummaryRow[] = [],
): Promise<RecordReadChanges> {
  const cites = summaries.flatMap((summary) => summary.cites);
  return loadRecordChanges(db, {
    measureKeys: [
      ...rows.latest.flatMap((row) => (row.measureKey === null ? [] : [row.measureKey])),
      ...cites.flatMap((cite) => (cite.measureKey === null ? [] : [cite.measureKey])),
    ],
    memberVoteKeys: [
      ...rows.latest.flatMap((row) => (row.memberVoteKey === null ? [] : [row.memberVoteKey])),
      ...cites.flatMap((cite) =>
        cite.kind === 'vote' || cite.kind === 'local_vote' ? [cite.key] : [],
      ),
    ],
    claimKeys: [],
    personKeys: [],
    quoteKeys: [
      ...rows.quotes.map((quote) => quote.sourceKey),
      ...cites.flatMap((cite) => (cite.kind === 'own_words' ? [cite.key] : [])),
    ],
  });
}

/**
 * A row as the changes in force leave it: null when its member vote or its measure's label is held
 * or withdrawn; a member-vote override `set` gives its option.
 */
function shownRow(row: WinPathLatestRow, changes: RecordReadChanges): WinPathLatestRow | null {
  if (row.measureKey !== null) {
    const label = changes.labelOverrides.get(row.measureKey);
    if (changes.heldMeasures.has(row.measureKey) || label?.action === 'withdraw') {
      return null;
    }
  }
  if (row.memberVoteKey === null) {
    return row;
  }
  const vote = changes.voteOverrides.get(row.memberVoteKey);
  if (changes.heldMemberVotes.has(row.memberVoteKey) || vote?.action === 'withdraw') {
    return null;
  }
  return vote?.action === 'set' ? { ...row, option: vote.option } : row;
}

/** The neutral topic name of each issue (12c L-25): the rubric's, from the issue's first family. */
function topicNamesOf(families: readonly FamilyRow[]): Map<string, string> {
  const names = new Map<string, string>();
  for (const family of families) {
    if (!names.has(family.issueId)) {
      names.set(family.issueId, family.issueTopicName);
    }
  }
  return names;
}

/** The report target and link of a row (L-record-item-url). */
function itemUrlOf(row: WinPathLatestRow, personSlug: string): string | null {
  if (row.memberVoteKey !== null) {
    return itemUrl({
      targetType: 'member_vote',
      targetKey: row.memberVoteKey,
      personSlug,
      committeeFecId: null,
      issueId: row.issueId,
    });
  }
  if (row.measureKey !== null && row.measureSlug !== null) {
    return itemUrl({
      targetType: 'measure_label',
      targetKey: row.measureKey,
      personSlug,
      committeeFecId: null,
      measureSlug: row.measureSlug,
    });
  }
  return null;
}

/** The official links of a row: the roll call and its measure, the measure, or the action and its document. */
function linksOf(row: WinPathLatestRow): WinRecordTopic['latest'][number]['links'] {
  const links: Array<{ kind: string; url: string | null }> =
    row.kind === 'vote' || row.kind === 'local_vote'
      ? [
          { kind: 'roll_call', url: row.sourceUrl },
          { kind: 'measure', url: row.measureUrl },
        ]
      : row.kind === 'sponsored'
        ? [{ kind: 'measure', url: row.sourceUrl }]
        : [
            { kind: 'source', url: row.sourceUrl },
            { kind: 'document', url: row.documentUrl },
          ];
  return links.flatMap((link) => {
    const url = httpsOrNull(link.url);
    return url === null ? [] : [{ kind: link.kind, url, host: hostOf(url) }];
  });
}

/** One family's lines for the person in one body (L-record-lines, after L-record-recompute). */
function familyCount(
  shown: ShownClaim,
  body: RecordBodyRow,
  relatedRows: number,
): { familyId: string; lines: RenderedLine[] } | null {
  const { claim, family, recomputed } = shown;
  if (claim.kind === 'prior_office_votes') {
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
    priorOffice: null,
  };
  const lines = recomputed.underReview ? [line('record.under_review', {})] : familyLines(input);
  return lines.length === 0 ? null : { familyId: family.sourceKey, lines };
}

type TopicInput = {
  issueId: string;
  personId: string;
  personSlug: string;
  view: HolderView & { shown: true };
  rows: WinPathRecordRows;
  changes: RecordReadChanges;
  claims: readonly ShownClaim[];
  topicNames: ReadonlyMap<string, string>;
  /** The stored position summaries of the person on the topics read. */
  summaries: readonly WinPathSummaryRow[];
};

/** One topic of the record part, or null when the person has nothing listed on it. */
function topicOf(t: TopicInput): WinRecordTopic | null {
  const topicName = t.topicNames.get(t.issueId);
  if (topicName === undefined) {
    return null;
  }
  const latest = t.rows.latest
    .filter((row) => row.personId === t.personId && row.issueId === t.issueId)
    .flatMap((row) => {
      const kept = shownRow(row, t.changes);
      const url = kept === null ? null : itemUrlOf(kept, t.personSlug);
      if (kept === null || url === null) {
        return [];
      }
      return [
        {
          kind: kept.kind,
          date: kept.date,
          identifier: kept.identifier,
          title: kept.title,
          option: kept.option,
          links: linksOf(kept),
          itemUrl: url,
        },
      ];
    })
    .slice(0, WIN_RECORD_LATEST);
  const listed = t.rows.listed.filter(
    (row) => row.personId === t.personId && row.issueId === t.issueId,
  );
  const listedCount = listed.reduce((sum, row) => sum + row.count, 0);
  const quote = t.rows.quotes.find(
    (row) =>
      row.personId === t.personId &&
      row.issueId === t.issueId &&
      !t.changes.heldQuotes.has(row.sourceKey) &&
      !t.changes.withdrawnQuotes.has(row.sourceKey),
  );
  const directed = t.view.bodies.some((shown) => shown.stage === 'directed');
  const bodyOf = new Map(t.view.bodies.map((shown) => [shown.body.id, shown.body]));
  // A listed body never sends a direction: its counts are [] (D-948).
  const counts = directed
    ? t.claims
        .filter((shown) => shown.claim.issueId === t.issueId)
        .sort(
          (a, b) =>
            a.family.sort - b.family.sort ||
            (bodyOf.get(a.claim.bodyId)?.sort ?? 0) - (bodyOf.get(b.claim.bodyId)?.sort ?? 0),
        )
        .flatMap((shown) => {
          const body = bodyOf.get(shown.claim.bodyId);
          if (body === undefined) {
            return [];
          }
          const related = listed
            .filter((row) => row.bodyId === body.id && row.familyId === shown.claim.familyId)
            .reduce((sum, row) => sum + row.count, 0);
          const count = familyCount(shown, body, related);
          return count === null ? [] : [count];
        })
    : [];
  // Own words stand with their page or not at all.
  const quoteUrl = httpsOrNull(quote?.sourceUrl);
  const ownWords =
    quote === undefined || quoteUrl === null
      ? null
      : {
          quote: quote.quote,
          sourceUrl: quoteUrl,
          sourceDomain: hostOf(quoteUrl),
          pageDate: quote.pageDate,
        };
  if (listedCount === 0 && latest.length === 0 && ownWords === null && counts.length === 0) {
    return null;
  }
  return {
    issueId: t.issueId,
    topicName,
    stage: directed ? 'directed' : 'listed',
    counts,
    latest,
    listedCount,
    ownWords,
    votesHref: `/c/${t.personSlug}/record/${t.issueId}`,
    positionSummary: positionSummaryOf(t),
  };
}

/**
 * A cited item as the Record section shows it on the topic, with its link and label; null when
 * its body, scope or own words do not show, or it has no link (L-record-item-url).
 */
function shownCiteOf(cite: WinPathSummaryCite, t: TopicInput): ShownCite | null {
  const target = {
    targetKey: cite.key,
    personSlug: t.personSlug,
    committeeFecId: null,
    issueId: t.issueId,
  };
  const bodyShown =
    cite.bodyId !== null && t.view.bodies.some((shown) => shown.body.id === cite.bodyId);
  try {
    switch (cite.kind) {
      case 'vote':
      case 'local_vote':
        return bodyShown && t.view.personKey !== null && cite.identifier !== null
          ? {
              itemUrl: itemUrl({ ...target, targetType: 'member_vote' }),
              label: cite.identifier,
              ownWords: null,
            }
          : null;
      case 'sponsored':
      case 'executive': {
        const shown =
          cite.kind === 'sponsored'
            ? bodyShown
            : cite.scope !== null && t.view.executiveScopes.includes(cite.scope);
        return shown &&
          cite.measureKey !== null &&
          cite.measureSlug !== null &&
          cite.identifier !== null
          ? {
              itemUrl: itemUrl({
                ...target,
                targetType: 'measure_label',
                targetKey: cite.measureKey,
                measureSlug: cite.measureSlug,
              }),
              label: cite.identifier,
              ownWords: null,
            }
          : null;
      }
      case 'own_words': {
        const sourceUrl = httpsOrNull(cite.sourceUrl);
        return t.view.ownWords && cite.quote !== null && sourceUrl !== null
          ? {
              itemUrl: itemUrl({ ...target, targetType: 'person_quote' }),
              label: hostOf(sourceUrl),
              ownWords: { quote: cite.quote, sourceUrl },
            }
          : null;
      }
    }
  } catch {
    // A key that makes no link is an item the section cannot show.
    return null;
  }
}

/** Whether a cited item is under an active hold or correction: its own, or its measure's label's. */
function citeHeld(cite: WinPathSummaryCite, changes: RecordReadChanges): boolean {
  if (
    cite.measureKey !== null &&
    (changes.heldMeasures.has(cite.measureKey) || changes.labelOverrides.has(cite.measureKey))
  ) {
    return true;
  }
  switch (cite.kind) {
    case 'vote':
    case 'local_vote':
      return changes.heldMemberVotes.has(cite.key) || changes.voteOverrides.has(cite.key);
    case 'own_words':
      return changes.heldQuotes.has(cite.key) || changes.withdrawnQuotes.has(cite.key);
    case 'sponsored':
    case 'executive':
      return false;
  }
}

/** The topic's stored position summary, when it is servable (servablePositionSummary); else null. */
function positionSummaryOf(t: TopicInput): PositionSummary | null {
  const row = t.summaries.find((summary) => summary.issueId === t.issueId);
  if (row === undefined) {
    return null;
  }
  const shown = new Map<string, ShownCite>();
  const held = new Set<string>();
  for (const cite of row.cites) {
    const item = shown.has(cite.key) ? null : shownCiteOf(cite, t);
    if (item !== null) {
      shown.set(cite.key, item);
      if (citeHeld(cite, t.changes)) {
        held.add(cite.key);
      }
    }
  }
  return servablePositionSummary(row, shown, held);
}

/** The issue ids in order, each once. */
function distinct(ids: readonly string[]): string[] {
  return [...new Set(ids)];
}

/** The record part: the first holder up next on the viewer's first WIN_RECORD_TOPICS issues. */
export const buildWinPathRecord: BuildWinPathRecord = async (deps, input) => {
  const { db } = deps;
  // A public page passes the issues of a logged-out read (the office's impactIssueId, D-949).
  const holder = input.holdersUpNext[0];
  const nothingMissing = castsNoRecordedVotes(input.officeTypeId);
  if (holder === undefined) {
    if (nothingMissing) {
      return NOT_SHOWN;
    }
    const office = (await winPathOffices(db, [input.officeId])).get(input.officeId);
    return {
      status: 'not_known',
      personId: null,
      name: null,
      topics: [],
      recordHref: null,
      checkUrl: httpsOrNull(office?.jurisdictionWebsite),
    };
  }
  const ctx = await resolveRecordContext(deps, input.now);
  const view = (await holderViews(db, ctx, [holder.personId])).get(holder.personId);
  if (view === undefined || !view.shown) {
    return NOT_SHOWN;
  }
  const issueIds = distinct(input.viewerIssueIds).slice(0, WIN_RECORD_TOPICS);
  const rows = await winPathRecordRows(db, {
    people: [recordPerson(holder.personId, view, { executive: true, ownWords: true })],
    issueIds,
    limit: WIN_RECORD_LATEST,
  });
  const summaries = await winPathSummaryRows(db, { personId: holder.personId, issueIds });
  const changes = await changesFor(db, rows, summaries);
  const families = await issueFamilies(db);
  const claims =
    view.personKey === null || view.claimBodyIds.length === 0 || issueIds.length === 0
      ? []
      : ((
          await loadShownClaims(
            db,
            [{ personId: holder.personId, personKey: view.personKey, bodyIds: view.claimBodyIds }],
            familyIndex(families),
          )
        ).get(holder.personId) ?? []);
  const topicNames = topicNamesOf(families);
  const topics = issueIds.flatMap((issueId) => {
    const topic = topicOf({
      issueId,
      personId: holder.personId,
      personSlug: holder.slug,
      view,
      rows,
      changes,
      claims,
      topicNames,
      summaries,
    });
    return topic === null ? [] : [topic];
  });
  const known = topics.some(
    (topic) => topic.listedCount > 0 || topic.latest.length > 0 || topic.ownWords !== null,
  );
  if (!known && nothingMissing) {
    return NOT_SHOWN;
  }
  const bodyPage = view.bodies
    .map((shown) => httpsOrNull(shown.body.minutesUrl) ?? httpsOrNull(shown.body.sourceUrl))
    .find((url) => url !== null);
  const checkUrl =
    bodyPage ??
    httpsOrNull(
      (await winPathOffices(db, [input.officeId])).get(input.officeId)?.jurisdictionWebsite,
    );
  return {
    status: known ? 'known' : 'not_known',
    personId: holder.personId,
    name: holder.name,
    topics,
    recordHref: `/c/${holder.slug}/record`,
    checkUrl,
  };
};

/** The record items of a page: each office's holder on the viewer's first issue, in one batched read. */
export const buildWinLineRecord: BuildWinLineRecord = async (deps, input) => {
  const { db } = deps;
  const items = new Map<string, OfficeWinLine['record']>();
  const offices = input.offices.flatMap((office) =>
    office.holder === null ? [] : [{ ...office, holder: office.holder }],
  );
  // With records_on off nothing shows, and no record table is read.
  if (offices.length === 0 || !(await flagsOf(deps).isOn('records_on'))) {
    return items;
  }
  const ctx = await resolveRecordContext(deps, input.now);
  const views = await holderViews(
    db,
    ctx,
    offices.map((office) => office.holder.personId),
  );
  const shownOffices = offices.filter(
    (office) => views.get(office.holder.personId)?.shown === true,
  );
  if (shownOffices.length === 0) {
    return items;
  }
  // A public page and a viewer with no issues read each office's impactIssueId (D-949).
  const viewerFirst = input.publicPage ? undefined : input.viewerIssueIds[0];
  const officeRows =
    viewerFirst === undefined
      ? await winPathOffices(
          db,
          shownOffices.map((office) => office.officeId),
        )
      : new Map<string, { strongestIssueId: string | null }>();
  const issueOf = new Map(
    shownOffices.map((office) => [
      office.officeId,
      viewerFirst ?? officeRows.get(office.officeId)?.strongestIssueId ?? null,
    ]),
  );
  const people = new Map<string, WinPathRecordPerson>();
  for (const office of shownOffices) {
    const view = views.get(office.holder.personId);
    if (view?.shown === true) {
      people.set(
        office.holder.personId,
        recordPerson(office.holder.personId, view, { executive: false, ownWords: false }),
      );
    }
  }
  const rows = await winPathRecordRows(db, {
    people: [...people.values()],
    issueIds: distinct([...issueOf.values()].flatMap((id) => (id === null ? [] : [id]))),
    limit: 1,
  });
  const changes = await changesFor(db, rows);
  const topicNames = topicNamesOf(await issueFamilies(db));
  for (const { officeId, officeTypeId, holder } of shownOffices) {
    const item = recordItemOf(holder, issueOf.get(officeId) ?? null, rows, changes, topicNames);
    // A held item shows nothing and is never "not known" (A1 notKnown, INV-82): out of the map. So
    // is an item of an office that casts no recorded votes.
    if (item !== HELD && (item !== null || !castsNoRecordedVotes(officeTypeId))) {
      items.set(officeId, item);
    }
  }
  return items;
};

/** The item of a holder whose listed votes on the issue are all held or withdrawn. */
const HELD = 'held';

/**
 * One office's record item; null when nothing is listed for the holder on the issue; HELD when the
 * holder has listed votes there and the holds and overrides in force leave no row.
 */
function recordItemOf(
  holder: HolderUpNextRef,
  issueId: string | null,
  rows: WinPathRecordRows,
  changes: RecordReadChanges,
  topicNames: ReadonlyMap<string, string>,
): RecordItem | typeof HELD | null {
  const topicName = issueId === null ? undefined : topicNames.get(issueId);
  if (issueId === null || topicName === undefined) {
    return null;
  }
  const listedCount = rows.listed
    .filter((row) => row.personId === holder.personId && row.issueId === issueId)
    .reduce((sum, row) => sum + row.count, 0);
  const newest = rows.latest
    .filter((row) => row.personId === holder.personId && row.issueId === issueId)
    .flatMap((row) => {
      const kept = shownRow(row, changes);
      return kept === null ? [] : [kept];
    })[0];
  // The listed count keeps held votes (as the Record section counts them); the latest rows leave
  // them out. Listed votes with no row left are held, not unknown.
  if (newest === undefined) {
    return listedCount > 0 ? HELD : null;
  }
  const url = itemUrlOf(newest, holder.slug);
  // An item is drawn with its latest row's receipt: none, no item.
  if (url === null || newest.kind === 'executive') {
    return null;
  }
  return {
    personId: holder.personId,
    name: holder.name,
    issueId,
    topicName,
    listedCount,
    latest: {
      kind: newest.kind === 'sponsored' ? 'sponsored' : 'vote',
      identifier: newest.identifier,
      option: newest.option,
      date: newest.date,
      itemUrl: url,
    },
    proof: { sourceUrl: httpsOrNull(newest.sourceUrl), checkedAt: newest.checkedAt.toISOString() },
  };
}
