import { beforeAll, describe, expect, it } from 'vitest';
import { Rect } from '@citizenrun/cards/primitives';
import { RUN_AGAINST_FIXTURES } from '../__fixtures__/office.fixtures.ts';
import { round1 } from '../canvas.ts';
import { setStrictGlyphs } from '../layout-text.ts';
import { BigNumberRegion, layoutBigNumber } from './big-number.tsx';
import { BOLD, COLORS, MEDIUM, modelOf } from './testing/support.ts';
import { draw, elementsOf, lineWith, linesOf } from './testing/tree.ts';

beforeAll(() => {
  setStrictGlyphs(true);
});

describe('the big number', () => {
  it('stands in a wash tile, whatever it shows', () => {
    for (const fixture of Object.values(RUN_AGAINST_FIXTURES)) {
      const { big } = modelOf(fixture);
      expect(layoutBigNumber(big)).toMatchObject({
        tile: { x: 66, y: 620, width: 948, height: 292 },
        capTop: 620,
        baseline: 798,
      });
      const drawn = draw(BigNumberRegion({ model: big, colors: COLORS, gradientId: 'wash' }));
      const [gradient] = elementsOf(drawn, 'linearGradient');
      // The wash runs across the tile in user space, from the blue tint to the violet one.
      expect(gradient?.props).toEqual({
        id: 'wash',
        gradientUnits: 'userSpaceOnUse',
        x1: 121.3,
        y1: 524.3,
        x2: 958.7,
        y2: 1007.7,
      });
      expect(elementsOf(gradient?.children ?? [], 'stop').map((stop) => stop.props)).toEqual([
        { offset: 0, stopColor: 'c-tint-blue' },
        { offset: 1, stopColor: 'c-tint-violet' },
      ]);
      expect(elementsOf(drawn, Rect).map((rect) => rect.props)).toEqual([
        { x: 66, y: 620, width: 948, height: 292, fill: 'url(#wash)', rx: 56 },
      ]);
    }
  });

  it('fitted figure', () => {
    const known = modelOf(RUN_AGAINST_FIXTURES.known).big;
    const layout = layoutBigNumber(known);
    expect(layout.figure?.size).toBe(184);
    // The figure moves left by its bearing, so its edge meets the tile's padding.
    expect(layout.figure?.x).toBeCloseTo(110 - 0.02 * 184, 6);
    expect(layout.prefix).toBe(0);
    // Inside the tile's padding at both sides.
    expect((layout.figure?.x ?? 0) + (layout.figure?.width ?? 0)).toBeLessThanOrEqual(970);

    const drawn = draw(BigNumberRegion({ model: known, colors: COLORS, gradientId: 'w' }));
    expect(linesOf(drawn).map((line) => line.text)).toEqual([
      '$52,900',
      'a year · about 20 hours a week',
    ]);
    expect(lineWith(drawn, '$52,900').props).toEqual({
      x: 106.3,
      y: 798,
      ...BOLD,
      fontSize: 184,
      fill: 'c-text',
    });
    expect(lineWith(drawn, 'a year · about 20 hours a week').props).toEqual({
      x: 110,
      y: 872,
      ...MEDIUM,
      fontSize: 44,
      fill: 'c-text',
    });
  });

  it('the estimate word leads the figure', () => {
    const low = modelOf(RUN_AGAINST_FIXTURES.lowConfidence).big;
    const layout = layoutBigNumber(low);
    expect(round1(layout.prefix)).toBe(205.1);
    expect(layout.figure?.size).toBe(154);
    expect((layout.figure?.x ?? 0) + (layout.figure?.width ?? 0)).toBeLessThanOrEqual(970);

    const drawn = draw(BigNumberRegion({ model: low, colors: COLORS, gradientId: 'w' }));
    expect(linesOf(drawn).map((line) => line.text)).toEqual([
      'about',
      '$52,900',
      'a year · about 20 hours a week',
    ]);
    expect(lineWith(drawn, 'about').props).toEqual({
      x: 110,
      y: 798,
      ...MEDIUM,
      fontSize: 64,
      fill: 'c-text',
    });
    expect(lineWith(drawn, '$52,900').props).toMatchObject({ x: 315.1, y: 798, fontSize: 154 });
  });

  it('the unknown phrase is never heavy', () => {
    const unknown = modelOf(RUN_AGAINST_FIXTURES.allUnknown).big;
    const layout = layoutBigNumber(unknown);
    expect(layout.figure).toBeNull();
    expect(layout.phrase?.size).toBe(112);
    expect(layout.phrase?.width).toBeLessThanOrEqual(860);

    const drawn = draw(BigNumberRegion({ model: unknown, colors: COLORS, gradientId: 'w' }));
    expect(linesOf(drawn).filter((line) => line.props.fontWeight === BOLD.fontWeight)).toEqual([]);
    expect(lineWith(drawn, 'not known yet').props).toEqual({
      x: 110,
      y: 798,
      ...MEDIUM,
      fontSize: 112,
      fill: 'c-text',
    });
    expect(lineWith(drawn, 'pay').props).toMatchObject({ x: 110, y: 872, fontSize: 44 });
  });
});
