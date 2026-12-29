import type { JSX } from 'react';
import { G, Rect, Svg, svgRootProps } from '@citizenrun/cards/primitives';
import { CANVAS, round1 } from '../canvas.ts';
import type { CanvasColors } from '../colors.ts';
import { WIN_LINE_STYLE } from '../model/run-against.ts';
import type { RunAgainstModel } from '../model/run-against.ts';
import { useCanvasId } from '../primitives/gradients.tsx';
import { BigNumberRegion, FIGURE_TILE_TOP, lowerTop } from '../regions/big-number.tsx';
import { CanvasText } from '../regions/canvas-text.tsx';
import { FACT_TILE_TOP, FactsRegion } from '../regions/facts.tsx';
import { holderLineClear, layoutOfficeTop, OfficeTopRegion } from '../regions/office-top.tsx';
import { Sticker, stickerPlacement } from '../regions/sticker.tsx';

// CARD-run-against: the canvas of an office someone could run for, on paper. Top to bottom: the
// office top beside the whole drawing, the figure in its wash tile and the fact tiles. Only what is
// known has a tile. It declares two gradients, the wash and the drawing's body, each under an id of
// its own.
// A status the card may show stands in the holder slot as a sticker, where its rules allow one.
// The win line stands under the holder block on one baseline, where the figure tile leaves it room.

export type RunAgainstCanvasProps = { model: RunAgainstModel; colors: CanvasColors; width: number };

const VIEW_BOX = `0 0 ${String(CANVAS.width)} ${String(CANVAS.height)}`;

export type RunAgainstBodyProps = {
  model: RunAgainstModel;
  colors: CanvasColors;
  /** Default 0: how far the figure tile and all under it stand above their place. */
  lift?: number;
};

/**
 * The win line under the top zone: its step under the last line drawn there, and its place under
 * the top of the holder block when the block is empty, which is the block's last line: under the
 * drawing, so the line may run the whole measure.
 */
const WIN_LINE = { step: 48, underHolderTop: 84 } as const;

/**
 * Where the win line stands: one baseline under the holder block. Null when the canvas has no
 * line, and when the line would not keep its air over the figure tile: the holder block gives way
 * to the tile, and so does the line under it. A photo that reaches down to the line leaves it no
 * room either.
 */
export function winLinePlace(model: RunAgainstModel): { x: number; baseline: number } | null {
  if (model.winLine == null) {
    return null;
  }
  const capTop = lowerTop(model);
  const top = layoutOfficeTop(model.top, capTop, stickerPlacement(model));
  const baseline = Math.max(top.bottom + WIN_LINE.step, top.holderTop + WIN_LINE.underHolderTop);
  if (!holderLineClear(baseline, capTop)) {
    return null;
  }
  const { photo } = top;
  if (photo !== null && photo.box.y + photo.box.height > baseline - WIN_LINE.step) {
    return null;
  }
  return { x: CANVAS.margin, baseline };
}

/** The Run-against canvas without its root Svg, in canvas units (1080 by 1350): the ground, then every region. */
export function RunAgainstBody(props: RunAgainstBodyProps): JSX.Element {
  const { model, colors, lift = 0 } = props;
  const id = useCanvasId();
  const sticker = stickerPlacement(model);
  const winLine = winLinePlace(model);
  const { big } = model;
  const lower = (
    <>
      {big === null ? null : <BigNumberRegion model={big} colors={colors} gradientId={`${id}w`} />}
      <FactsRegion facts={model.facts} colors={colors} ground="paper" />
    </>
  );
  // Without a figure tile the facts stand in its place.
  const up = big === null ? lift + FACT_TILE_TOP - FIGURE_TILE_TOP : lift;
  return (
    <>
      <Rect x={0} y={0} width={CANVAS.width} height={CANVAS.height} fill={colors.surface} />
      <OfficeTopRegion
        model={model.top}
        capTop={lowerTop(model)}
        colors={colors}
        gradientId={`${id}a`}
        sticker={sticker}
      />
      {sticker === null ? null : (
        <Sticker text={sticker.text} x={sticker.x} y={sticker.y} colors={colors} />
      )}
      {winLine === null || model.winLine == null ? null : (
        <CanvasText
          x={winLine.x}
          y={winLine.baseline}
          face={WIN_LINE_STYLE.face}
          size={WIN_LINE_STYLE.size}
          fill={colors.textSecondary}
        >
          {model.winLine}
        </CanvasText>
      )}
      {up === 0 ? lower : <G transform={`translate(0 ${String(-up)})`}>{lower}</G>}
    </>
  );
}

export function RunAgainstCanvas(props: RunAgainstCanvasProps): JSX.Element {
  const { model, colors, width } = props;
  return (
    <Svg
      width={width}
      height={round1((width * CANVAS.height) / CANVAS.width)}
      viewBox={VIEW_BOX}
      {...svgRootProps()}
    >
      <RunAgainstBody model={model} colors={colors} />
    </Svg>
  );
}
