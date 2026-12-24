import { createElement } from 'react';
import type { JSX, JSXElementConstructor } from 'react';
import {
  Circle as NativeCircle,
  ClipPath as NativeClipPath,
  Defs as NativeDefs,
  G as NativeG,
  Image as NativeImage,
  LinearGradient as NativeLinearGradient,
  Mask as NativeMask,
  Path as NativePath,
  RadialGradient as NativeRadialGradient,
  Rect as NativeRect,
  Stop as NativeStop,
  Svg as NativeSvg,
  Text as NativeText,
  TSpan as NativeTSpan,
} from 'react-native-svg';
import { FONT_CSS, FONT_FILES } from '@citizenrun/shared';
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

// CARD-primitives (D-270): each name is the react-native-svg element, for iOS and Android. This is
// the package's one platform file, and the only one that imports react-native-svg.

export const Svg: JSXElementConstructor<SvgProps> = NativeSvg;
export const G: JSXElementConstructor<GProps> = NativeG;
export const Path: JSXElementConstructor<PathProps> = NativePath;
export const Rect: JSXElementConstructor<RectProps> = NativeRect;
export const Circle: JSXElementConstructor<CircleProps> = NativeCircle;
export const Defs: JSXElementConstructor<DefsProps> = NativeDefs;
const AttributeCheckedGradient: JSXElementConstructor<Omit<LinearGradientProps, 'children'>> =
  NativeLinearGradient;
export const LinearGradient =
  AttributeCheckedGradient as JSXElementConstructor<LinearGradientProps>; // its typings ask for an array of elements, yet it draws whatever Stop children it is given
const AttributeCheckedGlow: JSXElementConstructor<Omit<RadialGradientProps, 'children'>> =
  NativeRadialGradient;
export const RadialGradient = AttributeCheckedGlow as JSXElementConstructor<RadialGradientProps>; // the same typings, the same drawing
export const Stop: JSXElementConstructor<StopProps> = NativeStop;
export const ClipPath: JSXElementConstructor<ClipPathProps> = NativeClipPath;
export const Mask: JSXElementConstructor<MaskProps> = NativeMask;
export const Image: JSXElementConstructor<ImageProps> = NativeImage;
/** A line of text without pair kerning (D-874): react-native-svg kerns by its own rule on Android unless it is given a number. */
export function Text(props: TextProps): JSX.Element {
  return createElement(NativeText, { ...props, kerning: 0 });
}
export const TSpan: JSXElementConstructor<TSpanProps> = NativeTSpan;

/**
 * The per-file name and the weight that name a face in a canvas on a phone: the one place a face becomes a
 * font name. Android finds a face only by its file name, and iOS draws the heavier faces only with the
 * weight (D-823 item 5).
 */
export function fontAttrs(face: FontFace): FontAttrs {
  const file = canvasFaceFile(face);
  return { fontFamily: FONT_FILES[file], fontWeight: String(FONT_CSS[file].weight) };
}

/** A slide's face by its per-file name, as `fontAttrs` names one; the system draws what it lacks. */
export function faceAttrs({ file, weight }: NamedFace): FontAttrs {
  return { fontFamily: file, fontWeight: String(weight) };
}

/**
 * A slide's face for the text field it is written in: its file alone, which is one weight. Android
 * looks for a bold file beside it when a weight is asked for, and draws its own font without one.
 */
export function fieldFace({ file }: NamedFace): FieldFace {
  return { fontFamily: file };
}

/** What every root `Svg` spreads: the props that hide a canvas from screen readers (D-277). */
export function svgRootProps(): object {
  return {
    accessible: false,
    accessibilityElementsHidden: true,
    importantForAccessibility: 'no-hide-descendants',
  };
}
