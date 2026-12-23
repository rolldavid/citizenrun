import type { ReactNode } from 'react';

// CARD-primitives (D-270): the only props a canvas element takes. A template cannot pass another.

/** The face of a text field, as the styles of a field take it. */
export type FieldFace = {
  fontFamily: string;
  fontWeight?: 100 | 200 | 300 | 400 | 500 | 600 | 700 | 800 | 900;
};

export type SvgProps = {
  width: number | string;
  height: number | string;
  viewBox: string;
  children?: ReactNode;
};
/** A group. Transforms are strings only; `clipPath` is `'url(#id)'`, for the hello card alone. */
export type GProps = { transform?: string; fill?: string; clipPath?: string; children?: ReactNode };
/** `fill` is `'none'`, a color passed in, or `'url(#id)'` of a gradient of the same canvas. `rx` rounds the corners. */
export type RectProps = {
  x: number;
  y: number;
  width: number;
  height: number;
  fill: string;
  rx?: number;
  stroke?: string;
  strokeWidth?: number;
  transform?: string;
};
export type CircleProps = {
  cx: number;
  cy: number;
  r: number;
  fill: string;
  stroke?: string;
  strokeWidth?: number;
};
/** The stroke props are for a ring's arc alone: its ends are round or it has none. */
export type PathProps = {
  d: string;
  fill: string;
  fillRule?: 'nonzero' | 'evenodd';
  stroke?: string;
  strokeWidth?: number;
  strokeLinecap?: 'round';
};
export type TextProps = {
  x: number;
  y: number;
  fontFamily: string;
  fontWeight?: string;
  fontSize: number;
  fill: string;
  letterSpacing?: number;
  textAnchor?: 'start' | 'middle' | 'end';
  children: string;
};
export type ImageProps = {
  x: number;
  y: number;
  width: number;
  height: number;
  href: string;
  preserveAspectRatio: 'xMidYMid slice' | 'xMidYMid meet';
};
export type FontFace = 'regular' | 'medium' | 'title' | 'label' | 'bold'; // 400, 600, 700, 700 (capital labels), 800
/** A face outside the cards' own, by its file name (a phone's family) and its CSS name. */
export type NamedFace = { file: string; family: string; weight: number };

export type FontAttrs = { fontFamily: string; fontWeight?: string };

// A canvas declares its gradients in its own `Defs`, each with an id of its own. A gradient takes
// exact numbers in user space, never percentages (D-270). `ClipPath`, `Mask` and `TSpan` are the
// three names no card uses.
export type DefsProps = { children: ReactNode };
export type LinearGradientProps = {
  id: string;
  gradientUnits: 'userSpaceOnUse';
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  children: ReactNode;
};
export type RadialGradientProps = {
  id: string;
  gradientUnits: 'userSpaceOnUse';
  cx: number;
  cy: number;
  r: number;
  children: ReactNode;
};
/** `stopOpacity` is for a glow's named alphas alone. */
export type StopProps = { offset: number; stopColor: string; stopOpacity?: number };
export type ClipPathProps = { id: string; children: ReactNode };
export type MaskProps = { id: string; children: ReactNode };
export type TSpanProps = { x?: number; y?: number; children: string };
