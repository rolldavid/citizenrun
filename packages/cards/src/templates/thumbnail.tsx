import type { JSX, ReactNode } from 'react';
import { isIssueId, outlineViewBox } from '@citizenrun/shared';
import type { IssueId } from '@citizenrun/shared';
import { Rect, Svg, svgRootProps } from '@citizenrun/cards/primitives';
import { DistrictShape } from '../art/district-shape.tsx';
import { IssueIcon } from '../art/issue-icon.tsx';
import { LevelGlyph } from '../art/level-glyph.tsx';
import { OfficeArt } from '../art/office-art.tsx';
import { CANVAS, CAP_HEIGHT, round1 } from '../canvas.ts';
import { artRoles } from '../colors.ts';
import type { CanvasColors } from '../colors.ts';
import { clipText, layoutText, measureText } from '../layout-text.ts';
import type { TextStyle } from '../layout-text.ts';
import {
  FIGURE_GAP,
  figureSize,
  TILE_MARGIN,
  TILE_MEASURE,
  TILE_WORDS,
} from '../model/thumbnail.ts';
import type { OfficeThumbModel, ThumbFigure, ThumbModel } from '../model/thumbnail.ts';
import { LinearGradientDef, paintOf, twoStops, useCanvasId } from '../primitives/gradients.tsx';
import { CanvasText } from '../regions/canvas-text.tsx';

// CARD-thumbnail: a card in a grid cell, on the same 4:5 box as the card with nothing smaller than
// a cell can show. This file holds the office kind, led by its picture: the drawing whole on its
// family's tint, or the district's shape, with the lead issue's tile and the filing date over it;
// then the title, the level with the place, and the one strongest figure. The candidate's is in
// thumbnail-candidate.tsx and is the app's too; the remaining kinds are the server's (D-1052).

export type ThumbnailCanvasProps = { model: OfficeThumbModel; colors: CanvasColors; width: number };

const VIEW_BOX = `0 0 ${String(CANVAS.width)} ${String(CANVAS.height)}`;

/** The picture: its height, and how far what stands on its corners keeps from the edges. */
const PICTURE = { height: 756, inset: 54 } as const;
/** The drawing's square and the shape's, each centered, with the room under it. */
const DRAWING = { size: 540, foot: 22 } as const;
const DISTRICT = { size: 454, foot: 65 } as const;
/** The issue's tile and the icon on it. */
const ISSUE = { size: 130, icon: 82 } as const;
/** The pill at the picture's top right: its height, and the room inside its ends. */
const PILL = { height: 130, padding: 39 } as const;
/**
 * The words under the picture: the title's first baseline from the picture's foot, and the step
 * from its last line to the line under it. A title of two lines is set closer, so the figure at the
 * foot keeps its air.
 */
const ONE_LINE = { baseline: 141, under: 114 } as const;
const TWO_LINES = { baseline: 129, step: 106, under: 102 } as const;
/** The most characters of a last line that is not left alone under the first. */
const ORPHAN = 3;
/** The level's mark: its side, its glyph's, and the room before the place. */
const MARK = { size: 93, glyph: 65, gap: 26 } as const;
/** The baseline at the foot of the tile. */
export const TILE_FOOT = 1285;

/** The issue whose tile a thumbnail carries: one this build knows and the colors hold; else null. */
export function tileIssue(issueId: string | null, colors: CanvasColors): IssueId | null {
  return issueId !== null && isIssueId(issueId) && Object.hasOwn(colors.issue, issueId)
    ? issueId
    : null;
}

/** The root of a thumbnail: a 4:5 canvas `width` wide. */
export function Frame(props: { width: number; children: ReactNode }): JSX.Element {
  return (
    <Svg
      width={props.width}
      height={round1((props.width * CANVAS.height) / CANVAS.width)}
      viewBox={VIEW_BOX}
      {...svgRootProps()}
    >
      {props.children}
    </Svg>
  );
}

/** The baseline that centers a line of capitals and figures on `middle`. */
function centeredBaseline(middle: number, size: number): number {
  return middle + (CAP_HEIGHT * size) / 2;
}

