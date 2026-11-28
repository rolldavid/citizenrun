import type { JSX } from 'react';
import { Path, Svg, svgRootProps } from '@citizenrun/cards/primitives';
import { LinearGradientDef, paintOf, twoStops, useCanvasId } from '../primitives/gradients.tsx';

// CARD-empty-chair (D-539, D-906): a chair in side view on the 96-unit grid with the sun coming up
// behind it, for empty states and the screens the app owns. It is written by hand, is always shown
// whole and is never drawn on a card.

export type EmptyChairSvgProps = {
  width: number;
  /** The flat body, for a renderer that cannot draw a gradient. */
  ink: string;
  paper: string;
  tone: string;
  spot: string;
  /** The two ends of the gradient that paints the body; without it the body is the flat `ink`. */
  body?: readonly [start: string, end: string];
};

/** The corners of the grid the body's gradient runs between, in the grid's own units. */
const BODY_LINE = { x1: 0, y1: 0, x2: 96, y2: 96 } as const;

/** The half disc of the sun, standing on the ground line. */
const SUNRISE = 'M26 88A32 32 0 0 1 90 88Z';
/** The back post, rounded at its top, then the seat rail turning down into the front leg. */
const CHAIR =
  'M26.5 14H26.5A4.5 4.5 0 0 1 31 18.5V88H22V18.5A4.5 4.5 0 0 1 26.5 14ZM22 56H60A6 6 0 0 1 66 62V88H57V65H22Z';
/** The seat cushion, a pill three units clear above the rail. */
const CUSHION =
  'M40 43H58A5 5 0 0 1 63 48V48A5 5 0 0 1 58 53H40A5 5 0 0 1 35 48V48A5 5 0 0 1 40 43Z';
/** The ground bar, a pill. */
const GROUND =
  'M7.5 88H88.5A1.5 1.5 0 0 1 90 89.5V89.5A1.5 1.5 0 0 1 88.5 91H7.5A1.5 1.5 0 0 1 6 89.5V89.5A1.5 1.5 0 0 1 7.5 88Z';

/**
 * The empty chair, `width` wide and as high, whole. The half disc is the tone and the cushion the
 * one spot. The chair has no cut, so nothing takes `paper`.
 */
export function EmptyChairSvg(props: EmptyChairSvgProps): JSX.Element {
  const { width, ink, tone, spot, body } = props;
  const gradientId = `${useCanvasId()}a`;
  const bodyPaint = body === undefined ? ink : paintOf(gradientId);
  return (
    <Svg width={width} height={width} viewBox="0 0 96 96" {...svgRootProps()}>
      {body === undefined ? null : (
        <LinearGradientDef id={gradientId} line={BODY_LINE} stops={twoStops(body[0], body[1])} />
      )}
      <Path d={SUNRISE} fill={tone} />
      <Path d={CHAIR} fill={bodyPaint} />
      <Path d={CUSHION} fill={spot} />
      <Path d={GROUND} fill={bodyPaint} />
    </Svg>
  );
}
