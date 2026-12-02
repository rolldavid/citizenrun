import { ThumbnailCanvas, buildOfficeThumb, runAgainstAltText } from '@citizenrun/cards';
import type { CanvasColors, CardContext, RunAgainstData } from '@citizenrun/cards';
import type { TFunction } from '@citizenrun/shared';

import type { OfficeEntry } from '@/lib/view-models/common.types';
import type { MediaGridProps } from '@/ui/components/media-grid';
import { presentRowCard } from '@/ui/present/present-row-card';

export type BookmarkCell = Extract<MediaGridProps['cells'][number], { kind: 'canvas' }>;

/**
 * A bookmarked office as a cell of the Bookmarks grid, in both of its forms: the thumbnail, which
 * the grid sizes, and the row card it draws where a cell is too narrow for a canvas (D-521). The
 * link is named by the card's alt text.
 */
export function bookmarkCell(
  entry: OfficeEntry,
  t: TFunction,
  ctx: CardContext,
  colors: CanvasColors,
): BookmarkCell {
  const { office } = entry;
  // An office that comes from a list has no last result with it.
  const data: RunAgainstData = {
    office,
    featuredPerson: office.featuredOfficeholder,
    lastResult: null,
  };
  return {
    kind: 'canvas',
    id: office.id,
    // The grid gives the thumbnail its cell's width.
    canvas: <ThumbnailCanvas model={buildOfficeThumb(data, t, ctx)} colors={colors} width={0} />,
    altText: runAgainstAltText(data, t, ctx),
    href: entry.href,
    row: { ...presentRowCard(office, t, ctx), href: entry.href, testID: 'profile.bookmark-row' },
  };
}

/**
 * `bookmarkCell` for one language, day and theme, keeping each office's cell: an office that is
 * handed in again lays no text out again (D-178).
 */
export function bookmarkCellPresenter(
  t: TFunction,
  ctx: CardContext,
  colors: CanvasColors,
): (entry: OfficeEntry) => BookmarkCell {
  const kept = new Map<string, { entry: OfficeEntry; cell: BookmarkCell }>();
  return (entry) => {
    const before = kept.get(entry.office.id);
    if (
      before !== undefined &&
      before.entry.office === entry.office &&
      before.entry.href === entry.href
    ) {
      return before.cell;
    }
    const cell = bookmarkCell(entry, t, ctx, colors);
    kept.set(entry.office.id, { entry, cell });
    return cell;
  };
}
