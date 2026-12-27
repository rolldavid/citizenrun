import { memo } from 'react';
import type { JSX } from 'react';
import { Svg, svgRootProps } from '@citizenrun/cards/primitives';
import { CANVAS } from '../canvas.ts';
import type { CanvasColors } from '../colors.ts';
import { landingCanvasHeight, landingCardLift, landingCardSteps } from '../model/landing-card.ts';
import type { RunAgainstModel } from '../model/run-against.ts';
import { RunAgainstBody } from './run-against.tsx';

export type LandingCardCanvasProps = {
  model: RunAgainstModel;
  colors: CanvasColors;
  width: number;
};

/** The canvas of the landing's office card: the run-against canvas with no empty room in it. */
export const LandingCardCanvas = memo(function LandingCardCanvas(
  props: LandingCardCanvasProps,
): JSX.Element {
  const { model, colors, width } = props;
  const steps = landingCardSteps(model);
  const lift = landingCardLift(steps);
  return (
    <Svg
      width={width}
      height={landingCanvasHeight(width, steps)}
      viewBox={`0 0 ${String(CANVAS.width)} ${String(CANVAS.height - lift)}`}
      {...svgRootProps()}
    >
      <RunAgainstBody model={model} colors={colors} lift={lift} />
    </Svg>
  );
});
