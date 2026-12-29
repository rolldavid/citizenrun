import { parseSafeUrl, SOURCE_URL_MAX, soleRunOf } from '@citizenrun/shared';
import type {
  CampaignLinkView,
  FinanceReportView,
  Issue,
  OfficeDetail,
  OfficeSummary,
  PersonPosition,
  WinPath,
  WinProof,
} from '@citizenrun/shared';

import { proofOf } from './depth';
import type {
  ObligationView,
  PositionView,
  RunDepth,
  SupportLink,
  SupportLinks,
  ViewerIssue,
  WinFacts,
  WinHeadlineEntry,
  WinLineView,
  WinLinkView,
  WinPartView,
  WinSource,
} from './win.types';

// The one mapper from the API's win path, win line, positions, finance reports and campaign links
// (D-943, D-945, D-948). A field the API renames is fixed here alone; a fact it does not send stays
// null, never guessed; a part it sends `not_shown` is dropped, since switched off is not unknown.

/** The test ids of the block, the person rows and the sort chips, as the screens and journeys name them. */
export const WIN_TEST_IDS = {
  officeWinPath: 'office.win-path',
  officeWinPart: 'office.win-part',
  officePersonOpen: 'office.person-open',
  officePosition: 'office.position',
  officeSupport: 'office.support',
  exploreSortChip: 'explore.sort-chip',
} as const;

/** A WinProof as a source; null when it names neither a page nor a time. */
function sourceOf(proof: WinProof | null | undefined): WinSource | null {
  if (proof === null || proof === undefined) {
    return null;
  }
  if (proof.sourceUrl === null && proof.checkedAt === null) {
    return null;
  }
  return { sourceUrl: proof.sourceUrl, checkedAt: proof.checkedAt };
}

/** The part's state, or null for a part the API sends `not_shown`. */
function stateOf(status: WinPath['result']['status']): 'known' | 'unknown' | null {
  switch (status) {
    case 'known':
      return 'known';
    case 'not_known':
      return 'unknown';
    case 'not_shown':
      return null;
    default:
      // A status this build does not know is not drawn.
      return null;
  }
}

/** The external links of the record part's newest items, each once. */
function recordLinks(record: WinPath['record']): WinLinkView[] {
  const seen = new Set<string>();
  const links: WinLinkView[] = [];
  for (const topic of record.topics) {
    for (const row of topic.latest) {
      for (const link of row.links) {
        if (seen.has(link.url) || parseSafeUrl(link.url, SOURCE_URL_MAX) === null) {
          continue;
        }
        seen.add(link.url);
        links.push({ url: link.url, host: link.host });
      }
    }
  }
  return links;
}

/** The source of the last result: the retention vote's when it is the newer, else the general's. */
function resultSource(part: WinPath['result']): WinSource | null {
  if (part.retention !== null) {
    return sourceOf(part.retention.proof);
  }
  const { general } = part;
  return general === null
    ? null
    : sourceOf({ sourceUrl: general.sourceUrl, checkedAt: general.checkedAt });
}

type WinOffice = Pick<OfficeDetail, 'winPath' | 'fieldMeta'>;

/** The shown parts of the win path, in the API's order. */
export function winPartsOf(office: WinOffice): WinPartView[] {
  const path = office.winPath;
  const parts: WinPartView[] = [];
  const result = stateOf(path.result.status);
  if (result !== null) {
    parts.push({
      key: 'last_result',
      state: result,
      facts: path.result,
      source: resultSource(path.result),
      // A result carries its source and date but no FieldMeta.
      proof: null,
      conflict: path.result.conflict,
      whereWeLook: path.result.checkUrl,
      links: [],
    });
  }
  const votes = stateOf(path.votes.status);
  if (votes !== null) {
    parts.push({
      key: 'votes_to_win',
      state: votes,
      facts: path.votes,
      source: sourceOf(path.votes.proof),
      proof: null,
      conflict: false,
      whereWeLook: path.votes.checkUrl,
      links: [],
    });
  }
  const money = stateOf(path.money.status);
  if (money !== null) {
    parts.push({
      key: 'money',
      state: money,
      facts: path.money,
      source: sourceOf(path.money.holders[0]?.proof),
      proof: null,
      conflict: false,
      whereWeLook: path.money.checkUrl,
      links: [],
    });
  }
  const record = stateOf(path.record.status);
  if (record !== null) {
    parts.push({
      key: 'record',
      state: record,
      facts: path.record,
      // Each record item carries its own link; the part as a whole has no one source.
      source: null,
      proof: null,
      conflict: false,
      whereWeLook: path.record.checkUrl,
      links: recordLinks(path.record),
    });
  }
  const ballot = stateOf(path.ballot.status);
  if (ballot !== null) {
    parts.push({
      key: 'ballot',
      state: ballot,
      facts: path.ballot,
      source: sourceOf(path.ballot.proof),
      // The deadline's full proof, with its age and any disagreeing source (D-944, D-945).
      proof: proofOf(office.fieldMeta.filingDeadline),
      conflict: path.ballot.conflict,
      whereWeLook: path.ballot.checkUrl,
      links: [],
    });
  }
  return parts;
}

