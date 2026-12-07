// Watched registration pages (DL-S2B): the daily crawl's change events
// (DL-S1B, `readChangeEvents`) of the pages that list candidates or campaign-finance registrations,
// read for every state and reported as `registration_page_changed` by `filings publish`. Report
// only: a changed page is never parsed into a filing here.
import { readChangeEvents } from '../crawl/change-events.ts';
import type { ChangeEvent, CrawlCategory, WatchedPageKind } from '../crawl/change-events.ts';
import { allCrawlStates } from '../crawl/daily.ts';
import type { RunContext } from '../lib/runner.ts';

/** The page kinds whose changes are registration changes. */
export const REGISTRATION_PAGE_KINDS: ReadonlySet<WatchedPageKind> = new Set<WatchedPageKind>([
  'candidate_list_page',
  'finance',
]);

/**
 * The event kinds that are a change of the page: `new` is the first check of a page (or its
 * return after it was gone), a baseline and not a change.
 */
const CHANGE_KINDS: ReadonlySet<ChangeEvent['kind']> = new Set<ChangeEvent['kind']>([
  'changed',
  'gone',
]);

/** One registration page that changed on one UTC day; it carries the host and never the path. */
export interface RegistrationPageChange {
  readonly state: string;
  readonly site_key: string;
  readonly category: CrawlCategory;
  readonly page_kind: WatchedPageKind;
  readonly host: string;
  readonly kind: 'changed' | 'gone';
  readonly day: string; // 'YYYY-MM-DD', the UTC day of `observed_at`
  readonly observed_at: string; // the day's first change event of the page
}

function byText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Every state's (and `US`'s) change events from `since` (a UTC day) to the run's day of the pages
 * of kind `candidate_list_page` or `finance`, one entry per page and UTC day: two events of one
 * page on one day count once, the earlier kept. Sorted by state, day, site key, page kind, host.
 */
export async function watchedRegistrationChanges(
  ctx: RunContext,
  since: string,
): Promise<RegistrationPageChange[]> {
  const byPageDay = new Map<string, RegistrationPageChange>();
  for (const state of allCrawlStates()) {
    for await (const event of readChangeEvents(ctx, state, since)) {
      if (!REGISTRATION_PAGE_KINDS.has(event.page_kind) || !CHANGE_KINDS.has(event.kind)) {
        continue;
      }
      const day = event.observed_at.slice(0, 10);
      const key = `${event.url}\n${day}`;
      const seen = byPageDay.get(key);
      if (seen !== undefined && seen.observed_at <= event.observed_at) {
        continue;
      }
      byPageDay.set(key, {
        state: event.state,
        site_key: event.site_key,
        category: event.category,
        page_kind: event.page_kind,
        host: event.host,
        kind: event.kind === 'gone' ? 'gone' : 'changed',
        day,
        observed_at: event.observed_at,
      });
    }
  }
  return [...byPageDay.values()].sort(
    (a, b) =>
      byText(a.state, b.state) ||
      byText(a.day, b.day) ||
      byText(a.site_key, b.site_key) ||
      byText(a.page_kind, b.page_kind) ||
      byText(a.host, b.host) ||
      byText(a.observed_at, b.observed_at),
  );
}