/** One line in a pill at the top right of a tile's picture. */
export function CornerPill(props: {
  text: string;
  face: 'medium' | 'label';
  fill: string;
  ink: string;
}): JSX.Element {
  const { text, face, fill, ink } = props;
  const size = CANVAS.type.gridTile.words;
  const width = measureText(text, { face, size }) + 2 * PILL.padding;
  const x = CANVAS.width - PICTURE.inset - width;
  return (
    <>
      <Rect
        x={round1(x)}
        y={PICTURE.inset}
        width={round1(width)}
        height={PILL.height}
        fill={fill}
        rx={PILL.height / 2}
      />
      <CanvasText
        x={x + PILL.padding}
        y={centeredBaseline(PICTURE.inset + PILL.height / 2, size)}
        face={face}
        size={size}
        fill={ink}
      >
        {text}
      </CanvasText>
    </>
  );
}

export type TileTitleLayout = {
  lines: { text: string; baseline: number }[];
  /** The baseline of the line under the title. */
  under: number;
};

/**
 * The two lines of a title. A last line of a number or a letter takes the word before it, "District
 * 41". A title too long for two lines is cut before a last part with a number, which tells two
 * seats of one body apart: "Fixture County Com…", "District 4".
 */
function titleLines(title: string, style: TextStyle): readonly string[] {
  const { lines, cut } = layoutText(title, style, TILE_MEASURE, 2);
  const [first, last] = lines;
  if (first === undefined || last === undefined) {
    return lines;
  }
  if (cut) {
    const comma = title.lastIndexOf(', ');
    const part = title.slice(comma + 2);
    return comma <= 0 || !/\d/.test(part) || measureText(part, style) > TILE_MEASURE
      ? lines
      : [clipText(title.slice(0, comma), style, TILE_MEASURE), part];
  }
  const at = first.lastIndexOf(' ');
  return Array.from(last).length > ORPHAN || at <= 0
    ? lines
    : [first.slice(0, at), `${first.slice(at + 1)} ${last}`];
}

/** A tile's title from the foot of its picture, two lines at most, and where the next line stands. */
export function layoutTileTitle(title: string, pictureHeight: number): TileTitleLayout {
  const style = { face: 'title', size: CANVAS.type.gridTile.title } as const;
  const lines = titleLines(title, style);
  if (lines.length < 2) {
    const baseline = pictureHeight + ONE_LINE.baseline;
    return {
      lines: lines.map((text) => ({ text, baseline })),
      under: baseline + ONE_LINE.under,
    };
  }
  const first = pictureHeight + TWO_LINES.baseline;
  return {
    lines: lines.map((text, index) => ({
      text,
      baseline: first + index * TWO_LINES.step,
    })),
    under: first + TWO_LINES.step + TWO_LINES.under,
  };
}

/** The title's lines. */
export function TileTitle(props: { lines: TileTitleLayout['lines']; fill: string }): JSX.Element {
  return (
    <>
      {props.lines.map((line) => (
        <CanvasText
          key={String(line.baseline)}
          x={TILE_MARGIN}
          y={line.baseline}
          face="title"
          size={CANVAS.type.gridTile.title}
          tracking={CANVAS.track.title}
          fill={props.fill}
        >
          {line.text}
        </CanvasText>
      ))}
    </>
  );
}

/** The drawing, whole, or the district's shape in the drawings' own two blues. */
function Picture(props: {
  picture: OfficeThumbModel['picture'];
  ground: string;
  colors: CanvasColors;
  gradientId: string;
}): JSX.Element {
  const { picture, ground, colors, gradientId } = props;
  if (picture.kind === 'drawing') {
    return (
      <OfficeArt
        id={picture.illustrationId}
        x={(CANVAS.width - DRAWING.size) / 2}
        y={PICTURE.height - DRAWING.foot - DRAWING.size}
        size={DRAWING.size}
        roles={artRoles(colors, ground)}
        gradientId={gradientId}
      />
    );
  }
  // The gradient is written in the shape's own units, corner to corner as in a drawing.
  const { width, height } = outlineViewBox(picture.outline.bbox);
  return (
    <>
      <LinearGradientDef
        id={gradientId}
        line={{ x1: 0, y1: 0, x2: width, y2: height }}
        stops={twoStops(colors.artStart, colors.artEnd)}
      />
      <DistrictShape
        svg={picture.outline.svg}
        bbox={picture.outline.bbox}
        x={(CANVAS.width - DISTRICT.size) / 2}
        y={PICTURE.height - DISTRICT.foot - DISTRICT.size}
        size={DISTRICT.size}
        fill={paintOf(gradientId)}
      />
    </>
  );
}

