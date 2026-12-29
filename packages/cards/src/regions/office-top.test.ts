import { beforeAll, describe, expect, it } from 'vitest';
import { G, Image, Path, Rect } from '@citizenrun/cards/primitives';
import {
  FEED_RUN_AGAINST_FIXTURES,
  RUN_AGAINST_FIXTURES,
} from '../__fixtures__/office.fixtures.ts';
import { CANVAS, PHOTO_BOX } from '../canvas.ts';
import { setStrictGlyphs } from '../layout-text.ts';
import { layoutBigNumber } from './big-number.tsx';
import { layoutKicker } from './kicker.tsx';
import { layoutOfficeTop, OfficeTopRegion } from './office-top.tsx';
import type { StickerPlacement } from './office-top.tsx';
import { COLORS, LABEL, MEDIUM, modelOf, REGULAR } from './testing/support.ts';
import { draw, elementsOf, lineWith, linesOf } from './testing/tree.ts';

beforeAll(() => {
  setStrictGlyphs(true);
});

const known = modelOf(RUN_AGAINST_FIXTURES.known);
const knownCapTop = layoutBigNumber(known.big).capTop;

describe('the office top', () => {
  it('the known top', () => {
    expect(knownCapTop).toBe(620);
    const layout = layoutOfficeTop(known.top, knownCapTop);
    expect(layout.title).toEqual({
      size: 92,
      lines: ['County', 'Treasurer'],
      baselines: [222.5, 318.5],
      cut: false,
    });
    expect(layout.place).toEqual({ lines: ['Fixture Wren County, ZZ'], baselines: [382.5] });
    expect(layout.election).toEqual({ text: 'Election Apr 6, 2027', baseline: 432.5 });
    expect(layout.holder).toEqual({
      line1: { text: 'Carol Wynn', baseline: 512 },
      line2: { text: 'holder since 2019', baseline: 560 },
    });
    expect(layout.holderTop).toBe(476);
    // The whole drawing, 400 units square, ending at the right margin.
    expect(layout.art).toEqual({ id: 'county-treasurer', x: 614, y: 86, size: 400 });
    expect((layout.art?.x ?? 0) + (layout.art?.size ?? 0)).toBe(CANVAS.width - CANVAS.margin);
    expect(layout.photo).toBeNull();
    expect(layout.bottom).toBe(560);

    const drawn = draw(
      OfficeTopRegion({
        model: known.top,
        capTop: knownCapTop,
        colors: COLORS,
        gradientId: 'body',
      }),
    );
    // The art is first, so the text column is drawn over nothing.
    expect(drawn[0]?.type).toBe(G);
    expect(drawn[0]?.props.transform).toBe('translate(614 86) scale(4.167)');
    // Its body is the art gradient, declared inside it under the id the canvas gave.
    expect(elementsOf(drawn, 'linearGradient').map((gradient) => gradient.props.id)).toEqual([
      'body',
    ]);
    const fills = elementsOf(drawn[0]?.children ?? [], Path).map((path) => path.props.fill);
    expect(fills).toContain('url(#body)');
    expect(fills).toContain('c-art-tint');
    expect(linesOf(drawn).map((line) => line.text)).toEqual([
      'PROPERTY TAXES',
      'County',
      'Treasurer',
      'Fixture Wren County, ZZ',
      'Election Apr 6, 2027',
      'Carol Wynn',
      'holder since 2019',
    ]);
    expect(lineWith(drawn, 'County').props).toEqual({
      x: 66,
      y: 222.5,
      ...LABEL,
      fontSize: 92,
      fill: 'c-text',
    });
    expect(lineWith(drawn, 'Treasurer').props).toMatchObject({ x: 66, y: 318.5, fontSize: 92 });
    expect(lineWith(drawn, 'Fixture Wren County, ZZ').props).toEqual({
      x: 66,
      y: 382.5,
      ...MEDIUM,
      fontSize: 42,
      fill: 'c-text',
    });
    expect(lineWith(drawn, 'Election Apr 6, 2027').props).toEqual({
      x: 66,
      y: 432.5,
      ...REGULAR,
      fontSize: 42,
      fill: 'c-text-secondary',
    });
    expect(lineWith(drawn, 'Carol Wynn').props).toEqual({
      x: 66,
      y: 512,
      ...MEDIUM,
      fontSize: 44,
      fill: 'c-text',
    });
    expect(lineWith(drawn, 'holder since 2019').props).toEqual({
      x: 66,
      y: 560,
      ...REGULAR,
      fontSize: 40,
      fill: 'c-text-secondary',
    });
  });

  it('the holder gives way', () => {
    // Line 2 at 560 needs 40 units over the figure tile: it is left off, line 1 stays.
    const tight = layoutOfficeTop(known.top, 590);
    expect(tight.holder).toEqual({ line1: { text: 'Carol Wynn', baseline: 512 }, line2: null });
    expect(tight.bottom).toBe(512);

    const tighter = layoutOfficeTop(known.top, 540);
    expect(tighter.holder).toEqual({ line1: null, line2: null });
    expect(tighter.bottom).toBe(432.5);

    const drawn = draw(
      OfficeTopRegion({ model: known.top, capTop: 540, colors: COLORS, gradientId: 'g' }),
    );
    expect(linesOf(drawn).map((line) => line.text)).not.toContain('Carol Wynn');
  });

  it('two lines that read as one sentence are drawn together or not at all', () => {
    const ended = {
      ...known.top,
      holder: {
        line1: 'Term ended',
        line2: 'successor not confirmed',
        together: true as const,
      },
    };
    expect(layoutOfficeTop(ended, 590).holder).toEqual({ line1: null, line2: null });
    // A sticker stands in the first line's place: the second would mean nothing under it.
    expect(layoutOfficeTop(ended, Infinity, { x: 66, y: 478, text: 'UNCONTESTED' }).holder).toEqual(
      {
        line1: null,
        line2: null,
      },
    );
    expect(layoutOfficeTop(ended, Infinity).holder).toEqual({
      line1: { text: 'Term ended', baseline: 512 },
      line2: { text: 'successor not confirmed', baseline: 560 },
    });
  });

  it('four lines drop the holder', () => {
    const model = modelOf(RUN_AGAINST_FIXTURES.longTitle);
    expect(model.top.holder).not.toBeNull();
    const layout = layoutOfficeTop(model.top, layoutBigNumber(model.big).capTop);
    expect(layout.title.size).toBe(50);
    expect(layout.title.lines).toHaveLength(4);
    expect(layout.title.cut).toBe(false);
    expect(layout.holder).toEqual({ line1: null, line2: null });
    // The election line still clears the figure tile.
    expect(layout.bottom).toBeLessThanOrEqual(620 - 40);
    // With nothing below to give way to, four lines still drop it.
    expect(layoutOfficeTop(model.top, Infinity).holder).toEqual({ line1: null, line2: null });
  });

  it('a title of three lines at 60 keeps the holder', () => {
    const layout = layoutOfficeTop(
      { ...known.top, title: 'State Representative, District 22' },
      knownCapTop,
    );
    expect(layout.title).toMatchObject({ size: 60, cut: false });
    expect(layout.title.lines).toEqual(['State', 'Representative,', 'District 22']);
    expect(layout.holder.line1?.text).toBe('Carol Wynn');
  });

  it('a title too long for five lines ends in an ellipsis over the figure tile', () => {
    const title =
      'Fixture Regional Water and Sanitation District Board Members, Seat Elected by the Whole District at Large';
    const top = { ...known.top, title, place: 'Fixture Northern Regional Water District, ZZ' };
    const layout = layoutOfficeTop(top, knownCapTop);
    expect(layout.title.size).toBe(50);
    expect(layout.title.lines).toHaveLength(5);
    expect(layout.title.lines.at(-1)?.endsWith('…')).toBe(true);
    expect(layout.title.cut).toBe(true);
    // Two place lines under it, and the election line still clears the figure tile.
    expect(layout.place.lines).toHaveLength(2);
    expect(layout.bottom).toBeLessThanOrEqual(620 - 40);
    expect(layout.holder).toEqual({ line1: null, line2: null });
  });

  it("holderTop is the holder block's top", () => {
    // Never higher than its own line: the known top ends early, and its holder lines sit at 512 and 560.
    const layout = layoutOfficeTop(known.top, knownCapTop);
    expect(layout.holderTop).toBe(476);
    expect(layout.holder.line1?.baseline).toBe(476 + 36);
    expect(layout.holder.line2?.baseline).toBe(476 + 84);

    // Under a longer text column it follows the election line, 34 units below it.
    const long = modelOf(RUN_AGAINST_FIXTURES.longTitle);
    const pushed = layoutOfficeTop(long.top, Infinity);
    expect(pushed.election.baseline).toBe(467.3);
    expect(pushed.holderTop).toBe(501.3);
    // It is where the block would start, whether or not the block is drawn.
    expect(pushed.holder).toEqual({ line1: null, line2: null });
    expect(layoutOfficeTop({ ...known.top, holder: null }, knownCapTop).holderTop).toBe(476);
  });

  it('the sticker branch', () => {
    const sticker: StickerPlacement = { x: 66, y: 478, text: 'OPEN SEAT' };
    // The name gives its slot to the sticker; the second line has no room over the figure tile.
    const layout = layoutOfficeTop(known.top, knownCapTop, sticker);
    expect(layout.holderTop).toBe(476);
    expect(layout.holder).toEqual({ line1: null, line2: null });
    // The text column ends at the pill's foot.
    expect(layout.bottom).toBe(478 + 64);

    // With room below, the second holder line moves under the pill.
    const roomy = layoutOfficeTop(known.top, Infinity, sticker);
    expect(roomy.holder).toEqual({
      line1: null,
      line2: { text: 'holder since 2019', baseline: 476 + 116 },
    });
    expect(roomy.bottom).toBe(592);
    // It needs its 40 units over what is below: 592 + 40.
    expect(layoutOfficeTop(known.top, 632, sticker).holder.line2?.baseline).toBe(592);
    expect(layoutOfficeTop(known.top, 631, sticker).holder.line2).toBeNull();

    // The region leaves the slot free and draws no pill: that is its canvas's to draw.
    const drawn = draw(
      OfficeTopRegion({
        model: known.top,
        capTop: Infinity,
        colors: COLORS,
        gradientId: 'g',
        sticker,
      }),
    );
    expect(drawn.filter((node) => node.type === Rect && node.props.fill === 'c-highlight')).toEqual(
      [],
    );
    const lines = linesOf(drawn).map((line) => line.text);
    expect(lines).not.toContain('Carol Wynn');
    expect(lines).not.toContain('OPEN SEAT');
    expect(lineWith(drawn, 'holder since 2019').props).toEqual({
      x: 66,
      y: 592,
      ...REGULAR,
      fontSize: 40,
      fill: 'c-text-secondary',
    });
  });

  it('a sticker takes no slot a canvas has no holder block for', () => {
    const sticker: StickerPlacement = { x: 66, y: 478, text: 'OPEN SEAT' };
    // No holder block: nothing moves, and the column still ends at the election line.
    const none = layoutOfficeTop({ ...known.top, holder: null }, Infinity, sticker);
    expect(none.holder).toEqual({ line1: null, line2: null });
    expect(none.bottom).toBe(432.5);
    // Four title lines leave the block off, sticker or not.
    const long = modelOf(RUN_AGAINST_FIXTURES.longTitle);
    const four = layoutOfficeTop(long.top, Infinity, sticker);
    expect(four.holder).toEqual({ line1: null, line2: null });
    expect(four.bottom).toBe(four.election.baseline);
  });

  it('no sticker, no change', () => {
    for (const [name, data] of Object.entries(RUN_AGAINST_FIXTURES)) {
      const model = modelOf(data);
      const capTop = layoutBigNumber(model.big).capTop;
      expect(layoutOfficeTop(model.top, capTop, null), name).toEqual(
        layoutOfficeTop(model.top, capTop),
      );
    }
    // A status in the model places nothing by itself: without a placement the name stands.
    const withStatus = { ...known.top, sticker: 'Open seat' };
    expect(layoutOfficeTop(withStatus, knownCapTop)).toEqual(
      layoutOfficeTop(known.top, knownCapTop),
    );
    const drawn = draw(
      OfficeTopRegion({
        model: withStatus,
        capTop: knownCapTop,
        colors: COLORS,
        gradientId: 'g',
      }),
    );
    expect(linesOf(drawn).map((line) => line.text)).toContain('Carol Wynn');
    expect(drawn.filter((node) => node.type === Rect && node.props.fill === 'c-highlight')).toEqual(
      [],
    );
  });

  it('a place that folds to nothing leaves no line', () => {
    const layout = layoutOfficeTop({ ...known.top, place: '' }, Infinity);
    expect(layout.place).toEqual({ lines: [], baselines: [] });
    expect(layout.election.baseline).toBe(382.5);
  });

  it('a photo stands under a kicker that would reach it', () => {
    const longest = modelOf(FEED_RUN_AGAINST_FIXTURES.longestKickerAndSticker.data).top;
    expect(longest.kicker.issueId).toBe('corporate-subsidies');
    const photoHref = 'https://media.example/p.jpg';
    const label = layoutKicker(longest.kicker, true).label;
    expect(label.x + label.width).toBeGreaterThan(PHOTO_BOX.x);
    const { photo } = layoutOfficeTop({ ...longest, photoHref }, knownCapTop);
    expect(photo?.box).toEqual({ ...PHOTO_BOX, y: 126, height: 440 });
    expect(photo?.box.y).toBeGreaterThan(label.baseline);
    // The foot stays over the figure tile, and the keyline follows the box.
    expect((photo?.box.y ?? 0) + (photo?.box.height ?? 0)).toBe(PHOTO_BOX.y + PHOTO_BOX.height);
    expect(photo?.keyline).toMatchObject({ y: 127.5, height: 437 });
    // A kicker that ends before the photo leaves it where it was.
    expect(layoutOfficeTop({ ...known.top, photoHref }, knownCapTop).photo?.box).toEqual(PHOTO_BOX);
  });

  it('a photo replaces the art, with round corners and a keyline', () => {
    const model = { ...known.top, photoHref: 'https://media.example/p.jpg' };
    const layout = layoutOfficeTop(model, knownCapTop);
    expect(layout.art).toBeNull();
    expect(layout.photo?.box).toEqual(PHOTO_BOX);
    expect(PHOTO_BOX).toEqual({ x: 630, y: 86, width: 384, height: 480 });

    const drawn = draw(
      OfficeTopRegion({ model, capTop: knownCapTop, colors: COLORS, gradientId: 'g' }),
    );
    // No drawing, so no gradient; the one group left is the issue glyph of the kicker.
    expect(elementsOf(drawn, 'linearGradient')).toEqual([]);
    expect(
      drawn
        .filter((node) => node.type === G && node.props.transform !== undefined)
        .map((node) => node.props.transform),
    ).toEqual(['translate(77.5 73.5) scale(1.707)']);
    expect(drawn[0]?.type).toBe(Image);
    expect(drawn[0]?.props).toEqual({
      ...PHOTO_BOX,
      href: 'https://media.example/p.jpg',
      preserveAspectRatio: 'xMidYMid slice',
    });
    // The corners are covered by four pieces in the ground's color: no clip path.
    expect(drawn[1]?.type).toBe(Path);
    expect(drawn[1]?.props).toEqual({
      d: 'M630 86h40a40 40 0 0 0 -40 40zM1014 86h-40a40 40 0 0 1 40 40zM1014 566h-40a40 40 0 0 0 40 -40zM630 566h40a40 40 0 0 1 -40 -40z',
      fill: 'c-surface',
    });
    expect(drawn[2]?.type).toBe(Rect);
    expect(drawn[2]?.props).toEqual({
      x: 631.5,
      y: 87.5,
      width: 381,
      height: 477,
      fill: 'none',
      rx: 38.5,
      stroke: 'c-rule-soft',
      strokeWidth: 3,
    });
  });
});
