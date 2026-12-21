import type { JSX } from 'react';
import { Rect, Svg, svgRootProps } from '@citizenrun/cards/primitives';
import { CANVAS, round1 } from '../canvas.ts';
import type { CanvasColors } from '../colors.ts';
import type { RunAgainstModel } from '../model/run-against.ts';
import { useCanvasId } from '../primitives/gradients.tsx';
import { BigNumberRegion, layoutBigNumber } from '../regions/big-number.tsx';
import { FactsRegion } from '../regions/facts.tsx';
import { OfficeTopRegion } from '../regions/office-top.tsx';
import { SourcesRegion } from '../regions/sources.tsx';
import { Sticker, stickerPlacement } from '../regions/sticker.tsx';

// CARD-run-against: the canvas of an office someone could run for, on paper. Top to bottom: the
// office top beside the whole drawing, the figure in its wash tile, the two fact tiles, the source
// lines. It declares two gradients, the wash and the drawing's body, each under an id of its own.
// A status the card may show stands in the holder slot as a sticker, where its rules allow one.

export type RunAgainstCanvasProps = { model: RunAgainstModel; colors: CanvasColors; width: number };

const VIEW_BOX = `0 0 ${String(CANVAS.width)} ${String(CANVAS.height)}`;

export type RunAgainstBodyProps = { model: RunAgainstModel; colors: CanvasColors };

/** The Run-against canvas without its root Svg, in canvas units (1080 by 1350): the ground, then every region. */
export function RunAgainstBody(props: RunAgainstBodyProps): JSX.Element {
  const { model, colors } = props;
  const id = useCanvasId();
  const sticker = stickerPlacement(model);
  return (
    <>
      <Rect x={0} y={0} width={CANVAS.width} height={CANVAS.height} fill={colors.surface} />
      <OfficeTopRegion
        model={model.top}
        capTop={layoutBigNumber(model.big).capTop}
        colors={colors}
        gradientId={`${id}a`}
        sticker={sticker}
      />
      {sticker === null ? null : (
        <Sticker text={sticker.text} x={sticker.x} y={sticker.y} colors={colors} />
      )}
      <BigNumberRegion model={model.big} colors={colors} gradientId={`${id}w`} />
      <FactsRegion facts={model.facts} colors={colors} ground="paper" />
      <SourcesRegion lines={model.sources} colors={colors} ground="paper" />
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
