import type { JSX } from 'react';
import { Rect } from '@citizenrun/cards/primitives';
import { OfficeArt } from '../art/office-art.tsx';
import { CANVAS } from '../canvas.ts';
import { artRoles } from '../colors.ts';
import type { CanvasColors } from '../colors.ts';
import { baselineFromCapTop, layoutText } from '../layout-text.ts';
import type { ThumbModel } from '../model/thumbnail.ts';
import { useCanvasId } from '../primitives/gradients.tsx';
import { CanvasText } from '../regions/canvas-text.tsx';
import { IssueTile } from '../regions/kicker.tsx';
import { ART_SIZE, ART_X, Frame, tileIssue, TITLE, TOP } from './thumbnail.tsx';
import type { KindProps } from './thumbnail.tsx';

// CARD-thumbnail, the statement kind: a filing's or a story's statement in the title's place beside
// the office's drawing. The app draws a filing's in Explore's grid, so this file is reached from the
// root entry; the other kinds stay in thumbnail-kinds.tsx, which only the server reaches (D-1052).

export type StatementThumbnailCanvasProps = {
  model: Extract<ThumbModel, { kind: 'statement' }>;
  colors: CanvasColors;
  width: number;
};

/** One line of a thumbnail's text and its baseline. */
export type Line = { text: string; baseline: number };

/** Lines of one face, size and color from the left margin, each on its baseline. */
export function Lines(props: {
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
export function StatementThumb(props: KindProps<'statement'>): JSX.Element {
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
 * A statement thumbnail as a 4:5 canvas `width` wide. It is hidden from screen readers: the cell
 * around it carries the alt text of the card it stands for.
 */
export function StatementThumbnailCanvas(props: StatementThumbnailCanvasProps): JSX.Element {
  const { model, colors, width } = props;
  return StatementThumb({ model, colors, width, id: useCanvasId() });
}
