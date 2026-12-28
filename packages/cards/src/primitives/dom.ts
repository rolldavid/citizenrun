import { createElement } from 'react';
import type { JSX } from 'react';
import { FONT_CSS } from '@citizenrun/shared';
import { canvasFaceFile } from './faces.ts';
import type {
  CircleProps,
  ClipPathProps,
  DefsProps,
  FieldFace,
  FontAttrs,
  NamedFace,
  FontFace,
  GProps,
  ImageProps,
  LinearGradientProps,
  MaskProps,
  PathProps,
  RadialGradientProps,
  RectProps,
  StopProps,
  SvgProps,
  TextProps,
  TSpanProps,
} from './types.ts';

// CARD-primitives (D-270): each name is its plain SVG element, for the web, the tests and the server.

/** The root of a canvas. It passes on whatever `svgRootProps()` adds. */
export function Svg(props: SvgProps): JSX.Element {
  return createElement('svg', props);
}

export function G(props: GProps): JSX.Element {
  return createElement('g', props);
}

export function Path(props: PathProps): JSX.Element {
  return createElement('path', props);
}

export function Rect(props: RectProps): JSX.Element {
  return createElement('rect', props);
}

export function Circle(props: CircleProps): JSX.Element {
  return createElement('circle', props);
}

export function Defs(props: DefsProps): JSX.Element {
  return createElement('defs', props);
}

export function LinearGradient(props: LinearGradientProps): JSX.Element {
  return createElement('linearGradient', props);
}

export function RadialGradient(props: RadialGradientProps): JSX.Element {
  return createElement('radialGradient', props);
}

export function Stop(props: StopProps): JSX.Element {
  return createElement('stop', props);
}

export function ClipPath(props: ClipPathProps): JSX.Element {
  return createElement('clipPath', props);
}

export function Mask(props: MaskProps): JSX.Element {
  return createElement('mask', props);
}

export function Image(props: ImageProps): JSX.Element {
  return createElement('image', props);
}

/**
 * The web takes pair kerning off only from CSS, and may round the width of each letter to its pixels,
 * so that the words of a small card run past the width they were measured for: both are set here. A
 * ref sets them on the drawn element, so the markup the server writes keeps no `style`.
 */
function drawAsMeasured(text: SVGTextElement | null): void {
  text?.style.setProperty('font-kerning', 'none');
  text?.style.setProperty('text-rendering', 'geometricPrecision');
}

/** A line of text without pair kerning, as the phones draw it (D-874): `kerning` for the server, CSS for the web. */
export function Text(props: TextProps): JSX.Element {
  return createElement('text', { ...props, kerning: 0, ref: drawAsMeasured });
}

export function TSpan(props: TSpanProps): JSX.Element {
  return createElement('tspan', props);
}

/** The family and weight that name a face in SVG markup: the one place a face becomes a font name. */
export function fontAttrs(face: FontFace): FontAttrs {
  const { family, weight } = FONT_CSS[canvasFaceFile(face)];
  return { fontFamily: family, fontWeight: String(weight) };
}

/** A slide's face, with the interface's own for a letter it lacks and the system's for the rest. */
export function faceAttrs({ family, weight }: NamedFace): FontAttrs {
  return {
    fontFamily: `'${family}', '${FONT_CSS.extrabold.family}', sans-serif`,
    fontWeight: String(weight),
  };
}

/** A slide's face for the text field it is written in: the family and the weight of its web font. */
export function fieldFace({ family, weight }: NamedFace): FieldFace {
  return {
    fontFamily: `'${family}', sans-serif`,
    fontWeight: weight as NonNullable<FieldFace['fontWeight']>, // a face's weight is a whole hundred
  };
}

/** What every root `Svg` spreads: the namespace, and what hides a canvas from screen readers (D-277). */
export function svgRootProps(): object {
  return { xmlns: 'http://www.w3.org/2000/svg', 'aria-hidden': true, focusable: 'false' };
}
