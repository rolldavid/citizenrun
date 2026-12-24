import type { JSX } from 'react';
import { assertNever, isIssueId } from '@citizenrun/shared';
import { Rect } from '@citizenrun/cards/primitives';
import { DistrictShape } from '../art/district-shape.tsx';
import { IssueIcon } from '../art/issue-icon.tsx';
import { OfficeArt } from '../art/office-art.tsx';
import type { OfficeArtBodyRoles } from '../art/office-art.tsx';
import { CANVAS, CAP_HEIGHT, round1 } from '../canvas.ts';
import type { CanvasColors } from '../colors.ts';
import {
  baselineFromCapTop,
  clipText,
  fitNumber,
  fitOneLine,
  fitWrapped,
  layoutText,
} from '../layout-text.ts';
import type { ThumbModel } from '../model/thumbnail.ts';
import {
  GlowDef,
  gradientLine,
  LinearGradientDef,
  paintOf,
  twoStops,
  useCanvasId,
} from '../primitives/gradients.tsx';
import { CanvasText } from '../regions/canvas-text.tsx';
import { IssueTile } from '../regions/kicker.tsx';
import { Frame, OfficeThumb, tileIssue } from './thumbnail.tsx';
import type { KindProps } from './thumbnail.tsx';
import { CandidateThumbnailCanvas } from './thumbnail-candidate.tsx';
import { Lines, StatementThumb, TITLE, TOP } from './thumbnail-statement.tsx';
import type { Line } from './thumbnail-statement.tsx';

export { layoutStatementThumb } from './thumbnail-statement.tsx';
export type { StatementThumbLayout } from './thumbnail-statement.tsx';

// CARD-thumbnail, the kinds the app does not draw (D-1052): a poster: the statement on the
// poster's ground over the district and the office. A deadline: the count in a wash panel, then the
// closing date and the office. A title page: its sentence over its tile. A filing and a story are
// the statement kind, in thumbnail-statement.tsx. The office kind, in thumbnail.tsx, and the
// candidate kind, in thumbnail-candidate.tsx, are the app's too. This file reaches the server only,
// through `@citizenrun/cards/server`.

export type KindThumbnailCanvasProps = { model: ThumbModel; colors: CanvasColors; width: number };

/** The foot of the margin box and its right side. */
const RIGHT = CANVAS.width - CANVAS.margin;
const FOOT = CANVAS.height - CANVAS.margin;

/**
 * A poster: the room its white plate adds round the tile and to the tile's radius; how far the
 * statement starts left of the margin, its cap top with no tile over it (the first line a poster's
 * glow leaves clear), and its line step as a share of its size; the district's square, which stands
 * on its foot against the right margin and is as large as the statement leaves room for; the room
 * round a drawing on the plate that stands in for a district; and the office's lines.
 */
const POSTER = {
  plateOutset: 12,
  plateRadius: CANVAS.radius.thumbTile + 10,
  bearing: 4,
  capTopAlone: 172,
  leading: 0.96,
  district: { max: 374, min: 240, foot: 1074, clearance: 44 },
  platePadding: 28,
  officeBaseline: 1180,
  officeStep: 86,
  officeLines: 2,
} as const;

/**
 * A deadline: the wash panel; the count by its inset and its baseline, with the caption under it;
 * then the closing date, and the office's lines.
 */
const DEADLINE = {
  panel: { x: CANVAS.margin, y: TOP, width: CANVAS.measure, height: 600 },
  countInset: 44,
  countBaseline: 430,
  captionInset: 56,
  captionBaseline: 580,
  closesBaseline: 800,
  officeBaseline: 960,
  officeStep: 88,
  officeLines: 3,
} as const;
/** The caption under the count: the first of 104, 88 and 72 that fits its panel. */
const DEADLINE_CAPTION_SIZES: readonly number[] = [
  CANVAS.type.thumb.deadlineCaption,
  CANVAS.type.thumb.deadlineCloses,
  CANVAS.type.thumb.caption,
];

/** A title page's tile: whole, at the foot of the canvas, inside the margin. */
const BIG_TILE = { size: 460, x: RIGHT - 460, y: FOOT - 460 } as const;
/** The shares of a tile's side its corner radius, its glyph's inset and its glyph take: an issue tile's. */
const TILE_SHARE = { radius: 0.3, inset: 0.18, glyph: 0.64 } as const;