/** Whether the result part gives the headline a sentence: a retention vote, an unopposed win or a margin. */
function resultSpeaks(part: WinPath['result']): boolean {
  if (part.status !== 'known') {
    return false;
  }
  if (part.retention !== null) {
    return true;
  }
  const { general } = part;
  return general !== null && (soleRunOf(general) !== null || general.marginVotes !== null);
}

/** Whether the money part gives the headline a sentence: the first holder's total is known. */
function moneySpeaks(part: WinPath['money']): boolean {
  const holder = part.holders[0];
  return part.status === 'known' && (holder?.kinds?.totalReceiptsCents ?? null) !== null;
}

/** Whether the record part gives the headline a sentence: a named holder with a topic. */
function recordSpeaks(part: WinPath['record']): boolean {
  return part.status === 'known' && part.name !== null && part.topics.length > 0;
}

/**
 * The headline's sentences as L-win-path joins them (the last result, the first holder's money,
 * the record on the viewer's first issue, the filing deadline), each with its part's source. A part
 * the API sends `not_shown` gives no sentence. The API sends the record's topics in the viewer's
 * order, so the first is the viewer's first issue.
 */
export function winHeadlineOf(office: WinOffice): WinHeadlineEntry[] {
  const path = office.winPath;
  const parts = winPartsOf(office);
  const proofOfKey = (key: WinHeadlineEntry['key']): WinHeadlineEntry => {
    const part = parts.find((each) => each.key === key);
    return { key, source: part?.source ?? null, proof: part?.proof ?? null };
  };
  const entries: WinHeadlineEntry[] = [];
  if (resultSpeaks(path.result)) {
    entries.push(proofOfKey('last_result'));
  }
  if (moneySpeaks(path.money)) {
    entries.push(proofOfKey('money'));
  }
  if (recordSpeaks(path.record)) {
    // The sentence names the newest item of the first topic: its own link is its source.
    const link = path.record.topics[0]?.latest[0]?.links[0];
    const entry = proofOfKey('record');
    entries.push(
      link === undefined ? entry : { ...entry, source: { sourceUrl: link.url, checkedAt: null } },
    );
  }
  if (path.ballot.status === 'known' && path.ballot.deadline !== null) {
    entries.push(proofOfKey('ballot'));
  }
  return entries;
}

/** The win block's facts for an office page. */
export function winFactsOf(
  office: WinOffice & Pick<OfficeDetail, 'seats' | 'seatsKnown' | 'title'>,
): WinFacts {
  const { record } = office.winPath;
  return {
    path: office.winPath,
    office: { seats: office.seats, seatsKnown: office.seatsKnown, title: office.title },
    headline: winHeadlineOf(office),
    parts: winPartsOf(office),
    holderRecord: record.status === 'not_shown' ? null : record.topics,
  };
}

/** The card line of an office, money and record clauses included as sent; null when it says nothing. */
export function winLineOf(summary: Pick<OfficeSummary, 'winLine' | 'seats'>): WinLineView | null {
  const line = summary.winLine;
  const empty =
    line.result === null &&
    line.turnout === null &&
    line.votes === null &&
    line.ballot === null &&
    line.money === null &&
    line.record === null;
  if (empty) {
    return null;
  }
  const sources: WinSource[] = [];
  for (const proof of [line.money?.proof, line.record?.proof]) {
    const source = sourceOf(proof);
    if (source !== null) {
      sources.push(source);
    }
  }
  return { line, seats: summary.seats, sources };
}

/** Whether an entry has anything to say: a model summary, or a template with an item or words. */
function hasSummary(position: PersonPosition): boolean {
  if (position.method === 'model') {
    return position.summary !== null;
  }
  const { facts } = position;
  return facts.latest !== null || facts.ownWords !== null || facts.listedCount > 0;
}

