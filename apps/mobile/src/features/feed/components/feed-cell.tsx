import { assertNever } from '@citizenrun/shared';
import { useState } from 'react';
import type { JSX } from 'react';

import { navigateTo } from '@/lib/navigation';

import type { HomeData } from '../view-models/home.types';

import { FeedItemShortcuts } from './feed-item-shortcuts';
import { FeedItemView, rowKey } from './feed-items';
import type { FeedItemViewProps, Row } from './feed-items';

/** What Enter, L and B do on one feed item; a null member is a key the item does not answer. */
export type FeedItemKeys = {
  open: (() => void) | null;
  like: (() => void) | null;
  bookmark: (() => void) | null;
};

/**
 * The keys of a feed item, or null for an item with no box that opens a page and nothing to like
 * or bookmark. Enter does what a press on the box does, in the same order: the feed is told, then
 * the page opens. `page` is the page a carousel shows: 0 is its title page, whose box only pages.
 */
export function feedItemKeys(row: Row, page: number, data: HomeData): FeedItemKeys | null {
  const key = rowKey(row);
  switch (row.kind) {
    case 'own':
    case 'post': {
      const { post } = row;
      return {
        open: () => {
          // The viewer's new post is not an item of the feed yet: its press reports nothing.
          if (row.kind === 'post') data.onOpenItem(key, null);
          navigateTo(post.href);
        },
        // A post that is still being prepared draws no action row, so it has nothing to like.
        like: post.post.status === 'processing' ? null : post.onToggleLike,
        bookmark: null,
      };
    }
    case 'office':
      return {
        open: () => {
          data.onOpenItem(key, null);
          navigateTo(row.boxHref);
        },
        like: null,
        bookmark: row.office.actions.onToggleBookmark,
      };
    case 'carousel': {
      const office = page > 0 ? row.offices[page - 1] : undefined;
      if (office === undefined) return { open: null, like: null, bookmark: null };
      return {
        open: () => {
          data.onOpenItem(key, office.office.id);
          navigateTo(office.href);
        },
        like: null,
        bookmark: office.actions.onToggleBookmark,
      };
    }
    case 'suggestions':
    case 'prompt':
      return null;
    default:
      return assertNever(row);
  }
}

export type FeedCellProps = Omit<FeedItemViewProps, 'onCarouselPage'> & {
  /** Whether Home is the screen in front: a covered Home answers no key. */
  screenFocused: boolean;
};

/**
 * One item of the feed with its keys. The page a carousel shows is the one state kept here, under
 * the item's key: a recycled cell holds another item's page, which is not this item's, so another
 * set starts on its title page (D-178). Nothing the list lays out depends on it.
 */
export function FeedCell({ screenFocused, ...view }: FeedCellProps): JSX.Element {
  const { row, data, offline } = view;
  const key = rowKey(row);
  const [shown, setShown] = useState({ key, page: 0 });
  const page = shown.key === key ? shown.page : 0;
  const keys = feedItemKeys(row, page, data);
  return (
    <>
      <FeedItemView
        {...view}
        onCarouselPage={(index) => {
          setShown({ key, page: index });
        }}
      />
      {keys === null ? null : (
        <FeedItemShortcuts {...keys} writesEnabled={!offline} screenFocused={screenFocused} />
      )}
    </>
  );
}
