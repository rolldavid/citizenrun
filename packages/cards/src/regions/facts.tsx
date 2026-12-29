import { Fragment } from 'react';
import type { JSX } from 'react';
import { Rect } from '@citizenrun/cards/primitives';
import { CANVAS, round1 } from '../canvas.ts';
import type { CanvasColors } from '../colors.ts';
import { clipText, fitOneLine, measureText } from '../layout-text.ts';
import type { FactModel } from '../model/region-models.ts';
import { CanvasText } from './canvas-text.tsx';
import type { Ground } from './kicker.tsx';

// CARD-region-facts: the fact tiles under the figure tile, two or one. A tile holds a label in
// sentence case, then a figure or a phrase, then, under a day count, its closing date. A deadline of
// seven days or fewer puts the label on a coral pill inside the tile. Nothing is ruled.

/** A tile: its top, its size, the gap to the next and the room inside its left and right edges. */
const TILE = { y: 936, width: 462, height: 240, gap: 24, padding: 34 } as const;
/** The gap between two tiles of a canvas. */
export const FACT_GAP = TILE.gap;
const LABEL_BASELINE = 996;
const FIGURE_BASELINE = 1094;
const PHRASE_BASELINE = 1088;
const DATE_BASELINE = 1144;
/** The units between the estimate word and the figure after it. */
const ABOUT_GAP = 14;
/**
 * The flag pill: its top and height, how far it starts left of the label, the label's baseline on
 * it, the room it adds to the label's width, and how far it may run past the tile's inner width.
 */
const FLAG = { top: 956, height: 56, outset: 12, baseline: 997, room: 40, overhang: 16 } as const;
/** Where a flagged label starts, right of the tile's inner edge. */
const FLAG_LABEL_INSET = 8;

const LABEL_STYLE = { face: 'medium', size: CANVAS.type.small } as const;

/** The x of each tile. */
const TILE_X = [CANVAS.margin, CANVAS.margin + TILE.width + TILE.gap] as const;
const INNER_WIDTH = TILE.width - 2 * TILE.padding;

/** The top of the fact tiles. */
export const FACT_TILE_TOP = TILE.y;

/** The x and the width of each fact's column: its tile inside the padding. */
export const FACT_COLUMNS = [
  { x: TILE_X[0] + TILE.padding, width: INNER_WIDTH },
  { x: TILE_X[1] + TILE.padding, width: INNER_WIDTH },
] as const;
/** The column of a fact that stands alone: its tile takes the room of both. */
const LONE_COLUMN = { x: FACT_COLUMNS[0].x, width: INNER_WIDTH + TILE.width + TILE.gap } as const;

type Box = { x: number; y: number; width: number; height: number };

export type FactLayout = {
  /** The tile's box. */
  tile: Box;
  /** The left edge of the tile's lines. */
  x: number;
  /** The width inside the tile's padding. */
  width: number;
  figure: {
    text: string;
    x: number;
    size: number;
    /** The estimate word, its gap and the figure together, at this size. */
    width: number;
    fits: boolean;
    about: { text: string; x: number; width: number } | null;
  } | null;
  phrase: { text: string; size: number; width: number; fits: boolean } | null;
  label: {
    text: string;
    x: number;
    baseline: number;
    width: number;
    cut: boolean;
    /** The coral pill the label sits on. */
    flag: Box | null;
  };
  dateLine: { text: string; width: number; cut: boolean } | null;
};

function layoutFigure(
  fact: Extract<FactModel, { kind: 'figure' }>,
  column: { x: number; width: number },
): NonNullable<FactLayout['figure']> {
  const aboutWidth =
    fact.aboutWord === null
      ? 0
      : measureText(fact.aboutWord, { face: 'medium', size: CANVAS.type.caption });
  const lead = fact.aboutWord === null ? 0 : aboutWidth + ABOUT_GAP;
  const widthAt = (size: number): number => lead + measureText(fact.value, { face: 'bold', size });
  const steps: readonly number[] = CANVAS.type.fact;
  const last = steps.at(-1) ?? CANVAS.type.fact[0];
  const size = steps.find((step) => widthAt(step) <= column.width) ?? last;
  return {
    text: fact.value,
    x: column.x + lead,
    size,
    width: widthAt(size),
    fits: widthAt(size) <= column.width,
    about:
      fact.aboutWord === null ? null : { text: fact.aboutWord, x: column.x, width: aboutWidth },
  };
}

function layoutLabel(
  label: string,
  flagged: boolean,
  column: { x: number; width: number },
): FactLayout['label'] {
  // On its pill a label may run a little past the inner width, less the room the pill adds.
  const maxWidth = flagged ? column.width + FLAG.overhang - FLAG.room : column.width;
  const text = clipText(label, LABEL_STYLE, maxWidth);
  const width = measureText(text, LABEL_STYLE);
  const cut = measureText(label, LABEL_STYLE) > maxWidth;
  if (!flagged) {
    return { text, x: column.x, baseline: LABEL_BASELINE, width, cut, flag: null };
  }
  return {
    text,
    x: column.x + FLAG_LABEL_INSET,
    baseline: FLAG.baseline,
    width,
    cut,
    flag: {
      x: column.x - FLAG.outset,
      y: FLAG.top,
      width: width + FLAG.room,
      height: FLAG.height,
    },
  };
}

