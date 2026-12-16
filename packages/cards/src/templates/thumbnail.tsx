import type { JSX, ReactNode } from 'react';
import { assertNever, isIssueId } from '@citizenrun/shared';
import type { IssueId } from '@citizenrun/shared';
import { Rect, Svg, svgRootProps } from '@citizenrun/cards/primitives';
import { DistrictShape } from '../art/district-shape.tsx';
import { IssueIcon } from '../art/issue-icon.tsx';
import { OfficeArt } from '../art/office-art.tsx';
import type { OfficeArtBodyRoles } from '../art/office-art.tsx';
import { CANVAS, CAP_HEIGHT, round1 } from '../canvas.ts';
import { artRoles } from '../colors.ts';
import type { CanvasColors } from '../colors.ts';
import {
  baselineFromCapTop,
  clipText,
  fitNumber,
  fitOneLine,
  fitWrapped,
  layoutText,
} from '../layout-text.ts';
import type { BigNumberModel } from '../model/region-models.ts';
import {
  THUMB_ABOUT_STYLE,
  THUMB_CAPTION_STYLE,
  THUMB_FIGURE_WIDTH,
  THUMB_LINE_PADDING,
  thumbAboutPrefix,
} from '../model/thumbnail.ts';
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

// CARD-thumbnail: a card in a grid cell, on the same 4:5 box as the card with nothing smaller than
// a cell can show. One drawing per kind, each keeping its card's one heavy element and its drawing
// whole. An office: the lead issue's tile, the title beside the drawing, the one figure with its
// caption, and a pill holding the day count with its date, or the place. A poster: the statement on
// the poster's ground over the district and the office. A deadline: the count in a wash panel, then
// the closing date and the office. A title page: its sentence over its tile. A filing and a story:
// the statement in the title's place beside the drawing. No sticker, no source line, no flag and no
// ruled line.

export type ThumbnailCanvasProps = { model: ThumbModel; colors: CanvasColors; width: number };

const VIEW_BOX = `0 0 ${String(CANVAS.width)} ${String(CANVAS.height)}`;

/** The top of the tile and of the drawing. */
const TOP = 66;
/** The drawing: whole, square, against the right margin. */
const ART_SIZE = 340;
const ART_X = CANVAS.width - CANVAS.margin - ART_SIZE;
/** The title's column, which stops short of the drawing, and its cap top under a tile and without one. */
const TITLE = { width: 560, capTopTiled: 226, capTopAlone: 80, lineGap: 6, maxLines: 4 } as const;
const FIGURE_BASELINE = 1000;
const CAPTION_BASELINE = 1098;
/** The share of its size a figure moves left, so its left side bearing meets the margin. */
const BEARING = 0.02;
/** The pill of the last line: its top, its height, and its line's baseline. */
const PILL = { y: 1160, height: 124, baseline: 1247 } as const;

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

type Line = { text: string; baseline: number };

/** The issue whose tile a thumbnail carries: one this build knows and the colors hold; else null. */
function tileIssue(issueId: string | null, colors: CanvasColors): IssueId | null {
  return issueId !== null && isIssueId(issueId) && Object.hasOwn(colors.issue, issueId)
    ? issueId
    : null;
}

