import { beforeAll, describe, expect, it } from 'vitest';
import { G, Rect } from '@citizenrun/cards/primitives';
import { RUN_AGAINST_FIXTURES } from '../__fixtures__/office.fixtures.ts';
import { CANVAS, glowClear } from '../canvas.ts';
import { measureText, setStrictGlyphs } from '../layout-text.ts';
import { kickerGlowProblems } from './fit.ts';
import { IssueTile, KickerRegion, layoutKicker } from './kicker.tsx';
import { COLORS, LABEL, modelOf } from './testing/support.ts';
import { draw, lineWith, linesOf, walk } from './testing/tree.ts';

beforeAll(() => {
  setStrictGlyphs(true);
});

const ISSUE = { issueId: 'property-taxes', label: 'Property taxes' };
const LEVEL = { issueId: null, label: 'County office' };

/** Every fill and stroke of a glyph's parts. */
function inksOf(parts: ReturnType<typeof draw>): Set<unknown> {
  return new Set(
    walk(parts).flatMap((part) =>
      [part.props.fill, part.props.stroke].filter((ink) => ink !== undefined && ink !== 'none'),
    ),
  );
}

describe('the kicker', () => {
  it('tile or no tile', () => {
    const tiled = draw(KickerRegion({ model: ISSUE, colors: COLORS, ground: 'paper' }));
    expect(tiled.map((node) => node.type)).toEqual([Rect, G, tiled[2]?.type]);
    // A soft tile in the issue's tint, with the glyph in the issue's color.
    expect(tiled[0]?.props).toEqual({
      x: 66,
      y: 62,
      width: 64,
      height: 64,
      fill: 'c-issue-tint',
      rx: 19,
    });
    expect(tiled[1]?.props.transform).toBe('translate(77.5 73.5) scale(1.707)');
    expect(inksOf(tiled[1]?.children ?? [])).toEqual(new Set(['c-issue-color']));
    expect(lineWith(tiled, 'PROPERTY TAXES').props).toEqual({
      x: 148,
      y: 108,
      ...LABEL,
      fontSize: 40,
      fill: 'c-brand-text',
    });

    const plain = draw(KickerRegion({ model: LEVEL, colors: COLORS, ground: 'paper' }));
    expect(plain).toHaveLength(1);
    expect(lineWith(plain, 'COUNTY OFFICE').props).toMatchObject({ x: 66, y: 108 });

    // The label is measured with the tracking of capitals, which is wider than without.
    const label = layoutKicker(ISSUE, true).label;
    expect(label.width).toBe(
      measureText('PROPERTY TAXES', {
        face: 'label',
        size: CANVAS.type.small,
        tracking: CANVAS.track.caps,
      }),
    );
    expect(label.width).toBeGreaterThan(
      measureText('PROPERTY TAXES', { face: 'label', size: CANVAS.type.small }),
    );
  });

  it('draws no tile for an issue the colors do not hold', () => {
    const drawn = draw(
      KickerRegion({
        model: { issueId: 'public-money', label: 'Public money' },
        colors: COLORS,
        ground: 'paper',
      }),
    );
    expect(drawn).toHaveLength(1);
    expect(lineWith(drawn, 'PUBLIC MONEY').props).toMatchObject({ x: 66 });
  });

  it('on a poster is a white pill with the light pair of the issue and the label in the hero ink', () => {
    const drawn = draw(KickerRegion({ model: ISSUE, colors: COLORS, ground: 'poster' }));
    const [pill, tile, glyph] = drawn;
    const { label } = layoutKicker(ISSUE, true, 'poster');
    expect(pill?.props).toEqual({
      x: 56,
      y: 56,
      width: Math.round((136 + label.width + 28 - 56) * 10) / 10,
      height: 76,
      fill: 'c-on-hero',
      rx: 38,
    });
    expect(tile?.props).toEqual({
      x: 66,
      y: 66,
      width: 56,
      height: 56,
      fill: 'c-issue-tint-light',
      rx: 17,
    });
    expect(glyph?.props.transform).toBe('translate(76.1 76.1) scale(1.493)');
    expect(inksOf(glyph?.children ?? [])).toEqual(new Set(['c-issue-color-light']));
    expect(linesOf(drawn).map((line) => line.props)).toEqual([
      { x: 136, y: 108, ...LABEL, fontSize: 40, fill: 'c-hero-ink' },
    ]);

    const plain = draw(KickerRegion({ model: LEVEL, colors: COLORS, ground: 'poster' }));
    expect(plain.map((node) => node.type)).toEqual([Rect, plain[1]?.type]);
    expect(lineWith(plain, 'COUNTY OFFICE').props).toMatchObject({ x: 90, y: 108 });
  });

  it("a poster's pill never reaches into the glow, however long its label", () => {
    const long = { issueId: 'property-taxes', label: 'Fixture label far too long for a pill' };
    for (const model of [ISSUE, LEVEL, long, { ...long, issueId: null }]) {
      const layout = layoutKicker(model, model.issueId !== null, 'poster');
      const { pill } = layout;
      expect(pill).not.toBeNull();
      expect(glowClear((pill?.x ?? 0) + (pill?.width ?? 0), pill?.y ?? 0), model.label).toBe(true);
      expect(kickerGlowProblems(layout)).toEqual([]);
    }
    expect(layoutKicker(long, true, 'poster').label.cut).toBe(true);
  });

  it('the glow check fails a pill that is inside the clear distance', () => {
    const layout = layoutKicker(ISSUE, true, 'poster');
    const reaching = {
      ...layout,
      pill: { x: 56, y: 56, width: CANVAS.width - 56 - 120, height: 76 },
    };
    expect(kickerGlowProblems(reaching)).toEqual(['the kicker pill reaches into the glow']);
    // On paper there is no glow and no pill.
    expect(kickerGlowProblems(layoutKicker(ISSUE, true, 'paper'))).toEqual([]);
  });

  it('an issue tile rounds its corners with its size and seats its glyph inside', () => {
    const tile = draw(
      IssueTile({ id: 'property-taxes', x: 100, y: 200, size: 120, tint: 'tint', color: 'ink' }),
    );
    expect(tile[0]?.props).toEqual({
      x: 100,
      y: 200,
      width: 120,
      height: 120,
      fill: 'tint',
      rx: 36,
    });
    expect(tile[1]?.props.transform).toBe('translate(121.6 221.6) scale(3.2)');
    expect(inksOf(tile[1]?.children ?? [])).toEqual(new Set(['ink']));
  });

  it('cuts a label that runs past the margin', () => {
    const long = layoutKicker(
      { issueId: null, label: 'Fixture label that is far too long for one row of a canvas' },
      false,
    );
    expect(long.label.cut).toBe(true);
    expect(long.label.text.endsWith('…')).toBe(true);
    expect(long.label.width).toBeLessThanOrEqual(CANVAS.measure);
  });

  it('a long run for label is cut at the margin', () => {
    const kicker = modelOf(RUN_AGAINST_FIXTURES.runForLongTitle).top.kicker;
    expect(kicker.issueId).toBe('property-taxes');
    const widthOf = (text: string): number =>
      measureText(text, { face: 'label', size: CANVAS.type.small, tracking: CANVAS.track.caps });

    // Behind its tile: one line from where the label starts to the right margin.
    const tiled = draw(KickerRegion({ model: kicker, colors: COLORS, ground: 'paper' }));
    const lines = linesOf(tiled);
    expect(lines).toHaveLength(1);
    const [line] = lines;
    const text = line?.text ?? '';
    const x = Number(line?.props.x);
    expect(x).toBe(148);
    expect(line?.props).toMatchObject({ y: 108, ...LABEL, fontSize: 40, fill: 'c-brand-text' });
    expect(text.startsWith('RUN FOR FIXTURE REGIONAL WATER')).toBe(true);
    expect(text.endsWith('…')).toBe(true);
    expect(widthOf(text)).toBeLessThanOrEqual(CANVAS.width - CANVAS.margin - x);
    // The tile still leads it, in the issue's tint.
    expect(tiled[0]?.props).toMatchObject({ x: 66, width: 64, fill: 'c-issue-tint' });

    // With no tile the label starts at the margin and has the whole measure.
    const alone = layoutKicker({ ...kicker, issueId: null }, false).label;
    expect(alone.x).toBe(CANVAS.margin);
    expect(alone.cut).toBe(true);
    expect(alone.text.endsWith('…')).toBe(true);
    expect(widthOf(alone.text)).toBeLessThanOrEqual(CANVAS.width - CANVAS.margin - CANVAS.margin);
    expect(alone.text.length).toBeGreaterThan(text.length);

    // A title that fits is drawn whole, in capitals.
    const short = modelOf(RUN_AGAINST_FIXTURES.runForNoHolder).top.kicker;
    expect(layoutKicker(short, true).label).toMatchObject({
      text: 'RUN FOR COUNTY TREASURER',
      x: 148,
      cut: false,
    });
  });
});
