import type { Db } from '@citizenrun/db';
import { personPositionRows, winPathOffices } from '@citizenrun/db/records';
import type {
  PersonPositionRows,
  PositionFactsRow,
  PositionLatestRow,
  PositionPerson,
  PositionQuoteRow,
  WinPathSummaryCite,
} from '@citizenrun/db/records';
import { PERSON_POSITIONS_PUBLIC_MAX, PERSON_POSITIONS_ROW_MAX } from '@citizenrun/shared';
import type { PersonPosition } from '@citizenrun/shared';
import {
  bodyStageShown,
  itemUrl,
  ownWordsShown,
  recordShownForScope,
} from '@citizenrun/shared/record';
import type { RecordContext } from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import type { Deps } from '../../deps.ts';
import { servablePositionSummary } from '../offices/position-summary.ts';
import type { ShownCite } from '../offices/position-summary.ts';
import { resolveRecordContext } from '../records/context.ts';
import { loadRecordChanges } from '../records/read-changes.ts';
import type { RecordReadChanges } from '../records/read-changes.ts';
import { currentOfficeShown, ownScopeOf, recordSectionsOf } from '../records/section-gate.ts';
import type { RecordSection } from '../records/section-gate.ts';

// A person's positions on the viewer's issues (D-949 item 4): each holder and candidate row of
// the office page and the person page's "On your issues" group. The verified model summary where
// one is servable, else the facts L-win-path's record sentences render, under the switches, scope
// rules, holds and overrides of the Record section and the win path (12c L-record-visibility,
// L-record-hold). One batched read per page of people, whatever their number.

/** PIPE-ai-summary's SUMMARY_MIN_ITEMS (D-943): the shown items an issue needs on a logged-out person page. */
export const POSITIONS_MIN_ITEMS = 2;

/** What personPositions reads about the people, the viewer and the page. */
export type PersonPositionsInput = {
  people: readonly { personId: string; slug: string }[];
  /** The viewer's issue ids, starred first, then issues.sort; [] for no viewer. */
  viewerIssueIds: readonly string[];
  /** The office's impactIssueId, which a row reads with no viewer issue; null on the person page. */
  fallbackIssueId: string | null;
  /** `row`: a holder or candidate row of an office page; `page`: the person page. */
  mode: 'row' | 'page';
  /** A public page reads as a logged-out viewer (D-949 item 2). */
  publicPage: boolean;
  now: Date;
  /** The people's Record sections, when the caller has read them; else they are read here. */
  sections?: ReadonlyMap<string, RecordSection>;
};

/** How a person's record shows: withheld, or where it is read. */
type PositionView =
  | { shown: false }
  | {
      shown: true;
      bodyIds: string[];
      ownWords: boolean;
      executiveScopes: string[];
    };

type ShownView = PositionView & { shown: true };

/** A stored page link a reader may follow: https only (rule 11). */
function httpsOrNull(url: string | null | undefined): string | null {
  return url !== null && url !== undefined && url.startsWith('https://') ? url : null;
}

/** The host of an official link, lower case. */
function hostOf(url: string): string {
  return new URL(url).host.toLowerCase();
}

/**
 * How each person's record shows (L-record-visibility): withheld with `records_on` off, while the
 * scope's lists rule is off, when every body of a sitting member is shown `off`, and for a person
 * with neither a seat nor a candidacy with a record scope. An earlier office gives no position, so
 * two rivals for an office no body covers read alike (INV-76). A shown person is read in the
 * bodies, executive scopes and own words the win path reads. A fixed number of statements; none
 * with `records_on` off.
 */
async function positionViews(
  db: Db,
  ctx: RecordContext,
  ids: readonly string[],
  given: ReadonlyMap<string, RecordSection> | undefined,
): Promise<Map<string, PositionView>> {
  const views = new Map<string, PositionView>();
  if (!ctx.switches.recordsOn) {
    ids.forEach((id) => views.set(id, { shown: false }));
    return views;
  }
  const executiveScopes = [...ctx.scopeRules.keys()]
    .filter((scope) => recordShownForScope(ctx, scope))
    .sort();
  const sections = given ?? (await recordSectionsOf(db, ctx, ids));
  for (const id of ids) {
    const section = sections.get(id);
    if (section === undefined || !currentOfficeShown(section)) {
      views.set(id, { shown: false });
      continue;
    }
    views.set(id, {
      shown: true,
      bodyIds: section.bodies
        .filter((body) => bodyStageShown(ctx, body) !== 'off')
        .map((body) => body.id),
      ownWords: ownWordsShown(ctx, ownScopeOf(section)),
      executiveScopes,
    });
  }
  return views;
}

/** The issue ids in order, each once. */
function distinct(ids: readonly string[]): string[] {
  return [...new Set(ids)];
}

/**
 * The issues every person of the call is read on (D-949 item 4): a row takes the viewer's
 * issues up to PERSON_POSITIONS_ROW_MAX, else the office's impact issue; the person page takes every
 * viewer issue, else null, every issue, chosen per person afterwards. The same for every person.
 */
