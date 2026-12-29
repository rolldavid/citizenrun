import type { OfficeSummary } from '@citizenrun/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { G } from '@citizenrun/cards/primitives';
import { RUN_AGAINST_FIXTURES } from '../__fixtures__/office.fixtures.ts';
import { CANVAS } from '../canvas.ts';
import { measureText, setStrictGlyphs } from '../layout-text.ts';
import { WIN_LINE_STYLE } from '../model/run-against.ts';
import type { RunAgainstModel } from '../model/run-against.ts';
import { lowerTop } from '../regions/big-number.tsx';
import { holderLineClear, layoutOfficeTop } from '../regions/office-top.tsx';
import { COLORS, dataOf, modelOf, officeWith, REGULAR } from '../regions/testing/support.ts';
import { draw, elementsOf, linesOf, lineWith } from '../regions/testing/tree.ts';
import { RunAgainstBody, winLinePlace } from './run-against.tsx';

beforeAll(() => {
  setStrictGlyphs(true);
});

/** An invented card line: an unopposed win and the votes to win. */
const SHORT_LINE: OfficeSummary['winLine'] = {
  result: { kind: 'unopposed', year: 2024, nobodyElseRan: true, certified: true },
  turnout: null,
  votes: { votesToWin: 2100, estimated: true },
  ballot: null,
  money: null,
  record: null,
  notKnown: [],
};

/** The same line with every civic clause: wider than the measure. */
const LONG_LINE: OfficeSummary['winLine'] = {
  ...SHORT_LINE,
  turnout: { rateBp: 3100, baseKind: 'registered' },
  ballot: {
    deadline: { date: '2026-11-27', time: '17:00', timezone: 'America/Los_Angeles' },
    feeCents: 5000,
    signatures: 0,
  },
};

const SHORT_TEXT = 'Unopposed in 2024 · About 2,100 votes to win';

/** The fixture office's canvas with a win line; its holder block as the overrides leave it. */
function modelWith(overrides: Partial<OfficeSummary>): RunAgainstModel {
  return modelOf(dataOf(officeWith({ winLine: SHORT_LINE, ...overrides })));
}

function linesDrawn(model: RunAgainstModel): string[] {
  return linesOf(draw(<RunAgainstBody model={model} colors={COLORS} />)).map(
    (line) => line.text ?? '',
  );
}

describe('the win line of the run-against canvas', () => {
  it('the win line under the holder block', () => {
    // A holder block of one line: the win line stands one step under the name.
    const built = modelWith({});
    const model: RunAgainstModel = {
      ...built,
      top: { ...built.top, holder: { line1: 'Carol Wynn', line2: null } },
    };
    expect(model.winLine).toBe(SHORT_TEXT);
    const drawn = draw(<RunAgainstBody model={model} colors={COLORS} />);
    const line = lineWith(drawn, SHORT_TEXT);
    const capTop = lowerTop(model);
    const top = layoutOfficeTop(model.top, capTop);
    const holder = top.holder.line1;
    expect(holder).not.toBeNull();
    expect(top.holder.line2).toBeNull();
    expect(line.props.y).toBeGreaterThan(holder?.baseline ?? Infinity);
    expect(line.props.y).toBe(winLinePlace(model)?.baseline);
    // It starts at the margin, in the regular face, small and quiet, and keeps its air over
    // the figure tile.
    expect(line.props).toMatchObject({
      x: CANVAS.margin,
      ...REGULAR,
      fontSize: CANVAS.type.small,
      fill: COLORS.textSecondary,
    });
    expect(holderLineClear(Number(line.props.y), capTop)).toBe(true);
    expect(measureText(SHORT_TEXT, WIN_LINE_STYLE)).toBeLessThanOrEqual(CANVAS.measure);
    // With no holder block the line takes the block's last slot, under the drawing.
    const alone = modelWith({ featuredOfficeholder: null, featuredHolderSince: null });
    expect(alone.top.holder).toBeNull();
    const place = winLinePlace(alone);
    expect(place).not.toBeNull();
    const { art } = layoutOfficeTop(alone.top, lowerTop(alone));
    expect(art).not.toBeNull();
    expect((place?.baseline ?? 0) - CANVAS.type.small).toBeGreaterThanOrEqual(
      (art?.y ?? 0) + (art?.size ?? 0),
    );
    expect(
      lineWith(draw(<RunAgainstBody model={alone} colors={COLORS} />), SHORT_TEXT).props.y,
    ).toBe(place?.baseline);
    expect(place?.baseline).toBeLessThanOrEqual(winLinePlace(model)?.baseline ?? 0);
  });

  it('a long line leaves out whole clauses from the end', () => {
    const model = modelWith({ winLine: LONG_LINE, featuredOfficeholder: null });
    expect(model.top.holder).toBeNull();
    const text = model.winLine ?? '';
    // What is drawn is what the model fitted: whole clauses from the line's start, on one line.
    expect(text).toBe('Unopposed in 2024 · 31.0% turnout');
    expect(measureText(text, WIN_LINE_STYLE)).toBeLessThanOrEqual(CANVAS.measure);
    const lines = linesDrawn(model);
    expect(lines.filter((line) => line === text)).toHaveLength(1);
    expect(lines.some((line) => line.includes('signatures'))).toBe(false);
  });

  it('facts without a figure tile stand in its place', () => {
    const known = modelOf(RUN_AGAINST_FIXTURES.known);
    const groups = (model: RunAgainstModel): unknown[] =>
      elementsOf(draw(<RunAgainstBody model={model} colors={COLORS} />), G).map(
        (group) => group.props.transform,
      );
    expect(groups({ ...known, big: null })).toContain('translate(0 -316)');
    expect(groups(known)).not.toContain('translate(0 -316)');
  });

  it('no win line draws nothing', () => {
    // No line: the canvas is the one it was.
    const known = modelOf(RUN_AGAINST_FIXTURES.known);
    expect(known.winLine).toBeNull();
    expect(winLinePlace(known)).toBeNull();
    const before = linesDrawn(known);
    expect(linesDrawn({ ...known, winLine: SHORT_TEXT }).length).toBeGreaterThanOrEqual(
      before.length,
    );
    expect(linesDrawn(modelWith({ winLine: RUN_AGAINST_FIXTURES.known.office.winLine }))).toEqual(
      before,
    );
    // A holder block of two lines leaves no room over the figure tile: the line gives way, as the
    // holder block does, and nothing else moves.
    const full = modelWith({});
    expect(full.winLine).toBe(SHORT_TEXT);
    expect(layoutOfficeTop(full.top, lowerTop(full)).holder.line2).not.toBeNull();
    expect(winLinePlace(full)).toBeNull();
    expect(linesDrawn(full)).toEqual(before);
  });
});
