import { parseSafeUrl, SOURCE_URL_MAX } from '@citizenrun/shared';
import type { CampaignLinkView, Issue, OfficeSummary, PersonPosition } from '@citizenrun/shared';
import type { OfficeLine } from '@citizenrun/shared/win-path';

import type { PositionView, SupportLink, SupportLinks, ViewerIssue } from './win.types';

// The one mapper from the API's win line, positions and campaign links (D-943, D-945, D-948). A field
// the API renames is fixed here alone; a fact it does not send stays null, never guessed.

/**
 * The card line of an office: what is of the office alone. The money and the record of the person who
 * holds it stand on that person's page, so they never reach a line (D-1179). Null when it says nothing.
 */
export function winLineOf({ winLine }: Pick<OfficeSummary, 'winLine'>): OfficeLine | null {
  const { result, turnout, votes, ballot } = winLine;
  return result === null && turnout === null && votes === null && ballot === null
    ? null
    : { result, turnout, votes, ballot };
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