function chosenIssues(input: PersonPositionsInput): string[] | null {
  const viewer = input.publicPage ? [] : distinct(input.viewerIssueIds);
  if (input.mode === 'page') {
    return viewer.length > 0 ? viewer : null;
  }
  if (viewer.length > 0) {
    return viewer.slice(0, PERSON_POSITIONS_ROW_MAX);
  }
  return input.fallbackIssueId === null ? [] : [input.fallbackIssueId];
}

/** The holds and overrides in force on the rows read and on the items the stored summaries cite. */
function changesFor(db: Db, rows: PersonPositionRows): Promise<RecordReadChanges> {
  const cites = rows.summaries.flatMap((summary) => summary.cites);
  const latest = rows.facts.flatMap((row) => (row.latest === null ? [] : [row.latest]));
  return loadRecordChanges(db, {
    measureKeys: [
      ...latest.map((row) => row.measureKey),
      ...cites.flatMap((cite) => (cite.measureKey === null ? [] : [cite.measureKey])),
    ],
    memberVoteKeys: [
      ...latest.flatMap((row) => (row.memberVoteKey === null ? [] : [row.memberVoteKey])),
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
 * The newest row as the changes in force leave it: null when its member vote or its measure's
 * label is held or withdrawn; a member-vote override `set` gives its option.
 */
function shownLatest(row: PositionLatestRow, changes: RecordReadChanges): PositionLatestRow | null {
  const label = changes.labelOverrides.get(row.measureKey);
  if (changes.heldMeasures.has(row.measureKey) || label?.action === 'withdraw') {
    return null;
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

/** The report target and link of the newest row (L-record-item-url); null when it has none. */
function latestUrl(row: PositionLatestRow, personSlug: string, issueId: string): string | null {
  if (row.memberVoteKey !== null) {
    return itemUrl({
      targetType: 'member_vote',
      targetKey: row.memberVoteKey,
      personSlug,
      committeeFecId: null,
      issueId,
    });
  }
  if (row.measureSlug === null) {
    return null;
  }
  return itemUrl({
    targetType: 'measure_label',
    targetKey: row.measureKey,
    personSlug,
    committeeFecId: null,
    measureSlug: row.measureSlug,
  });
}

type EntryInput = {
  personSlug: string;
  view: ShownView;
  facts: PositionFactsRow;
  quote: PositionQuoteRow | undefined;
  summary: PersonPositionRows['summaries'][number] | undefined;
  changes: RecordReadChanges;
};

/**
 * A cited item as the Record section shows it on the issue, with its link and label; null when
 * its body, scope or own words do not show, or it has no link (L-record-item-url). The win path's
 * rule for the same cite.
 */
function shownCiteOf(cite: WinPathSummaryCite, t: EntryInput): ShownCite | null {
  const target = {
    targetKey: cite.key,
    personSlug: t.personSlug,
    committeeFecId: null,
    issueId: t.facts.issueId,
  };
  const bodyShown = cite.bodyId !== null && t.view.bodyIds.includes(cite.bodyId);
  try {
    switch (cite.kind) {
      case 'vote':
      case 'local_vote':
        return bodyShown && cite.identifier !== null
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

/** The issue's stored summary when it is servable (servablePositionSummary); else null. */
function summaryOf(t: EntryInput): PersonPosition['summary'] {
  const row = t.summary;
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

/** One issue's entry, or null when the person has no shown item on it. */
function entryOf(t: EntryInput): PersonPosition | null {
  const { facts } = t;
  const quote =
    t.quote === undefined ||
    t.changes.heldQuotes.has(t.quote.sourceKey) ||
    t.changes.withdrawnQuotes.has(t.quote.sourceKey)
      ? null
      : t.quote;
  const quoteUrl = httpsOrNull(quote?.sourceUrl);
  const ownWords =
    quote === null || quoteUrl === null
      ? null
      : {
          quote: quote.quote,
          sourceUrl: quoteUrl,
          sourceDomain: hostOf(quoteUrl),
          pageDate: quote.pageDate,
        };
  const basis = { votes: facts.votes, bills: facts.bills, statements: ownWords === null ? 0 : 1 };
  if (basis.votes + basis.bills + basis.statements === 0) {
    return null;
  }
  const kept = facts.latest === null ? null : shownLatest(facts.latest, t.changes);
  const url = kept === null ? null : latestUrl(kept, t.personSlug, facts.issueId);
  const latest =
    kept === null || url === null
      ? null
      : {
          kind: kept.kind === 'sponsored' ? ('sponsored' as const) : ('vote' as const),
          identifier: kept.identifier,
          title: kept.title,
          option: kept.option,
          date: kept.date,
          itemUrl: url,
        };
  const summary = summaryOf(t);
  return {
    issueId: facts.issueId,
    topicName: facts.topicName,
    method: summary === null ? 'template' : 'model',
    summary,
    facts: { listedCount: facts.listedCount, latest, ownWords },
    basis,
    recordHref: `/c/${t.personSlug}/record/${facts.issueId}`,
  };
}

/** The shown items an entry rests on. */
function shownItems(entry: PersonPosition): number {
  return entry.basis.votes + entry.basis.bills + entry.basis.statements;
}

/** A person and issue as a map key. */
function pairKey(personId: string, issueId: string): string {
  return `${personId}\u0000${issueId}`;
}

/** The read of a shown person (win path's `recordPerson` with every part). */
function positionPerson(personId: string, view: ShownView): PositionPerson {
  return {
    personId,
    bodyIds: view.bodyIds,
    executiveScopes: view.executiveScopes,
    ownWords: view.ownWords,
  };
}

/**
 * Each person's positions, by person id (every id given has an entry): null when the record of the
 * person's seat or candidacy does not show, else the entries of the chosen issues with a shown item, in the
 * chosen order ([] when none has one). The same rule and shape for every person of a page (D-414
 * rule 7). A fixed number of statements whatever the number of people and issues.
 */
export async function personPositions(
  deps: Deps,
  input: PersonPositionsInput,
): Promise<Map<string, PersonPosition[] | null>> {
  const { db } = deps;
  const slugs = new Map(input.people.map((person) => [person.personId, person.slug]));
  const out = new Map<string, PersonPosition[] | null>([...slugs.keys()].map((id) => [id, null]));
  if (slugs.size === 0) {
    return out;
  }
  const ctx = await resolveRecordContext(deps, input.now);
  const views = await positionViews(db, ctx, [...slugs.keys()], input.sections);
  const shown = [...views].flatMap(([id, view]) => (view.shown ? [[id, view] as const] : []));
  if (shown.length === 0) {
    return out;
  }
  const issueIds = chosenIssues(input);
  const rows = await personPositionRows(db, {
    people: shown.map(([id, view]) => positionPerson(id, view)),
    issueIds,
  });
  const changes = await changesFor(db, rows);
  const facts = new Map(rows.facts.map((row) => [pairKey(row.personId, row.issueId), row]));
  const quotes = new Map<string, PositionQuoteRow>();
  for (const quote of rows.quotes) {
    // One current quote per person and issue; the first by key if the data held two.
    const key = pairKey(quote.personId, quote.issueId);
    if (!quotes.has(key)) {
      quotes.set(key, quote);
    }
  }
  const summaries = new Map(rows.summaries.map((row) => [pairKey(row.personId, row.issueId), row]));
  for (const [personId, view] of shown) {
    const personSlug = slugs.get(personId) ?? '';
    // The issues in the chosen order, or every issue in issues.sort for a logged-out person page.
    const order =
      issueIds ?? rows.facts.filter((row) => row.personId === personId).map((row) => row.issueId);
    const entries = order.flatMap((issueId) => {
      const key = pairKey(personId, issueId);
      const row = facts.get(key);
      const entry =
        row === undefined
          ? null
          : entryOf({
              personSlug,
              view,
              facts: row,
              quote: quotes.get(key),
              summary: summaries.get(key),
              changes,
            });
      return entry === null ? [] : [entry];
    });
    out.set(
      personId,
      issueIds === null
        ? entries
            .filter((entry) => shownItems(entry) >= POSITIONS_MIN_ITEMS)
            .slice(0, PERSON_POSITIONS_PUBLIC_MAX)
        : entries,
    );
  }
  return out;
}

/** The viewer's issue ids, starred first, then issues.sort; [] for no viewer, with no statement. */
export async function viewerPositionIssues(db: Db, viewerId: string | null): Promise<string[]> {
  if (viewerId === null) {
    return [];
  }
  // index: user_issues_pkey, issues_pkey
  const rows = await db.execute<{ issue_id: string }>(
    sql`select ui.issue_id
        from user_issues ui
        join issues i on i.id = ui.issue_id
        where ui.user_id = ${viewerId}::uuid
        order by ui.starred desc, i.sort, ui.issue_id`,
    'objects',
  );
  return rows.map((row) => row.issue_id);
}

/**
 * The positions of the people listed on an office's page for a viewer (null when logged out), as
 * E-OFF-02 lists them: the viewer's issues, else the office's strongest issue (L-impact-office
 * rule 3, the impactIssueId of a page read with no issue chosen).
 */
export async function officeRowPositions(
  deps: Deps,
  input: {
    officeId: string;
    people: readonly { personId: string; slug: string }[];
    viewerId: string | null;
    publicPage: boolean;
    now: Date;
    sections?: ReadonlyMap<string, RecordSection>;
  },
): Promise<Map<string, PersonPosition[] | null>> {
  const viewerIssueIds = input.publicPage
    ? []
    : await viewerPositionIssues(deps.db, input.viewerId);
  const fallbackIssueId =
    viewerIssueIds.length > 0 || input.people.length === 0
      ? null
      : ((await winPathOffices(deps.db, [input.officeId])).get(input.officeId)?.strongestIssueId ??
        null);
  return personPositions(deps, {
    people: input.people,
    viewerIssueIds,
    fallbackIssueId,
    mode: 'row',
    publicPage: input.publicPage,
    now: input.now,
    ...(input.sections === undefined ? {} : { sections: input.sections }),
  });
}