/** Lines of one size from a first baseline down, a step apart. */
function stack(lines: readonly string[], first: number, step: number): Line[] {
  return lines.map((text, index) => ({ text, baseline: round1(first + index * step) }));
}

export type PosterThumbLayout = {
  statement: { size: number; x: number; lines: Line[]; cut: boolean };
  /** The district's square, or the plate's when the drawing stands in its place. */
  district: { x: number; y: number; size: number };
  office: { lines: Line[]; cut: boolean };
};

/** Every line of a poster thumbnail and its district's square; `tiled` says whether a tile stands over the statement. */
export function layoutPosterThumb(
  model: Extract<ThumbModel, { kind: 'poster' }>,
  tiled: boolean,
): PosterThumbLayout {
  const fitted = fitWrapped(model.statement, 'bold', CANVAS.type.thumb.statement, CANVAS.measure);
  const first = baselineFromCapTop(tiled ? TITLE.capTopTiled : POSTER.capTopAlone, fitted.size);
  const statement = stack(fitted.lines, first, Math.round(fitted.size * POSTER.leading));
  const statementFoot = statement.at(-1)?.baseline ?? first;
  const { max, min, foot, clearance } = POSTER.district;
  const size = Math.min(max, Math.max(min, Math.floor(foot - statementFoot - clearance)));
  const office = layoutText(
    model.office,
    { face: 'medium', size: CANVAS.type.thumb.office },
    CANVAS.measure,
    POSTER.officeLines,
  );
  return {
    statement: {
      size: fitted.size,
      x: CANVAS.margin - POSTER.bearing,
      lines: statement,
      cut: fitted.cut,
    },
    district: { x: RIGHT - size, y: foot - size, size },
    office: {
      lines: stack(office.lines, POSTER.officeBaseline, POSTER.officeStep),
      cut: office.cut,
    },
  };
}

/**
 * The roles of a drawing on a poster's white plate: the same in both themes, so no color of the
 * paper theme reaches the poster. Its body is flat, in the poster's own blue.
 */
function plateRoles(colors: CanvasColors): OfficeArtBodyRoles {
  return {
    ink: colors.posterBg,
    paper: colors.onHero,
    tone: colors.onHeroSecondary,
    spot: colors.accent,
  };
}

/**
 * A poster's thumbnail, the same in both themes: the poster's ground under its coral glow, the
 * issue's tile on a white plate with the light theme's pair, the statement, the district whole (or
 * the office's drawing on a white plate where there is no outline), and the office.
 */
function PosterThumb(props: KindProps<'poster'>): JSX.Element {
  const { model, colors, width, id } = props;
  const issueId = tileIssue(model.issueId, colors);
  const issue = issueId === null ? undefined : colors.issue[issueId];
  const tiled = issueId !== null && issue !== undefined;
  const { statement, district, office } = layoutPosterThumb(model, tiled);
  const glowId = `${id}o`;
  const radius = CANVAS.glow.radius;
  const plate = CANVAS.type.thumb.tile + 2 * POSTER.plateOutset;
  return (
    <Frame width={width}>
      <Rect x={0} y={0} width={CANVAS.width} height={CANVAS.height} fill={colors.posterBg} />
      <GlowDef
        id={glowId}
        cx={CANVAS.width}
        cy={0}
        r={radius}
        color={colors.highlight}
        peak={CANVAS.glow.peak}
        fadeAt={CANVAS.glow.fadeAt}
      />
      <Rect x={CANVAS.width - radius} y={0} width={radius} height={radius} fill={paintOf(glowId)} />
      {tiled ? (
        <>
          <Rect
            x={CANVAS.margin - POSTER.plateOutset}
            y={TOP - POSTER.plateOutset}
            width={plate}
            height={plate}
            fill={colors.onHero}
            rx={POSTER.plateRadius}
          />
          <IssueTile
            id={issueId}
            x={CANVAS.margin}
            y={TOP}
            size={CANVAS.type.thumb.tile}
            tint={issue.tintLight}
            color={issue.colorLight}
          />
        </>
      ) : null}
      <Lines
        lines={statement.lines}
        x={statement.x}
        face="bold"
        size={statement.size}
        tracking={CANVAS.track.statement}
        fill={colors.posterText}
      />
      {model.outline === null ? (
        <>
          <Rect
            x={district.x}
            y={district.y}
            width={district.size}
            height={district.size}
            fill={colors.onHero}
            rx={CANVAS.radius.plate}
          />
          <OfficeArt
            id={model.illustrationId}
            x={district.x + POSTER.platePadding}
            y={district.y + POSTER.platePadding}
            size={district.size - 2 * POSTER.platePadding}
            roles={plateRoles(colors)}
            gradientId={`${id}a`}
          />
        </>
      ) : (
        <DistrictShape
          svg={model.outline.svg}
          bbox={model.outline.bbox}
          x={district.x}
          y={district.y}
          size={district.size}
          fill={colors.posterText}
        />
      )}
      <Lines
        lines={office.lines}
        face="medium"
        size={CANVAS.type.thumb.office}
        fill={colors.posterText}
      />
    </Frame>
  );
}

