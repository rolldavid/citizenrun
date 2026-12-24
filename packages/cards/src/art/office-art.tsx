import type { JSX } from 'react';
import { G, Svg, svgRootProps } from '@citizenrun/cards/primitives';
import { round1 } from '../canvas.ts';
import { LinearGradientDef, paintOf, twoStops, useCanvasId } from '../primitives/gradients.tsx';
import { OFFICE_ART } from '../generated/office-art.ts';
import type { OfficeArtId } from '../generated/office-ids.ts';
import type { OfficeArtRoles } from '../generated/types.ts';
import { FALLBACK_ILLUSTRATION } from './illustration.ts';

// CARD-art-gen wrappers for the office drawings. The view box and the divisor 96 are the drawings'
// source grid, not visual sizes. A wrapper declares the gradient that paints a drawing's body and
// hands its reference to the generated drawing as its ink (D-906).

/** The corners of the source grid a body's gradient runs between, in the grid's own units. */
const BODY_LINE = { x1: 0, y1: 0, x2: 96, y2: 96 } as const;

/**
 * The four roles a drawing takes, and the two ends of the gradient that paints its body. Without
 * `body` the body is the flat `ink`.
 */
export type OfficeArtBodyRoles = OfficeArtRoles & {
  body?: readonly [start: string, end: string];
};

function isOfficeArtId(id: string): id is OfficeArtId {
  return Object.hasOwn(OFFICE_ART, id);
}

/**
 * The generated drawing of an id with the roles it takes, after the gradient its body names; an
 * id with no drawing draws the city council. `gradientId` is unique to this drawing.
 */
function drawingOf(id: string, roles: OfficeArtBodyRoles, gradientId: string): JSX.Element {
  const Drawing = OFFICE_ART[isOfficeArtId(id) ? id : FALLBACK_ILLUSTRATION];
  const { body } = roles;
  return (
    <>
      {body === undefined ? null : (
        <LinearGradientDef id={gradientId} line={BODY_LINE} stops={twoStops(body[0], body[1])} />
      )}
      <Drawing
        ink={body === undefined ? roles.ink : paintOf(gradientId)}
        paper={roles.paper}
        tone={roles.tone}
        spot={roles.spot}
      />
    </>
  );
}

export type OfficeArtProps = {
  id: string;
  x: number;
  y: number;
  size: number;
  roles: OfficeArtBodyRoles;
  /** The id of the body's gradient: one no other gradient of the canvas has. */
  gradientId: string;
};

/** Inside a canvas: the drawing placed at (x, y), `size` units square, whole. */
export function OfficeArt(props: OfficeArtProps): JSX.Element {
  // At most three decimals, so a scale such as 5.625 stays exact.
  const scale = Math.round((props.size / 96) * 1000) / 1000;
  return (
    <G
      transform={`translate(${String(round1(props.x))} ${String(round1(props.y))}) scale(${String(scale)})`}
    >
      {drawingOf(props.id, props.roles, props.gradientId)}
    </G>
  );
}

export type OfficeArtSvgProps = { id: string; size: number; roles: OfficeArtBodyRoles };

/** Standalone, for the native interface and the contact sheet: `size` points square. */
export function OfficeArtSvg(props: OfficeArtSvgProps): JSX.Element {
  const gradientId = `${useCanvasId()}a`;
  return (
    <Svg width={props.size} height={props.size} viewBox="0 0 96 96" {...svgRootProps()}>
      {drawingOf(props.id, props.roles, gradientId)}
    </Svg>
  );
}
