import type { CampaignItem, CampaignsPage, FollowChat } from '@citizenrun/shared';

import type { DiscussionSubject } from '@/lib/discuss';

import type { CampaignRow, CampaignsReady } from './campaigns.types';

/** How long typing rests before the search is asked for. */
export const SEARCH_REST_MS = 250;

/** The search as it is sent: trimmed, null when nothing is left. */
export function searchOf(text: string): string | null {
  const trimmed = text.trim().replace(/\s+/gu, ' ');
  return trimmed === '' ? null : trimmed;
}

function subjectOf(item: CampaignItem): DiscussionSubject {
  if (item.kind === 'office') {
    const { id, slug, title, placeName } = item.office;
    return { kind: 'office', id, slug, name: title, place: placeName };
  }
  const { id, slug, name, office } = item.person;
  return { kind: 'person', id, slug, name, place: office?.placeName ?? null };
}

/** The person's own state in the discussion of a row, as the list was read. */
export function chatOf(
  pages: readonly CampaignsPage[],
  { kind, id }: DiscussionSubject,
): FollowChat | undefined {
  return pages
    .flatMap((page) => page.items)
    .find((item) => item.kind === kind && subjectOf(item).id === id)?.chat;
}

/** The rows of the loaded pages. A follow that moved between two pages as they were read stands once. */
export function campaignRows(
  pages: readonly CampaignsPage[],
  openingId: string | null,
): CampaignRow[] {
  const seen = new Set<string>();
  return pages
    .flatMap((page) => page.items)
    .flatMap((item): CampaignRow[] => {
      const subject = subjectOf(item);
      const key = `${subject.kind}:${subject.id}`;
      if (seen.has(key)) return [];
      seen.add(key);
      const href = `${subject.kind === 'office' ? '/office/' : '/c/'}${subject.slug}`;
      return [{ key, item, href, subject, opening: subject.id === openingId }];
    });
}

/** Why there is no row. Follows whose pages are gone say it themselves, unless a search was asked. */
export function noneOf(
  pages: readonly CampaignsPage[],
  rows: readonly CampaignRow[],
  isSearched: boolean,
): CampaignsReady['none'] {
  if (rows.length > 0) return null;
  if (!isSearched && (pages[0]?.unavailable ?? 0) > 0) return null;
  return pages.some((page) => page.hasFollows) ? 'noMatch' : 'nothingFollowed';
}

export function campaignListStatus(input: {
  isFetchingNextPage: boolean;
  isFetchNextPageError: boolean;
  hasNextPage: boolean;
}): CampaignsReady['list']['status'] {
  if (input.isFetchingNextPage) return 'loadingMore';
  if (input.isFetchNextPageError) return 'moreFailed';
  return input.hasNextPage ? 'ready' : 'end';
}