/** The level's mark, then the place, cut to what is left of the line. */
function Place(props: {
  model: OfficeThumbModel;
  baseline: number;
  colors: CanvasColors;
}): JSX.Element {
  const { model, baseline, colors } = props;
  const mark = colors.level[model.level];
  const { size } = TILE_WORDS;
  const middle = baseline - (CAP_HEIGHT * size) / 2;
  const x = TILE_MARGIN + MARK.size + MARK.gap;
  return (
    <>
      <Rect
        x={TILE_MARGIN}
        y={round1(middle - MARK.size / 2)}
        width={MARK.size}
        height={MARK.size}
        fill={mark.tint}
        rx={CANVAS.radius.gridLevel}
      />
      <LevelGlyph
        id={model.level}
        x={TILE_MARGIN + (MARK.size - MARK.glyph) / 2}
        y={middle - MARK.glyph / 2}
        size={MARK.glyph}
        fill={mark.color}
      />
      <CanvasText x={x} y={baseline} face={TILE_WORDS.face} size={size} fill={colors.textSecondary}>
        {clipText(model.place, TILE_WORDS, CANVAS.width - TILE_MARGIN - x)}
      </CanvasText>
    </>
  );
}

/** The figure at the foot, between the word before it and the words after it. */
function Figure(props: { figure: ThumbFigure; colors: CanvasColors }): JSX.Element {
  const { figure, colors } = props;
  const { before, value, after } = figure;
  const size = figureSize(figure);
  const start = TILE_MARGIN + (before === null ? 0 : measureText(before, TILE_WORDS) + FIGURE_GAP);
  const end = start + measureText(value, { face: 'bold', size }) + FIGURE_GAP;
  const word = (text: string, x: number): JSX.Element => (
    <CanvasText
      x={x}
      y={TILE_FOOT}
      face={TILE_WORDS.face}
      size={TILE_WORDS.size}
      fill={colors.textSecondary}
    >
      {text}
    </CanvasText>
  );
  return (
    <>
      {before === null ? null : word(before, TILE_MARGIN)}
      <CanvasText
        x={start}
        y={TILE_FOOT}
        face="bold"
        size={size}
        tracking={CANVAS.track.number}
        fill={colors.text}
      >
        {value}
      </CanvasText>
      {after === null ? null : word(after, end)}
    </>
  );
}

export type KindProps<K extends ThumbModel['kind']> = {
  model: Extract<ThumbModel, { kind: K }>;
  colors: CanvasColors;
  width: number;
  /** A name no other canvas on the page has; each gradient of the thumbnail derives its id from it. */
  id: string;
};

export function OfficeThumb(props: KindProps<'office'>): JSX.Element {
  const { model, colors, width, id } = props;
  const issueId = tileIssue(model.issueId, colors);
  const issue = issueId === null ? undefined : colors.issue[issueId];
  const ground = colors[model.tint];
  const title = layoutTileTitle(model.title, PICTURE.height);
  return (
    <Frame width={width}>
      <Rect x={0} y={0} width={CANVAS.width} height={CANVAS.height} fill={colors.surface} />
      <Rect x={0} y={0} width={CANVAS.width} height={PICTURE.height} fill={ground} />
      <Picture picture={model.picture} ground={ground} colors={colors} gradientId={`${id}a`} />
      {issueId === null || issue === undefined ? null : (
        <>
          <Rect
            x={PICTURE.inset}
            y={PICTURE.inset}
            width={ISSUE.size}
            height={ISSUE.size}
            fill={colors.surface}
            rx={CANVAS.radius.gridIssue}
          />
          <IssueIcon
            id={issueId}
            x={PICTURE.inset + (ISSUE.size - ISSUE.icon) / 2}
            y={PICTURE.inset + (ISSUE.size - ISSUE.icon) / 2}
            size={ISSUE.icon}
            fill={issue.color}
          />
        </>
      )}
      {model.date === null ? null : (
        <CornerPill
          text={model.date.text}
          face="medium"
          fill={model.date.soon ? colors.highlight : colors.surface}
          ink={model.date.soon ? colors.onHighlight : colors.text}
        />
      )}
      <TileTitle lines={title.lines} fill={colors.text} />
      <Place model={model} baseline={title.under} colors={colors} />
      {model.figure === null ? null : <Figure figure={model.figure} colors={colors} />}
    </Frame>
  );
}

/**
 * An office's thumbnail as a 4:5 canvas `width` wide. It is hidden from screen readers: the cell
 * around it carries the alt text of the card it stands for.
 */
export function ThumbnailCanvas(props: ThumbnailCanvasProps): JSX.Element {
  const { model, colors, width } = props;
  return OfficeThumb({ model, colors, width, id: useCanvasId() });
}