const DATE_STYLE = { face: 'regular', size: CANVAS.type.text } as const;

/** True when a date line fits its tile whole. The builder of a fact picks a line that does. */
export function dateLineFits(line: string): boolean {
  return measureText(line, DATE_STYLE) <= INNER_WIDTH;
}

function layoutDateLine(dateLine: string, width: number): NonNullable<FactLayout['dateLine']> {
  const text = clipText(dateLine, DATE_STYLE, width);
  return {
    text,
    width: measureText(text, DATE_STYLE),
    cut: measureText(dateLine, DATE_STYLE) > width,
  };
}

/** One fact in its tile: every size and position, with the measured width of each line. */
export function layoutFact(fact: FactModel, column: { x: number; width: number }): FactLayout {
  const base = {
    tile: {
      x: column.x - TILE.padding,
      y: TILE.y,
      width: column.width + 2 * TILE.padding,
      height: TILE.height,
    },
    x: column.x,
    width: column.width,
  };
  const dateLine = fact.dateLine === null ? null : layoutDateLine(fact.dateLine, column.width);
  if (fact.kind === 'phrase') {
    const size = fitOneLine(fact.phrase, 'medium', CANVAS.type.unknown, column.width);
    const width = measureText(fact.phrase, { face: 'medium', size });
    return {
      ...base,
      figure: null,
      phrase: { text: fact.phrase, size, width, fits: width <= column.width },
      label: layoutLabel(fact.label, false, column),
      dateLine,
    };
  }
  return {
    ...base,
    figure: layoutFigure(fact, column),
    phrase: null,
    label: layoutLabel(fact.label, fact.flag, column),
    dateLine,
  };
}

export type FactsRegionProps = {
  facts: readonly FactModel[];
  colors: CanvasColors;
  ground: Ground;
};

/** What the region draws: two facts, one alone, or nothing. */
export function layoutFacts(facts: readonly FactModel[]): readonly FactLayout[] {
  return factColumns(facts).map(({ fact, column }) => layoutFact(fact, column));
}

/** Each fact with the column it stands in. */
export function factColumns(
  facts: readonly FactModel[],
): { fact: FactModel; column: { x: number; width: number } }[] {
  const [first, second] = facts;
  if (first === undefined) {
    return [];
  }
  return second === undefined
    ? [{ fact: first, column: LONE_COLUMN }]
    : [
        { fact: first, column: FACT_COLUMNS[0] },
        { fact: second, column: FACT_COLUMNS[1] },
      ];
}

/** A tile's ground and the two colors of its lines. */
type TileColors = { fill: string; ink: string; secondary: string };

function drawFact(fact: FactLayout, tone: TileColors, colors: CanvasColors): JSX.Element {
  const { tile, figure, phrase, label, dateLine } = fact;
  return (
    <>
      <Rect
        x={tile.x}
        y={tile.y}
        width={tile.width}
        height={tile.height}
        fill={tone.fill}
        rx={CANVAS.radius.stat}
      />
      {label.flag === null ? null : (
        <Rect
          x={label.flag.x}
          y={label.flag.y}
          width={round1(label.flag.width)}
          height={label.flag.height}
          fill={colors.highlight}
          rx={label.flag.height / 2}
        />
      )}
      {label.text === '' ? null : (
        <CanvasText
          x={label.x}
          y={label.baseline}
          face="medium"
          size={CANVAS.type.small}
          fill={label.flag === null ? tone.secondary : colors.onHighlight}
        >
          {label.text}
        </CanvasText>
      )}
      {figure?.about == null ? null : (
        <CanvasText
          x={figure.about.x}
          y={FIGURE_BASELINE}
          face="medium"
          size={CANVAS.type.caption}
          fill={tone.ink}
        >
          {figure.about.text}
        </CanvasText>
      )}
      {figure === null ? null : (
        <CanvasText
          x={figure.x}
          y={FIGURE_BASELINE}
          face="bold"
          size={figure.size}
          tracking={CANVAS.track.number}
          fill={tone.ink}
        >
          {figure.text}
        </CanvasText>
      )}
      {phrase === null ? null : (
        <CanvasText x={fact.x} y={PHRASE_BASELINE} face="medium" size={phrase.size} fill={tone.ink}>
          {phrase.text}
        </CanvasText>
      )}
      {dateLine === null ? null : (
        <CanvasText
          x={fact.x}
          y={DATE_BASELINE}
          face="regular"
          size={CANVAS.type.text}
          fill={tone.ink}
        >
          {dateLine.text}
        </CanvasText>
      )}
    </>
  );
}

/**
 * The two tiles, or the one. On paper a tile is the blue tint; on a poster it is white and its lines take the
 * light theme's text colors in both themes.
 */
export function FactsRegion(props: FactsRegionProps): JSX.Element {
  const { facts, colors, ground } = props;
  const tone: TileColors =
    ground === 'poster'
      ? { fill: colors.onHero, ink: colors.lightText, secondary: colors.lightTextSecondary }
      : { fill: colors.tintBlue, ink: colors.text, secondary: colors.textSecondary };
  return (
    <>
      {layoutFacts(facts).map((fact) => (
        <Fragment key={fact.x}>{drawFact(fact, tone, colors)}</Fragment>
      ))}
    </>
  );
}
