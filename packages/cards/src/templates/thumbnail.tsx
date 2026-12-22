import type { JSX, ReactNode } from 'react';
import { isIssueId } from '@citizenrun/shared';
import type { IssueId } from '@citizenrun/shared';
import { Rect, Svg, svgRootProps } from '@citizenrun/cards/primitives';
import { OfficeArt } from '../art/office-art.tsx';
import { CANVAS, CAP_HEIGHT, round1 } from '../canvas.ts';
import { artRoles } from '../colors.ts';
import type { CanvasColors } from '../colors.ts';
import { clipText, fitNumber, fitOneLine, fitWrapped, layoutText } from '../layout-text.ts';
import type { BigNumberModel } from '../model/region-models.ts';
import {
  THUMB_ABOUT_STYLE,
  THUMB_CAPTION_STYLE,
  THUMB_FIGURE_WIDTH,
  THUMB_LINE_PADDING,
  thumbAboutPrefix,
} from '../model/thumbnail.ts';
import type { OfficeThumbModel, ThumbModel } from '../model/thumbnail.ts';
import { useCanvasId } from '../primitives/gradients.tsx';
import { CanvasText } from '../regions/canvas-text.tsx';
import { IssueTile } from '../regions/kicker.tsx';

// CARD-thumbnail: a card in a grid cell, on the same 4:5 box as the card with nothing smaller than
// a cell can show, keeping its card's one heavy element and its drawing whole. This file holds the
// office kind: the lead issue's tile, the title beside the drawing, the one figure with its
// caption, and a pill holding the day count with its date, or the place. The statement kind, the
// other one the app draws, is in thumbnail-statement.tsx; the remaining kinds are in
// thumbnail-kinds.tsx, which only the server reaches (D-1052). No sticker, no source line, no flag
// and no ruled line.

export type ThumbnailCanvasProps = { model: OfficeThumbModel; colors: CanvasColors; width: number };

const VIEW_BOX = `0 0 ${String(CANVAS.width)} ${String(CANVAS.height)}`;

/** The top of the tile and of the drawing. */
export const TOP = 66;
/** The drawing: whole, square, against the right margin. */
export const ART_SIZE = 340;
export const ART_X = CANVAS.width - CANVAS.margin - ART_SIZE;
/** The title's column, which stops short of the drawing, and its cap top under a tile and without one. */
export const TITLE = {
  width: 560,
  capTopTiled: 226,
  capTopAlone: 80,
  lineGap: 6,
  maxLines: 4,
} as const;
const FIGURE_BASELINE = 1000;
const CAPTION_BASELINE = 1098;
/** The share of its size a figure moves left, so its left side bearing meets the margin. */
const BEARING = 0.02;
/** The pill of the last line: its top, its height, and its line's baseline. */
const PILL = { y: 1160, height: 124, baseline: 1247 } as const;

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

/**
 * An office's thumbnail as a 4:5 canvas `width` wide. It is hidden from screen readers: the cell
 * around it carries the alt text of the card it stands for.
 */
export function ThumbnailCanvas(props: ThumbnailCanvasProps): JSX.Element {
  const { model, colors, width } = props;
  return OfficeThumb({ model, colors, width, id: useCanvasId() });
}