export type DeadlineThumbLayout = {
  count: { text: string; size: number; x: number; baseline: number };
  caption: { text: string; size: number; x: number; baseline: number };
  closes: Line | null;
  office: { lines: Line[]; cut: boolean };
};

/** Every line of a deadline thumbnail. */
export function layoutDeadlineThumb(
  model: Extract<ThumbModel, { kind: 'deadline' }>,
): DeadlineThumbLayout {
  const { panel } = DEADLINE;
  const count = String(model.days);
  // The count is as large as its panel is wide, and no taller than the room over its baseline.
  const countSize = Math.min(
    fitNumber(count, panel.width - 2 * DEADLINE.countInset, CANVAS.type.thumb.deadlineCount),
    Math.floor((DEADLINE.countBaseline - panel.y - DEADLINE.countInset) / CAP_HEIGHT),
  );
  const captionWidth = panel.width - 2 * DEADLINE.captionInset;
  const captionSize = fitOneLine(model.caption, 'medium', DEADLINE_CAPTION_SIZES, captionWidth);
  const closes = clipText(
    model.closes,
    { face: 'medium', size: CANVAS.type.thumb.deadlineCloses },
    CANVAS.measure,
  );
  const office = layoutText(
    model.office,
    { face: 'medium', size: CANVAS.type.thumb.office },
    CANVAS.measure,
    DEADLINE.officeLines,
  );
  return {
    count: {
      text: count,
      size: countSize,
      x: panel.x + DEADLINE.countInset,
      baseline: DEADLINE.countBaseline,
    },
    caption: {
      text: clipText(model.caption, { face: 'medium', size: captionSize }, captionWidth),
      size: captionSize,
      x: panel.x + DEADLINE.captionInset,
      baseline: DEADLINE.captionBaseline,
    },
    closes: closes === '' ? null : { text: closes, baseline: DEADLINE.closesBaseline },
    office: {
      lines: stack(office.lines, DEADLINE.officeBaseline, DEADLINE.officeStep),
      cut: office.cut,
    },
  };
}

/**
 * A deadline's thumbnail: the day count in a wash panel with what it counts, then the date filing
 * closes, which the count never goes without, and the office. No ring, no flag.
 */
function DeadlineThumb(props: KindProps<'deadline'>): JSX.Element {
  const { model, colors, width, id } = props;
  const { count, caption, closes, office } = layoutDeadlineThumb(model);
  const washId = `${id}w`;
  const { panel } = DEADLINE;
  return (
    <Frame width={width}>
      <Rect x={0} y={0} width={CANVAS.width} height={CANVAS.height} fill={colors.surface} />
      <LinearGradientDef
        id={washId}
        line={gradientLine(CANVAS.gradient.wash, panel)}
        stops={twoStops(colors.tintBlue, colors.tintViolet)}
      />
      <Rect
        x={panel.x}
        y={panel.y}
        width={panel.width}
        height={panel.height}
        fill={paintOf(washId)}
        rx={CANVAS.radius.thumbPanel}
      />
      <CanvasText
        x={count.x}
        y={count.baseline}
        face="bold"
        size={count.size}
        tracking={CANVAS.track.number}
        fill={colors.text}
      >
        {count.text}
      </CanvasText>
      {caption.text === '' ? null : (
        <CanvasText
          x={caption.x}
          y={caption.baseline}
          face="medium"
          size={caption.size}
          fill={colors.text}
        >
          {caption.text}
        </CanvasText>
      )}
      {closes === null ? null : (
        <CanvasText
          x={CANVAS.margin}
          y={closes.baseline}
          face="medium"
          size={CANVAS.type.thumb.deadlineCloses}
          fill={colors.text}
        >
          {closes.text}
        </CanvasText>
      )}
      <Lines
        lines={office.lines}
        face="medium"
        size={CANVAS.type.thumb.office}
        fill={colors.text}
      />
    </Frame>
  );
}

