import { beforeAll, describe, expect, it } from 'vitest';
import { Rect } from '@citizenrun/cards/primitives';
import { RUN_AGAINST_FIXTURES } from '../__fixtures__/office.fixtures.ts';
import { CANVAS, round1 } from '../canvas.ts';
import { setStrictGlyphs } from '../layout-text.ts';
import type { FactModel } from '../model/region-models.ts';
import { FACT_COLUMNS, FactsRegion, layoutFact, layoutFacts } from './facts.tsx';
import {
  BOLD,
  COLORS,
  dataOf,
  deadlineOn,
  MEDIUM,
  modelOf,
  officeWith,
  REGULAR,
} from './testing/support.ts';
import { draw, lineWith, linesOf } from './testing/tree.ts';

beforeAll(() => {
  setStrictGlyphs(true);
});

const known = modelOf(RUN_AGAINST_FIXTURES.known).facts;

describe('the facts', () => {
  it('two tiles, each with its label over its figure', () => {
    const [votes, days] = layoutFacts(known);
    if (votes === undefined || days === undefined) throw new Error('the office has two facts');
    // "about 2,100" steps down once to fit the tile beside its estimate word.
    expect(votes.figure).toMatchObject({ text: '2,100', size: 88, fits: true });
    expect(round1(votes.figure?.x ?? 0)).toBe(241.2);
    expect(days.figure).toMatchObject({ text: '12', size: 100, x: 586, about: null });

    const drawn = draw(FactsRegion({ facts: known, colors: COLORS, ground: 'paper' }));
    // Two soft tiles side by side, and no rule between them or over them.
    expect(drawn.filter((node) => node.type === Rect).map((rect) => rect.props)).toEqual([
      { x: 66, y: 936, width: 462, height: 240, fill: 'c-tint-blue', rx: 40 },
      { x: 552, y: 936, width: 462, height: 240, fill: 'c-tint-blue', rx: 40 },
    ]);
    expect(linesOf(drawn).map((line) => line.text)).toEqual([
      'Votes to win',
      'about',
      '2,100',
      'Days to file',
      '12',
      'closes Fri, Nov 27',
    ]);
    // Nothing known: nothing drawn.
    expect(draw(FactsRegion({ facts: [], colors: COLORS, ground: 'paper' })).length).toBe(0);
    // One fact alone: one tile over the width of both, its lines where the first tile has them.
    const lone = draw(FactsRegion({ facts: known.slice(0, 1), colors: COLORS, ground: 'paper' }));
    expect(lone.filter((node) => node.type === Rect).map((rect) => rect.props)).toEqual([
      { x: 66, y: 936, width: 948, height: 240, fill: 'c-tint-blue', rx: 40 },
    ]);
    expect(linesOf(lone).map((line) => line.text)).toEqual(['Votes to win', 'about', '2,100']);
    expect(lineWith(lone, 'Votes to win').props).toMatchObject({ x: 100, y: 996 });
    expect(lineWith(drawn, 'Votes to win').props).toEqual({
      x: 100,
      y: 996,
      ...MEDIUM,
      fontSize: 40,
      fill: 'c-text-secondary',
    });
    expect(lineWith(drawn, 'about').props).toEqual({
      x: 100,
      y: 1094,
      ...MEDIUM,
      fontSize: 44,
      fill: 'c-text',
    });
    expect(lineWith(drawn, '2,100').props).toEqual({
      x: 241.2,
      y: 1094,
      ...BOLD,
      fontSize: 88,
      fill: 'c-text',
    });
    expect(lineWith(drawn, 'closes Fri, Nov 27').props).toEqual({
      x: 586,
      y: 1144,
      ...REGULAR,
      fontSize: 42,
      fill: 'c-text',
    });
  });

  it("on a poster the tiles are white and take the light theme's text", () => {
    const drawn = draw(FactsRegion({ facts: known, colors: COLORS, ground: 'poster' }));
    expect(drawn.filter((node) => node.type === Rect).map((rect) => rect.props.fill)).toEqual([
      'c-on-hero',
      'c-on-hero',
    ]);
    expect(linesOf(drawn).map((line) => line.props.fill)).toEqual([
      'c-light-text-secondary',
      'c-light-text',
      'c-light-text',
      'c-light-text-secondary',
      'c-light-text',
      'c-light-text',
    ]);
  });

  it('seven days or fewer put the label on the flag', () => {
    const facts = modelOf(dataOf(officeWith({ filingDeadline: deadlineOn('2026-11-20') }))).facts;
    expect(facts[1]).toMatchObject({ value: '5', flag: true });

    const drawn = draw(FactsRegion({ facts, colors: COLORS, ground: 'paper' }));
    const [, , flag] = drawn.filter((node) => node.type === Rect);
    const label = lineWith(drawn, 'Days to file');
    const labelWidth = layoutFacts(facts)[1]?.label.width ?? 0;
    // A coral pill with no outline, inside the tile.
    expect(flag?.props).toEqual({
      x: 574,
      y: 956,
      width: round1(labelWidth + 40),
      height: 56,
      fill: 'c-highlight',
      rx: 28,
    });
    expect(574 + labelWidth + 40).toBeLessThanOrEqual(552 + 462);
    expect(label.props).toMatchObject({ x: 594, y: 997, fill: 'c-on-highlight' });
    // The block is drawn before the label that sits on it.
    expect(drawn.indexOf(flag ?? label)).toBeLessThan(drawn.indexOf(label));
    expect(lineWith(drawn, 'closes Fri, Nov 20').props).toMatchObject({
      ...REGULAR,
      fontSize: 42,
      fill: 'c-text',
    });
  });

  it('a figure steps down until it fits, and a phrase is never heavy', () => {
    const wide: FactModel = {
      kind: 'figure',
      value: '123,456',
      aboutWord: 'about',
      label: 'Votes to win',
      flag: false,
      dateLine: null,
    };
    const stepped = layoutFact(wide, FACT_COLUMNS[0]);
    expect(stepped.figure?.size).toBe(64);
    expect(stepped.figure?.fits).toBe(true);

    const never = layoutFact({ ...wide, value: '1,234,567,890' }, FACT_COLUMNS[1]);
    expect(never.figure).toMatchObject({ size: 64, fits: false });

    const closed: FactModel = {
      kind: 'phrase',
      phrase: 'closed',
      label: 'Filing',
      dateLine: null,
    };
    const drawn = draw(FactsRegion({ facts: [closed, closed], colors: COLORS, ground: 'paper' }));
    expect(linesOf(drawn).filter((line) => line.props.fontWeight === BOLD.fontWeight)).toEqual([]);
    const phrases = linesOf(drawn).filter((line) => line.text === 'closed');
    expect(phrases.map((line) => line.props)).toEqual([
      { x: 100, y: 1088, ...MEDIUM, fontSize: 56, fill: 'c-text' },
      { x: 586, y: 1088, ...MEDIUM, fontSize: 56, fill: 'c-text' },
    ]);
  });

  it('the longest phrase steps down to the last size and still fits its tile', () => {
    const fact: FactModel = {
      kind: 'phrase',
      phrase: 'todavía no se sabe',
      label: 'Sueldo',
      dateLine: null,
    };
    const { phrase } = layoutFact(fact, FACT_COLUMNS[0]);
    expect(phrase).toMatchObject({ size: 44, fits: true });
    expect(phrase?.width).toBeLessThanOrEqual(FACT_COLUMNS[0].width);
    // The last step is there for a phrase a little wider still.
    expect(CANVAS.type.unknown.at(-1)).toBe(40);
  });

  it('every line of a tile keeps inside its padding', () => {
    for (const fixture of Object.values(RUN_AGAINST_FIXTURES)) {
      for (const layout of layoutFacts(modelOf(fixture).facts)) {
        const right = layout.tile.x + layout.tile.width - 34;
        expect(layout.x).toBe(layout.tile.x + 34);
        expect(layout.label.x + layout.label.width).toBeLessThanOrEqual(right);
        if (layout.figure !== null) {
          // The width of a figure is its estimate word, the gap and the number together.
          expect(layout.figure.width).toBeLessThanOrEqual(layout.width);
        }
        if (layout.phrase !== null) {
          expect(layout.phrase.width).toBeLessThanOrEqual(layout.width);
        }
        if (layout.dateLine !== null) {
          expect(layout.dateLine.width).toBeLessThanOrEqual(layout.width);
        }
      }
    }
  });
});
