import { useId } from 'react';
import type { JSX } from 'react';
import { Defs, LinearGradient, RadialGradient, Stop } from '@citizenrun/cards/primitives';
import { round1 } from '../canvas.ts';

// CARD-primitives: the one place a canvas or a drawing declares a gradient. Every gradient is
// written in user space with exact numbers, inside its own `Defs`, under an id its caller made
// unique (D-270).

/** One stop: a color and its offset from 0 to 1. */
export type GradientStop = readonly [color: string, offset: number];
export type GradientLine = { x1: number; y1: number; x2: number; y2: number };
export type GradientBox = { x: number; y: number; width: number; height: number };

/** The degrees of half a turn: an angle in degrees to one in radians. */
const HALF_TURN = 180;

/**
 * A name no other canvas or drawing in the view tree or on the page has: letters and digits only.
 * Whoever draws a root calls it once and derives the id of each gradient from it.
 */
export function useCanvasId(): string {
  return `cv${useId().replace(/[^A-Za-z0-9]/g, '')}`;
}

/** The paint that names a gradient of the same canvas. */
export function paintOf(id: string): string {
  return `url(#${id})`;
}

/** Two stops, from the first color to the second. */
export function twoStops(start: string, end: string): readonly GradientStop[] {
  return [
    [start, 0],
    [end, 1],
  ];
}

/** The two ends of a linear gradient across a box at an angle, as CSS draws one, in user space. */
export function gradientLine(angle: number, box: GradientBox): GradientLine {
  const turn = (angle * Math.PI) / HALF_TURN;
  const alongX = Math.sin(turn);
  const alongY = -Math.cos(turn);
  const half = (Math.abs(box.width * alongX) + Math.abs(box.height * alongY)) / 2;
  const middleX = box.x + box.width / 2;
  const middleY = box.y + box.height / 2;
  return {
    x1: round1(middleX - alongX * half),
    y1: round1(middleY - alongY * half),
    x2: round1(middleX + alongX * half),
    y2: round1(middleY + alongY * half),
  };
}

export type LinearGradientDefProps = {
  id: string;
  line: GradientLine;
  stops: readonly GradientStop[];
};

/** One linear gradient in its own `Defs`. */
export function LinearGradientDef(props: LinearGradientDefProps): JSX.Element {
  const { id, line, stops } = props;
  return (
    <Defs>
      <LinearGradient
        id={id}
        gradientUnits="userSpaceOnUse"
        x1={line.x1}
        y1={line.y1}
        x2={line.x2}
        y2={line.y2}
      >
        {stops.map(([stopColor, offset]) => (
          <Stop key={offset} offset={offset} stopColor={stopColor} />
        ))}
      </LinearGradient>
    </Defs>
  );
}

export type GlowDefProps = {
  id: string;
  cx: number;
  cy: number;
  r: number;
  color: string;
  /** The alpha at the centre. */
  peak: number;
  /** The share of the radius where the alpha reaches 0. */
  fadeAt: number;
};

/** One radial glow in its own `Defs`: a color that fades from its peak to nothing. */
export function GlowDef(props: GlowDefProps): JSX.Element {
  const { id, cx, cy, r, color, peak, fadeAt } = props;
  return (
    <Defs>
      <RadialGradient id={id} gradientUnits="userSpaceOnUse" cx={cx} cy={cy} r={r}>
        <Stop offset={0} stopColor={color} stopOpacity={peak} />
        <Stop offset={fadeAt} stopColor={color} stopOpacity={0} />
      </RadialGradient>
    </Defs>
  );
}