function positionView(position: PersonPosition, starred: boolean): PositionView {
  const { summary, facts } = position;
  const quotes =
    summary !== null
      ? summary.quotes.map((quote) => ({ text: quote.quote, sourceUrl: quote.sourceUrl }))
      : facts.ownWords === null
        ? []
        : [{ text: facts.ownWords.quote, sourceUrl: facts.ownWords.sourceUrl }];
  return {
    issueId: position.issueId,
    topicName: position.topicName,
    starred,
    method: position.method,
    summary: position.method === 'model' ? summary : null,
    facts,
    basis: position.basis,
    quotes,
    generatedAt: position.method === 'model' ? (summary?.generatedAt ?? null) : null,
    recordHref: position.recordHref,
  };
}

/**
 * A person's positions on the viewer's issues: starred first, then in the issues' own order
 * (`issues.sort`), else in the viewer's; an issue with nothing to summarize is left out. With no
 * viewer issue (signed out), the issues the API chose stay in its order. null stays null: the
 * person's Record section does not show.
 */
export function positionsOf(
  list: readonly PersonPosition[] | null,
  viewerIssues: readonly ViewerIssue[],
  issues: readonly Pick<Issue, 'id' | 'sort'>[] = [],
): PositionView[] | null {
  if (list === null) {
    return null;
  }
  const kept = list.filter(hasSummary);
  if (viewerIssues.length === 0) {
    return kept.map((position) => positionView(position, false));
  }
  const viewerOrder = new Map(viewerIssues.map((issue, index) => [issue.issueId, index]));
  const starred = new Set(
    viewerIssues.filter((issue) => issue.starred).map((each) => each.issueId),
  );
  const sortOf = new Map(issues.map((issue) => [issue.id, issue.sort]));
  const rank = (issueId: string): [number, number, number] => [
    starred.has(issueId) ? 0 : 1,
    sortOf.get(issueId) ?? Number.POSITIVE_INFINITY,
    viewerOrder.get(issueId) ?? Number.POSITIVE_INFINITY,
  ];
  return kept
    .filter((position) => viewerOrder.has(position.issueId))
    .map((position) => ({ position, rank: rank(position.issueId) }))
    .sort((a, b) => a.rank[0] - b.rank[0] || a.rank[1] - b.rank[1] || a.rank[2] - b.rank[2])
    .map(({ position }) => positionView(position, starred.has(position.issueId)));
}

function obligationView(report: FinanceReportView): ObligationView {
  return {
    name: report.name,
    dueOn: report.dueOn,
    periodStart: report.periodStart,
    periodEnd: report.periodEnd,
    filedWith: report.filedWith,
    agencyName: report.agencyName,
    citation: report.citation,
    sourceUrl: report.sourceUrl,
    quote: report.quote,
    disputed: report.calendarAgrees === false,
    calendarSourceUrl: report.calendarSourceUrl,
    checkedAt: report.checkedAt,
    confidence: report.confidence,
  };
}

/**
 * How to run an office: its ballot-access steps (not sent by the API yet, so null), its run plan,
 * and the reports due after filing in the API's order. No report known is null, not "none due".
 */
export function runDepthOf(office: Pick<OfficeDetail, 'winPath' | 'financeReports'>): RunDepth {
  return {
    steps: null,
    runPlanHref: office.winPath.ballot.runPlanHref,
    afterFiling:
      office.financeReports.length === 0 ? null : office.financeReports.map(obligationView),
  };
}

function supportLink(link: CampaignLinkView): SupportLink | null {
  const safe = parseSafeUrl(link.url, SOURCE_URL_MAX);
  if (safe === null) {
    return null;
  }
  return {
    url: safe.url,
    host: safe.domain,
    sourceKind: link.sourceKind,
    sourceUrl: link.sourceUrl,
    checkedAt: link.checkedAt,
    reachable: link.reachable,
  };
}

/**
 * A campaign's own site and its donation and volunteer pages, the first of each kind as sent; null
 * when it has none an app may open.
 */
export function supportLinksOf(
  candidacy: { campaignLinks: readonly CampaignLinkView[] } | null,
): SupportLinks | null {
  if (candidacy === null) {
    return null;
  }
  const first = (kind: CampaignLinkView['kind']): SupportLink | null => {
    for (const link of candidacy.campaignLinks) {
      if (link.kind === kind) {
        const shown = supportLink(link);
        if (shown !== null) {
          return shown;
        }
      }
    }
    return null;
  };
  const links = { site: first('website'), donate: first('donate'), volunteer: first('volunteer') };
  return links.site === null && links.donate === null && links.volunteer === null ? null : links;
}
