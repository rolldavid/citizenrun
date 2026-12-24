import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { breakpoints, size, space, textScale, windowFrom } from '@/ui/tokens';

export type LandingLayout = {
  form: 'compact' | 'medium' | 'expanded';
  /** The room at each side of the content. */
  side: number;
  /** The width of the content between its sides. */
  content: number;
  /** The office card stands under the words, not beside them. */
  stacked: boolean;
  card: number;
  /** How far the card hangs below the hero. */
  ride: number;
  /** The width of the words beside the card. */
  words: number;
  /** Between the words and the card, and between the race's words and its pictures. */
  gap: number;
  /**
   * The columns under the row of three tiles where it stands still: the tiles take the last three, and
   * the words of the row the ones before them. Null where the row scrolls sideways.
   */
  columns: 3 | 4 | 5 | null;
  tileGap: number;
  /** The width of one tile of the row. */
  tile: number;
  /** Larger text on a phone: only the mark of the lockup fits. */
  largeText: boolean;
};

/** The offices of the page beside the featured one. */
export const SOON_TILES = 3;

function clamp(low: number, value: number, high: number): number {
  return Math.min(Math.max(low, value), high);
}

/** The measures of the landing page for a window. Pure. */
export function landingLayout(input: {
  width: number;
  height: number;
  scale: number;
}): LandingLayout {
  const { width, height, scale } = input;
  const form =
    width < breakpoints.medium ? 'compact' : width < breakpoints.expanded ? 'medium' : 'expanded';
  const side = size.landing.side[form];
  const most = width >= windowFrom.four ? size.landingMax.wide : size.landingMax.base;
  const content = Math.min(most, width - 2 * side);
  const { min, max, besideCanvas } = size.landing.card;
  const beside = form === 'expanded' ? clamp(min, (height - besideCanvas) * (4 / 5), max) : min;
  const gap =
    form === 'medium' ? space.x8 : columnsFor(width) === 5 ? 2 * space.x8 : space.x8 + space.x2;
  const room = content - beside - gap;
  // The words are never set narrower than the card beside them can be.
  const stacked =
    form === 'compact' || room < min || (form === 'medium' && scale >= textScale.tightFrom);
  const card = stacked ? Math.min(width - 2 * space.x3, max) : beside;
  const tileGap = form === 'compact' ? space.x2 : space.x3;
  const least = size.landing.tile[form === 'compact' ? 'compact' : 'medium'];
  const columns =
    form === 'expanded'
      ? columnsFor(width)
      : SOON_TILES * least + (SOON_TILES - 1) * tileGap <= content
        ? SOON_TILES
        : null;
  return {
    form,
    side,
    content,
    stacked,
    card,
    ride: size.landing.ride[stacked ? 'compact' : form],
    words: stacked ? Math.min(content, size.landing.text) : Math.min(room, size.landing.text),
    gap,
    columns,
    tileGap,
    tile: columns === null ? least : (content - tileGap * (columns - 1)) / columns,
    largeText: form === 'compact' && scale >= textScale.tightFrom,
  };
}

function columnsFor(width: number): 4 | 5 {
  return width >= size.landing.fiveFrom ? 5 : 4;
}

export function useLandingLayout(): LandingLayout {
  const { width, freeHeight, fontScale } = useBreakpoint();
  const { textScale: chosen } = useTheme();
  return landingLayout({ width, height: freeHeight, scale: Math.max(fontScale, chosen) });
}
