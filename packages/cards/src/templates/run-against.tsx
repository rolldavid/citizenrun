import type { JSX } from 'react';
import { Rect, Svg, svgRootProps } from '@citizenrun/cards/primitives';
import { CANVAS, round1 } from '../canvas.ts';
import type { CanvasColors } from '../colors.ts';
import type { OfficeTopModel } from '../model/region-models.ts';
import type { RunAgainstModel } from '../model/run-against.ts';
import { useCanvasId } from '../primitives/gradients.tsx';
import { BigNumberRegion, layoutBigNumber } from '../regions/big-number.tsx';
import { FactsRegion } from '../regions/facts.tsx';
import { OfficeTopRegion } from '../regions/office-top.tsx';
import { SourcesRegion } from '../regions/sources.tsx';

// CARD-run-against: the canvas of an office someone could run for, on paper. Top to bottom: the
// office top beside the whole drawing, the figure in its wash tile, the two fact tiles, the source
// lines. It declares two gradients, the wash and the drawing's body, each under an id of its own.

export type RunAgainstCanvasProps = { model: RunAgainstModel; colors: CanvasColors; width: number };

const VIEW_BOX = `0 0 ${String(CANVAS.width)} ${String(CANVAS.height)}`;

/** The top zone as this canvas draws it: one coral block a canvas, and the deadline flag wins it. */
export function runAgainstTop(model: RunAgainstModel): OfficeTopModel {
  const flagged = model.facts.some((fact) => fact.kind === 'figure' && fact.flag);
  return flagged ? { ...model.top, sticker: null } : model.top;
}

export function RunAgainstCanvas(props: RunAgainstCanvasProps): JSX.Element {
  const { model, colors, width } = props;
  const id = useCanvasId();
  return (
    <Svg
      width={width}
      height={round1((width * CANVAS.height) / CANVAS.width)}
      viewBox={VIEW_BOX}
      {...svgRootProps()}
    >
      <Rect x={0} y={0} width={CANVAS.width} height={CANVAS.height} fill={colors.surface} />
      <OfficeTopRegion
        model={runAgainstTop(model)}
        capTop={layoutBigNumber(model.big).capTop}
        colors={colors}
        gradientId={`${id}a`}
      />
      <BigNumberRegion model={model.big} colors={colors} gradientId={`${id}w`} />
      <FactsRegion facts={model.facts} colors={colors} ground="paper" />
      <SourcesRegion lines={model.sources} colors={colors} ground="paper" />
    </Svg>
  );
}