/** A title page's sentence across the measure, from the top of the canvas. */
export function layoutTitleThumb(model: Extract<ThumbModel, { kind: 'titlePage' }>): {
  size: number;
  lines: Line[];
  cut: boolean;
} {
  const fitted = fitWrapped(
    model.sentence,
    'title',
    CANVAS.type.thumb.title,
    CANVAS.measure,
    CANVAS.track.title,
  );
  return {
    size: fitted.size,
    lines: stack(
      fitted.lines,
      baselineFromCapTop(TITLE.capTopAlone, fitted.size),
      fitted.size + TITLE.lineGap,
    ),
    cut: fitted.cut,
  };
}

/**
 * A title page's tile, whole. With an issue it is that issue's tile. A card with no issue takes the
 * brand: the tile is the blue tint and its glyph is painted corner to corner like the body of a drawing.
 */
function BigTile(props: {
  model: Extract<ThumbModel, { kind: 'titlePage' }>;
  colors: CanvasColors;
  gradientId: string;
}): JSX.Element | null {
  const { model, colors, gradientId } = props;
  const { size, x, y } = BIG_TILE;
  const own = model.fill === 'issue' ? tileIssue(model.iconIssueId, colors) : null;
  const issue = own === null ? undefined : colors.issue[own];
  if (own !== null && issue !== undefined) {
    return <IssueTile id={own} x={x} y={y} size={size} tint={issue.tint} color={issue.color} />;
  }
  if (!isIssueId(model.iconIssueId)) {
    return null;
  }
  return (
    <>
      <LinearGradientDef
        id={gradientId}
        line={{ x1: x, y1: y, x2: x + size, y2: y + size }}
        stops={twoStops(colors.artStart, colors.artEnd)}
      />
      <Rect
        x={x}
        y={y}
        width={size}
        height={size}
        fill={colors.tintBlue}
        rx={Math.round(size * TILE_SHARE.radius)}
      />
      <IssueIcon
        id={model.iconIssueId}
        x={x + size * TILE_SHARE.inset}
        y={y + size * TILE_SHARE.inset}
        size={size * TILE_SHARE.glyph}
        fill={paintOf(gradientId)}
      />
    </>
  );
}

/** A title page's thumbnail: its sentence, and its tile at the foot. A canvas with no figure has nothing in the heaviest face. */
function TitlePageThumb(props: KindProps<'titlePage'>): JSX.Element {
  const { model, colors, width, id } = props;
  const { size, lines } = layoutTitleThumb(model);
  return (
    <Frame width={width}>
      <Rect x={0} y={0} width={CANVAS.width} height={CANVAS.height} fill={colors.surface} />
      <Lines
        lines={lines}
        face="title"
        size={size}
        tracking={CANVAS.track.title}
        fill={colors.text}
      />
      <BigTile model={model} colors={colors} gradientId={`${id}i`} />
    </Frame>
  );
}

/**
 * A thumbnail of any kind as a 4:5 canvas `width` wide. It is hidden from screen readers: the cell
 * around it carries the alt text of the card it stands for.
 */
export function KindThumbnailCanvas(props: KindThumbnailCanvasProps): JSX.Element {
  const { model, colors, width } = props;
  const id = useCanvasId();
  switch (model.kind) {
    case 'office':
      return OfficeThumb({ model, colors, width, id });
    case 'candidate':
      return CandidateThumbnailCanvas({ model, colors, width });
    case 'poster':
      return PosterThumb({ model, colors, width, id });
    case 'deadline':
      return DeadlineThumb({ model, colors, width, id });
    case 'titlePage':
      return TitlePageThumb({ model, colors, width, id });
    case 'statement':
      return StatementThumb({ model, colors, width, id });
    default:
      return assertNever(model);
  }
}
