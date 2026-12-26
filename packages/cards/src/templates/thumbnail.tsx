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
import { clipText, fitTitle, measureText } from '../layout-text.ts';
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
/** The same above the pill of an open seat, which has the picture's foot. */
const DRAWING_OPEN = { size: 400, foot: 172 } as const;
const DISTRICT_OPEN = { size: 340, foot: 202 } as const;
/** The issue's tile and the icon on it. */
const ISSUE = { size: 130, icon: 82 } as const;
/** The pill at the picture's top right: its height, and the room inside its ends. */
const PILL = { height: 130, padding: 39 } as const;
/** The top of the pill at the picture's foot. */
const OPEN_TOP = PICTURE.height - 26 - PILL.height;
/**
 * The words under the picture: the title's cap top from the picture's foot, what its line step adds
 * to its size, and the step from its last line to the line under it. The more lines, the closer they
 * are set, so the figure at the foot keeps its air.
 */
const ONE_LINE = { capTop: 72, gap: 0, under: 114 } as const;
const TWO_LINES = { capTop: 60, gap: 13, under: 102 } as const;
const THREE_LINES = { capTop: 46, gap: 5, under: 98 } as const;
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

/** One line in a pill on a tile's picture: at its top right, or at its foot from the left. */
export function CornerPill(props: {
  text: string;
  face: 'medium' | 'label';
  fill: string;
  ink: string;
  corner?: 'topRight' | 'bottomLeft';
}): JSX.Element {
  const { text, face, fill, ink, corner = 'topRight' } = props;
  const size = CANVAS.type.gridTile.words;
  const width = measureText(text, { face, size }) + 2 * PILL.padding;
  const top = corner === 'topRight';
  const x = top ? CANVAS.width - PICTURE.inset - width : PICTURE.inset;
  const y = top ? PICTURE.inset : OPEN_TOP;
  return (
    <>
      <Rect
        x={round1(x)}
        y={y}
        width={round1(width)}
        height={PILL.height}
        fill={fill}
        rx={PILL.height / 2}
      />
      <CanvasText
        x={x + PILL.padding}
        y={centeredBaseline(y + PILL.height / 2, size)}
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
  size: number;
  lines: { text: string; baseline: number }[];
  /** The baseline of the line under the title. */
  under: number;
};

/** A last line of a number or a letter takes the word before it: "District 41". */
function withoutOrphan(lines: readonly string[], size: number): readonly string[] {
  const last = lines.at(-1) ?? '';
  const before = lines.at(-2) ?? '';
  const at = before.lastIndexOf(' ');
  if (Array.from(last).length > ORPHAN || at <= 0) {
    return lines;
  }
  const joined = `${before.slice(at + 1)} ${last}`;
  return measureText(joined, { face: 'title', size }) > TILE_MEASURE
    ? lines
    : [...lines.slice(0, -2), before.slice(0, at), joined];
}

/**
 * A tile's title from the foot of its picture, and where the next line stands. No word of it is cut
 * and the part that names its seat stays, at the steps of an office's title, or at the two-line
 * steps of a person's name, whose picture is taller.
 */
export function layoutTileTitle(
  title: string,
  pictureHeight: number,
  steps: readonly (readonly [number, number])[] = CANVAS.type.gridTile.title,
): TileTitleLayout {
  const { size, lines: fitted } = fitTitle(title, steps, TILE_MEASURE);
  const lines = withoutOrphan(fitted, size);
  const room = lines.length < 2 ? ONE_LINE : lines.length === 2 ? TWO_LINES : THREE_LINES;
  const first = pictureHeight + Math.round(room.capTop + CAP_HEIGHT * size);
  const step = size + room.gap;
  return {
    size,
    lines: lines.map((text, index) => ({ text, baseline: first + index * step })),
    under: first + Math.max(0, lines.length - 1) * step + room.under,
  };
}

/** The title's lines. */
export function TileTitle(props: { title: TileTitleLayout; fill: string }): JSX.Element {
  return (
    <>
      {props.title.lines.map((line) => (
        <CanvasText
          key={String(line.baseline)}
          x={TILE_MARGIN}
          y={line.baseline}
          face="title"
          size={props.title.size}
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
  /** Whether the pill of an open seat stands under it. */
  open: boolean;
  ground: string;
  colors: CanvasColors;
  gradientId: string;
}): JSX.Element {
  const { picture, open, ground, colors, gradientId } = props;
  if (picture.kind === 'drawing') {
    const { size, foot } = open ? DRAWING_OPEN : DRAWING;
    return (
      <OfficeArt
        id={picture.illustrationId}
        x={(CANVAS.width - size) / 2}
        y={PICTURE.height - foot - size}
        size={size}
        roles={artRoles(colors, ground)}
        gradientId={gradientId}
      />
    );
  }
  // The gradient is written in the shape's own units, corner to corner as in a drawing.
  const { width, height } = outlineViewBox(picture.outline.bbox);
  const { size, foot } = open ? DISTRICT_OPEN : DISTRICT;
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
        x={(CANVAS.width - size) / 2}
        y={PICTURE.height - foot - size}
        size={size}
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
      <Picture
        picture={model.picture}
        open={model.open !== null}
        ground={ground}
        colors={colors}
        gradientId={`${id}a`}
      />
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
      {model.open === null ? null : (
        <CornerPill
          text={model.open}
          face="medium"
          fill={colors.surface}
          ink={colors.text}
          corner="bottomLeft"
        />
      )}
      <TileTitle title={title} fill={colors.text} />
      <Place model={model} baseline={title.under} colors={colors} />
      {model.figure === null ? null : <Figure figure={model.figure} colors={colors} />}
      {model.missing === null ? null : (
        <CanvasText
          x={TILE_MARGIN}
          y={TILE_FOOT}
          face={TILE_WORDS.face}
          size={TILE_WORDS.size}
          fill={colors.textSecondary}
        >
          {model.missing}
        </CanvasText>
      )}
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
