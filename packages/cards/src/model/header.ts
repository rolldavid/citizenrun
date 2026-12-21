import { assertNever, isIssueId } from '@citizenrun/shared';
import type { CarouselScope, OfficeSummary, TFunction } from '@citizenrun/shared';
import { camelKey } from './keys.ts';
import { levelLabel } from './office-text.ts';

// CARD-shell: the lines of a card's header, button and meta block that no canvas draws.

/** The most issues a match line names. */
const MATCHES_MAX = 2;

/**
 * The short names of the viewer's issues an office decides, in the office's own order, two at
 * most. An issue this build does not know has no short name, so it is no match.
 */
function matchingIssueNames(
  office: OfficeSummary,
  viewerIssueIds: readonly string[] | null,
  t: TFunction,
): string[] {
  const mine = new Set(viewerIssueIds ?? []);
  return office.issues
    .map((entry) => entry.issueId)
    .filter((id) => mine.has(id) && isIssueId(id))
    .slice(0, MATCHES_MAX)
    .map((id) => t(`common:issueShort.${camelKey(id)}`));
}

/**
 * The second line of an office card's header: the viewer's issues the office decides, in the
 * office's own order, two at most; the level label when none match or nobody is signed in
 * (`viewerIssueIds` null). An office whose district is not exact says so instead.
 */
export function issueMatchLine(
  office: OfficeSummary,
  viewerIssueIds: readonly string[] | null,
  t: TFunction,
): string {
  if (office.district.geometryQuality !== 'exact') {
    return t('cards:header.mayIncludeYou');
  }
  const [first, second] = matchingIssueNames(office, viewerIssueIds, t);
  if (first === undefined) {
    return levelLabel(office.level, t);
  }
  if (second === undefined) {
    return t('cards:header.matchesOne', { issue: first });
  }
  return t('cards:header.matchesTwo', { first, second });
}

/**
 * Header line 2 of a carousel page: the position, then the issue match. `page` is 1-based and
 * `pages` counts the title page; `office` null is the title page. An office whose district is not
 * exact keeps its position and says so.
 */
export function carouselHeaderLine(
  office: OfficeSummary | null,
  viewerIssueIds: readonly string[] | null,
  page: number,
  pages: number,
  t: TFunction,
): string {
  if (office === null) {
    return t('cards:header.pageOnly', { page, pages });
  }
  if (office.district.geometryQuality !== 'exact') {
    return t('cards:header.pageMayIncludeYou', { page, pages });
  }
  const [first, second] = matchingIssueNames(office, viewerIssueIds, t);
  if (first === undefined) {
    return t('cards:header.pageOnly', { page, pages });
  }
  if (second === undefined) {
    return t('cards:header.pageMatchesOne', { page, pages, issue: first });
  }
  return t('cards:header.pageMatchesTwo', { page, pages, first, second });
}

/** The one button of a title page: "See the 5 offices", or "See the states" on a Nationwide story. */
export function titlePageActionLabel(
  item: { type: 'issue_spotlight' | 'paid_offices' | 'nationwide_story'; officeCount: number },
  t: TFunction,
): string {
  switch (item.type) {
    case 'nationwide_story':
      return t('cards:action.seeStates');
    case 'issue_spotlight':
    case 'paid_offices':
      return t('cards:action.seeOffices', { count: item.officeCount });
    default:
      return assertNever(item.type);
  }
}

/** The scope sentence of a title page's meta block and pager note. */
export function carouselScopeLine(scope: CarouselScope, t: TFunction): string {
  switch (scope) {
    case 'districts':
      return t('cards:scope.districts');
    case 'state':
      return t('cards:scope.state');
    case 'nation':
      return t('cards:scope.nation');
    default:
      return assertNever(scope);
  }
}