/** The root of a thumbnail: a 4:5 canvas `width` wide. */
function Frame(props: { width: number; children: ReactNode }): JSX.Element {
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

/** Lines of one size from a first baseline down, a step apart. */
function stack(lines: readonly string[], first: number, step: number): Line[] {
  return lines.map((text, index) => ({ text, baseline: round1(first + index * step) }));
}

/** Lines of one face, size and color from the left margin, each on its baseline. */
function Lines(props: {
  lines: readonly Line[];
  x?: number;
  face: 'bold' | 'title' | 'medium';
  size: number;
  tracking?: number;
  fill: string;
}): JSX.Element {
  const { lines, x = CANVAS.margin, face, size, tracking, fill } = props;
  return (
    <>
      {lines.map((line) => (
        <CanvasText
          key={String(line.baseline)}
          x={x}
          y={line.baseline}
          face={face}
          size={size}
          {...(tracking === undefined ? {} : { tracking })}
          fill={fill}
        >
          {line.text}
        </CanvasText>
      ))}
    </>
  );
}

/** Keep a seat identifier visible by continuing below the drawing when the column runs out. */
function titleLayout(
  title: string,
  capTop: number,
): { size: number; lines: { text: string; top: number }[] } {
  const { size, lines, cut } = fitWrapped(
    title,
    'title',
    CANVAS.type.thumb.title,
    TITLE.width,
    CANVAS.track.title,
  );
  const step = size + TITLE.lineGap;
  const column = lines.map((text, index) => ({ text, top: capTop + index * step }));
  if (!cut) return { size, lines: column };

  // No truncated word can precede a continuation. Reserve the area above the largest figure.
  const belowArt = TOP + ART_SIZE + CANVAS.margin / 2;
  const bottom = FIGURE_BASELINE - CANVAS.type.thumb.bigNumber.max;
  const prefix = [];
  let rest = title.normalize('NFC').replace(/\s+/gu, ' ').trim();
  for (const line of column) {
    if (line.top >= belowArt || !rest.startsWith(line.text + ' ')) break;
    prefix.push(line);
    rest = rest.slice(line.text.length + 1);
  }
  const start = Math.max(belowArt, capTop + prefix.length * step);
  const remaining = Math.min(TITLE.maxLines - prefix.length, Math.floor((bottom - start) / step));
  if (remaining > 0) {
    const continuation = layoutText(rest, { face: 'title', size }, CANVAS.measure, remaining);
    if (!continuation.cut) {
      return {
        size,
        lines: [
          ...prefix,
          ...continuation.lines.map((text, index) => ({ text, top: start + index * step })),
        ],
      };
    }
  }
  return { size, lines: column };
}

/** The title's lines from their cap tops. */
function Title(props: { title: string; capTop: number; fill: string }): JSX.Element {
  const { size, lines } = titleLayout(props.title, props.capTop);
  return (
    <>
      {lines.map((line, index) => (
        <CanvasText
          // A title's lines never change order.
          key={String(index)}
          x={CANVAS.margin}
          y={line.top + CAP_HEIGHT * size}
          face="title"
          size={size}
          tracking={CANVAS.track.title}
          fill={props.fill}
        >
          {line.text}
        </CanvasText>
      ))}
    </>
  );
}

/** The one figure fitted across the measure after its estimate word, or the unknown phrase in its place; then the caption. */
function Big(props: { big: BigNumberModel; fill: string }): JSX.Element {
  const { big, fill } = props;
  const caption = clipText(big.caption, THUMB_CAPTION_STYLE, THUMB_FIGURE_WIDTH);
  const prefix = big.kind === 'figure' ? thumbAboutPrefix(big.aboutWord) : 0;
  const size =
    big.kind === 'figure'
      ? fitNumber(big.value, THUMB_FIGURE_WIDTH - prefix, CANVAS.type.thumb.bigNumber)
      : fitOneLine(big.phrase, 'medium', CANVAS.type.heroUnknown, THUMB_FIGURE_WIDTH);
  return (
    <>
      {big.kind !== 'figure' || big.aboutWord === null ? null : (
        <CanvasText
          x={CANVAS.margin}
          y={FIGURE_BASELINE}
          face={THUMB_ABOUT_STYLE.face}
          size={THUMB_ABOUT_STYLE.size}
          fill={fill}
        >
          {big.aboutWord}
        </CanvasText>
      )}
      {big.kind === 'figure' ? (
        <CanvasText
          x={big.aboutWord === null ? CANVAS.margin - BEARING * size : CANVAS.margin + prefix}
          y={FIGURE_BASELINE}
          face="bold"
          size={size}
          tracking={CANVAS.track.number}
          fill={fill}
        >
          {big.value}
        </CanvasText>
      ) : (
        <CanvasText x={CANVAS.margin} y={FIGURE_BASELINE} face="medium" size={size} fill={fill}>
          {big.phrase}
        </CanvasText>
      )}
      {caption === '' ? null : (
        <CanvasText
          x={CANVAS.margin}
          y={CAPTION_BASELINE}
          face={THUMB_CAPTION_STYLE.face}
          size={THUMB_CAPTION_STYLE.size}
          fill={fill}
        >
          {caption}
        </CanvasText>
      )}
    </>
  );
}

/** The last line in its pill across the measure. A date a person acts on is set in the text color. */
function LastLine(props: { line: string; colors: CanvasColors }): JSX.Element | null {
  const { line, colors } = props;
  if (line === '') {
    return null;
  }
  return (
    <>
      <Rect
        x={CANVAS.margin}
        y={PILL.y}
        width={CANVAS.measure}
        height={PILL.height}
        fill={colors.tintBlue}
        rx={PILL.height / 2}
      />
      <CanvasText
        x={CANVAS.margin + THUMB_LINE_PADDING}
        y={PILL.baseline}
        face="medium"
        size={CANVAS.type.thumb.line}
        fill={colors.text}
      >
        {line}
      </CanvasText>
    </>
  );
}

type KindProps<K extends ThumbModel['kind']> = {
  model: Extract<ThumbModel, { kind: K }>;
  colors: CanvasColors;
  width: number;
  /** A name no other canvas on the page has; each gradient of the thumbnail derives its id from it. */
  id: string;
};

function OfficeThumb(props: KindProps<'office'>): JSX.Element {
  const { model, colors, width, id } = props;
  const issueId = tileIssue(model.issueId, colors);
  const issue = issueId === null ? undefined : colors.issue[issueId];
  const tiled = issueId !== null && issue !== undefined;
  return (
    <Frame width={width}>
      <Rect x={0} y={0} width={CANVAS.width} height={CANVAS.height} fill={colors.surface} />
      <OfficeArt
        id={model.illustrationId}
        x={ART_X}
        y={TOP}
        size={ART_SIZE}
        roles={artRoles(colors)}
        gradientId={`${id}a`}
      />
      {tiled ? (
        <IssueTile
          id={issueId}
          x={CANVAS.margin}
          y={TOP}
          size={CANVAS.type.thumb.tile}
          tint={issue.tint}
          color={issue.color}
        />
      ) : null}
      <Title
        title={model.title}
        capTop={tiled ? TITLE.capTopTiled : TITLE.capTopAlone}
        fill={colors.text}
      />
      <Big big={model.big} fill={colors.text} />
      <LastLine line={model.lastLine} colors={colors} />
    </Frame>
  );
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

export type StatementThumbLayout = { size: number; lines: Line[]; cut: boolean };

/**
 * A statement at one size: in the title's column beside the drawing, and across the measure from
 * the first line that starts under it.
 */
function flowStatement(
  statement: string,
  size: number,
  maxLines: number,
  capTop: number,
): { lines: { text: string; top: number }[]; cut: boolean } {
  const style = { face: 'title', size } as const;
  const step = size + TITLE.lineGap;
  const column = layoutText(statement, style, TITLE.width, maxLines);
  const whole = column.lines.map((text, index) => ({ text, top: capTop + index * step }));
  if (!column.cut) {
    return { lines: whole, cut: false };
  }
  // The lines beside the drawing stay in the column; no cut line can precede a continuation.
  const belowArt = TOP + ART_SIZE + CANVAS.margin / 2;
  const prefix: { text: string; top: number }[] = [];
  let rest = statement.normalize('NFC').replace(/\s+/gu, ' ').trim();
  for (const line of whole) {
    if (line.top >= belowArt || !rest.startsWith(line.text + ' ')) break;
    prefix.push(line);
    rest = rest.slice(line.text.length + 1);
  }
  const remaining = maxLines - prefix.length;
  if (remaining <= 0) {
    return { lines: whole, cut: true };
  }
  const start = Math.max(belowArt, capTop + prefix.length * step);
  const continuation = layoutText(rest, style, CANVAS.measure, remaining);
  if (continuation.cut) {
    return { lines: whole, cut: true };
  }
  return {
    lines: [
      ...prefix,
      ...continuation.lines.map((text, index) => ({ text, top: start + index * step })),
    ],
    cut: false,
  };
}

/** A statement in the title's place: the first step at which it is whole; else the last, cut in its column. */
export function layoutStatementThumb(statement: string, tiled: boolean): StatementThumbLayout {
  const capTop = tiled ? TITLE.capTopTiled : TITLE.capTopAlone;
  const steps = CANVAS.type.thumb.headline;
  let last: StatementThumbLayout | null = null;
  for (const [size, maxLines] of steps) {
    const flow = flowStatement(statement, size, maxLines, capTop);
    last = {
      size,
      lines: flow.lines.map((line) => ({
        text: line.text,
        baseline: baselineFromCapTop(line.top, size),
      })),
      cut: flow.cut,
    };
    if (!flow.cut) {
      return last;
    }
  }
  return last ?? { size: steps[0][0], lines: [], cut: false };
}

/** A filing's or a story's thumbnail: the office thumbnail without its number block, the statement in the title's place. */
function StatementThumb(props: KindProps<'statement'>): JSX.Element {
  const { model, colors, width, id } = props;
  const issueId = tileIssue(model.issueId, colors);
  const issue = issueId === null ? undefined : colors.issue[issueId];
  const tiled = issueId !== null && issue !== undefined;
  const { size, lines } = layoutStatementThumb(model.statement, tiled);
  return (
    <Frame width={width}>
      <Rect x={0} y={0} width={CANVAS.width} height={CANVAS.height} fill={colors.surface} />
      <OfficeArt
        id={model.illustrationId}
        x={ART_X}
        y={TOP}
        size={ART_SIZE}
        roles={artRoles(colors)}
        gradientId={`${id}a`}
      />
      {tiled ? (
        <IssueTile
          id={issueId}
          x={CANVAS.margin}
          y={TOP}
          size={CANVAS.type.thumb.tile}
          tint={issue.tint}
          color={issue.color}
        />
      ) : null}
      <Lines
        lines={lines}
        face="title"
        size={size}
        tracking={CANVAS.track.title}
        fill={colors.text}
      />
    </Frame>
  );
}

/**
 * One thumbnail as a 4:5 canvas `width` wide. It is hidden from screen readers: the cell around it
 * carries the alt text of the card it stands for.
 */
export function ThumbnailCanvas(props: ThumbnailCanvasProps): JSX.Element {
  const { model, colors, width } = props;
  const id = useCanvasId();
  switch (model.kind) {
    case 'office':
      return OfficeThumb({ model, colors, width, id });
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
