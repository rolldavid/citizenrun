import { describe, expect, it } from 'vitest';

import { size } from '@/ui/tokens';

import {
  breakpointFor,
  canvasWidthWithin,
  cardMediaWidth,
  gridColumnsFor,
  layoutFor,
} from './use-breakpoint';

function at(width: number, height = 800, fontScale = 1, topBarHeight = 0) {
  return layoutFor({ width, height, fontScale, topBarHeight });
}

describe('breakpoints and layout', () => {
  it('breakpointFor', () => {
    expect(breakpointFor(599)).toBe('compact');
    expect(breakpointFor(600)).toBe('medium');
    expect(breakpointFor(1023)).toBe('medium');
    expect(breakpointFor(1024)).toBe('expanded');
  });

  it('360 by 740 at font scale 1', () => {
    const layout = at(360, 740);
    expect(layout.breakpoint).toBe('compact');
    expect(layout.gutter).toBe(16);
    // A feed card stands the feed gap inside each edge, and its canvas is as wide as the card.
    expect(layout.mainWidth).toBe(360);
    expect(layout.feedColumnWidth).toBe(360);
    expect(layout.canvasWidth).toBe(336);
    expect(layout.isNarrow).toBe(true);
    expect(layout.isTight).toBe(false);
  });

  it('the gutter widens at 380', () => {
    expect(at(379).gutter).toBe(16);
    expect(at(379).isNarrow).toBe(true);
    expect(at(380).gutter).toBe(24);
    expect(at(380).isNarrow).toBe(false);
  });

  it('820 by 1180', () => {
    const layout = at(820, 1180);
    expect(layout.breakpoint).toBe('medium');
    expect(layout.mainWidth).toBe(748);
    expect(layout.feedColumnWidth).toBe(630);
    expect(layout.canvasWidth).toBe(630);
    expect(layout.showsRightColumn).toBe(false);
    expect(layout.showsFeedAside).toBe(false);
  });

  it('1024 by 768: the feed column stands alone', () => {
    const layout = at(1024, 768);
    expect(layout.breakpoint).toBe('expanded');
    expect(layout.mainWidth).toBe(804);
    // Beside the right column a card would be 388 wide, so the right column leaves.
    expect(layout.showsFeedAside).toBe(false);
    expect(layout.feedColumnWidth).toBe(630);
    expect(layout.canvasWidth).toBe(630);
    // A page keeps its action card at every expanded width.
    expect(layout.showsRightColumn).toBe(true);
  });

  it('the right column leaves before a card is narrower than 500', () => {
    // 220 of rail, a gutter of 24 at each side, a gap of 48 and 320 of right column leave 512 at 1148.
    expect(at(1147).showsFeedAside).toBe(false);
    expect(at(1147).feedColumnWidth).toBe(630);
    expect(at(1148).showsFeedAside).toBe(true);
    expect(at(1148).feedColumnWidth).toBe(512);
    expect(at(1236).showsFeedAside).toBe(true);
    expect(at(1236).feedColumnWidth).toBe(600);
    for (let width = 1024; width <= 1400; width += 1) {
      const layout = at(width);
      expect(layout.feedColumnWidth, String(width)).toBeGreaterThanOrEqual(500);
      expect(layout.feedColumnWidth, String(width)).toBeLessThanOrEqual(630);
      // The column, its gaps and the right column never ask for more than is right of the rail.
      const asked = layout.showsFeedAside
        ? 24 + layout.feedColumnWidth + 48 + 320 + 24
        : layout.feedColumnWidth;
      expect(asked, String(width)).toBeLessThanOrEqual(layout.mainWidth);
    }
  });

  it('the feed column is 630 from 1266 up', () => {
    expect(at(1265).feedColumnWidth).toBe(629);
    expect(at(1266).feedColumnWidth).toBe(630);
    expect(at(1280, 720).feedColumnWidth).toBe(630);
  });

  it('1440 by 900', () => {
    const layout = at(1440, 900);
    expect(layout.mainWidth).toBe(1220);
    expect(layout.feedColumnWidth).toBe(630);
    expect(layout.canvasWidth).toBe(630);
    expect(layout.showsRightColumn).toBe(true);
    expect(layout.showsFeedAside).toBe(true);
  });

  it('at 1920 the content slot is everything right of the rail', () => {
    expect(at(1920, 1080).mainWidth).toBe(1700);
    expect(at(1920, 1080).feedColumnWidth).toBe(630);
    expect(at(2560, 1440).feedColumnWidth).toBe(630);
  });

  it('a card is as wide as its column whatever the height of the window', () => {
    for (const width of [1024, 1236, 1280, 1440, 1920, 2560]) {
      for (const height of [0, 200, 448, 720, 768, 800, 900, 1080, 1440]) {
        for (const topBarHeight of [0, 44]) {
          const layout = at(width, height, 1, topBarHeight);
          expect(layout.canvasWidth, `${String(width)}x${String(height)}`).toBe(
            layout.feedColumnWidth,
          );
          expect(layout.feedColumnWidth).toBe(at(width, 900).feedColumnWidth);
        }
      }
    }
  });

  it('the free height is the window less the top bar', () => {
    expect(at(1440, 900).freeHeight).toBe(900);
    expect(at(1440, 900, 1, 44).freeHeight).toBe(856);
    expect(at(1440, 20, 1, 44).freeHeight).toBe(0);
  });

  it("a post's media leaves its card's actions in the window", () => {
    // The header, the picture, the row of actions and the room round them fill the window at most.
    const room = 24 + 52 + 60 + 12;
    for (const height of [800, 900, 1000]) {
      const layout = at(1440, height);
      const width = cardMediaWidth(layout, layout.canvasWidth);
      expect(width / (4 / 5) + room, String(height)).toBeLessThanOrEqual(height);
      expect(width, String(height)).toBeGreaterThanOrEqual(500);
    }
    // In a high window it is the card less its inset, and in a low one never under a card's least.
    expect(cardMediaWidth(at(1440, 1200), 630)).toBe(614);
    expect(cardMediaWidth(at(1440, 500), 630)).toBe(500);
    // A square picture is lower, so it stays wider.
    expect(cardMediaWidth(at(1440, 800), 630, 1)).toBe(614);
    // A phone's picture is as wide as its card allows, whatever the height.
    expect(cardMediaWidth(at(390, 500), 366)).toBe(350);
  });

  it('canvasWidthWithin holds a 4:5 box inside a height', () => {
    const layout = at(1440, 800);
    // Four fifths of the room, in whole points, while that is under a canvas of the feed.
    expect(canvasWidthWithin(layout, 720)).toBe(576);
    expect(canvasWidthWithin(layout, 641)).toBe(512);
    // With room to spare it is a canvas of the feed, and no wider.
    expect(canvasWidthWithin(layout, 787.5)).toBe(630);
    expect(canvasWidthWithin(layout, 5000)).toBe(630);
    expect(canvasWidthWithin(at(820, 1180), 5000)).toBe(630);
    // With none it is the narrowest a canvas is drawn at.
    expect(canvasWidthWithin(layout, 0)).toBe(179);
    expect(canvasWidthWithin(layout, -100)).toBe(179);
    expect(canvasWidthWithin(layout, 224)).toBe(179);
    expect(canvasWidthWithin(layout, 225)).toBe(180);
  });

  it('a compact canvas is the safe width less the feed gap at each side', () => {
    // The worked widths: 336 at 360, 366 at 390, 406 at 430.
    expect(at(360, 740).canvasWidth).toBe(336);
    expect(at(390, 844).canvasWidth).toBe(366);
    expect(at(430, 932).canvasWidth).toBe(406);
    expect(at(599, 932).canvasWidth).toBe(575);
    const layout = layoutFor({
      width: 430,
      height: 932,
      fontScale: 1,
      topBarHeight: 0,
      sideInsets: { left: 0, right: 28 },
    });
    expect(layout.width).toBe(430);
    expect(layout.breakpoint).toBe('compact');
    expect(layout.mainWidth).toBe(402);
    expect(layout.feedColumnWidth).toBe(402);
    expect(layout.canvasWidth).toBe(378);
    // The gutter and the breakpoint go by the window, as before.
    expect(layout.gutter).toBe(24);

    const both = layoutFor({
      width: 390,
      height: 844,
      fontScale: 1,
      topBarHeight: 0,
      sideInsets: { left: 47, right: 21 },
    });
    expect(both.canvasWidth).toBe(298);
    // No insets, given or left out, is the whole window less the two gaps.
    expect(at(390, 844).canvasWidth).toBe(366);
    expect(
      layoutFor({
        width: 390,
        height: 844,
        fontScale: 1,
        topBarHeight: 0,
        sideInsets: { left: 0, right: 0 },
      }),
    ).toEqual(at(390, 844));
  });

  it('a wide grid takes a third tile a row from 1584 and a fourth from 1800', () => {
    expect([1024, 1583, 1584, 1799, 1800, 2560].map(gridColumnsFor)).toEqual([2, 2, 3, 3, 4, 4]);
    expect(at(1280, 720).resultsWidth).toBe(488);
    expect(at(1440, 900).resultsWidth).toBe(488);
    expect(at(1600, 900).resultsWidth).toBe(664);
    // From 1440 the map beside the results holds the whole country at its first zoom.
    for (const width of [1440, 1583, 1584, 1799, 1800, 2560]) {
      const { resultsWidth } = at(width, 900);
      expect(width - size.rail - resultsWidth, String(width)).toBeGreaterThanOrEqual(700);
    }
    expect(at(1920, 1080).resultsWidth).toBe(880);
  });

  it('isTight', () => {
    expect(at(360, 740, 1.15).isTight).toBe(true);
    expect(at(360, 740, 1.14).isTight).toBe(false);
    expect(at(380, 740, 1.3).isTight).toBe(false);
  });
});
