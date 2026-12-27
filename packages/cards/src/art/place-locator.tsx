import type { JSX, ReactNode } from 'react';
import { Circle, G, Path, Svg, svgRootProps } from '@citizenrun/cards/primitives';
import { round1 } from '../canvas.ts';
import { LinearGradientDef, paintOf, useCanvasId } from '../primitives/gradients.tsx';
import type { GradientStop } from '../primitives/gradients.tsx';
import type { LocatedPlace } from './locate-place.ts';
import { useStatePath } from './state-path-store.ts';

// CARD-place-locator: a district where it lies. The state everybody knows by its shape stands in a
// quiet tint; the district in it is in the strong color at its true place and size, or, where it
// would be a speck, a pin stands on it. An office of the whole state fills the state.

export type LocatorColors = {
  /** The state round the place. */
  state: string;
  /** The place. */
  place: string;
  /** The gradient that fills a whole state, as it fills the body of a drawing. */
  whole: readonly GradientStop[];
  /** The thin line round a state of small islands. */
  line: string;
  pin: string;
  /** The thin edge that parts the pin from the state, and the hole in its head: light on either theme. */
  edge: string;
};

export type LocatorBox = { x: number; y: number; width: number; height: number };

/** The pin, in shares of the shorter side of its box and then of its head's radius. */
const PIN = { head: 0.09, rise: 1.55, hole: 0.38, edge: 1.3, side: 0.76, shoulder: 0.65 } as const;
/** A whole state, which is all of the strong color, is drawn a little smaller. */
const WHOLE_SIZE = 0.86;
/**
 * The line round small islands, as a share of the shorter side of the box: thin beside a district or
 * a pin. Where the state stands alone it is all there is to see, so the line is wider, and the most
 * round the tiniest; a wide one would run the islands of Hawaii together.
 */
const LINE = { beside: 0.012, small: 0.02, tiny: 0.04 } as const;

function lineOf({ islands, kind }: LocatedPlace): number {
  if (islands === null) return 0;
  return kind === 'whole' || kind === 'state' ? LINE[islands] : LINE.beside;
}

/** The state at its full size, and the smaller sizes that make room for a pin at its edge. */
const SIZES = [1, 0.94, 0.88, 0.82, 0.76, 0.7] as const;

export type LocatorLayout = {
  /** Where the state's box starts, and the units of the canvas in one of its own. */
  x: number;
  y: number;
  scale: number;
  /** The tip of the pin and the radius of its head. */
  pin: { x: number; y: number; head: number } | null;
};

/** The state as large as its box holds it, whole, with its pin whole too, in the middle or as near it as the pin lets it. */
export function layoutLocator(place: LocatedPlace, box: LocatorBox): LocatorLayout {
  // The line round islands lies half outside them.
  const edge = lineOf(place) * Math.min(box.width, box.height);
  const full = Math.min((box.width - edge) / place.width, (box.height - edge) / place.height);
  const centered = (scale: number): LocatorLayout => ({
    x: box.x + (box.width - place.width * scale) / 2,
    y: box.y + (box.height - place.height * scale) / 2,
    scale,
    pin: null,
  });
  if (place.kind !== 'point') return centered(place.kind === 'whole' ? full * WHOLE_SIZE : full);
  const head = PIN.head * Math.min(box.width, box.height);
  const round = head * PIN.edge;
  let layout = centered(full);
  for (const size of SIZES) {
    const scale = full * size;
    // What the pin takes on each side of the state, and the room there is beside it.
    const left = Math.max(0, round - place.x * scale);
    const right = Math.max(0, place.x * scale + round - place.width * scale);
    const top = Math.max(0, head * PIN.rise + round - place.y * scale);
    const spareX = box.width - place.width * scale;
    const spareY = box.height - place.height * scale;
    layout = {
      x: box.x + Math.min(Math.max(spareX / 2, left), Math.max(left, spareX - right)),
      y: box.y + Math.max(spareY / 2, top),
      scale,
      pin: null,
    };
    if (left + right <= spareX && top <= spareY) break;
  }
  return {
    ...layout,
    pin: { x: layout.x + place.x * layout.scale, y: layout.y + place.y * layout.scale, head },
  };
}

/** A pin whose tip is at (x, y): a round head over a point. */
function pinPath(x: number, y: number, middle: number, radius: number): string {
  const side = round1(radius * PIN.side);
  const shoulder = round1(middle + radius * PIN.shoulder);
  const r = String(round1(radius));
  return `M${String(round1(x))} ${String(round1(y))}L${String(round1(x - side))} ${String(shoulder)}A${r} ${r} 0 1 1 ${String(round1(x + side))} ${String(shoulder)}Z`;
}

function Pin(props: {
  pin: NonNullable<LocatorLayout['pin']>;
  colors: LocatorColors;
}): JSX.Element {
  const { x, y, head } = props.pin;
  const middle = y - head * PIN.rise;
  return (
    <>
      <Path d={pinPath(x, y, middle, head * PIN.edge)} fill={props.colors.edge} />
      <Path d={pinPath(x, y, middle, head)} fill={props.colors.pin} />
      <Circle
        cx={round1(x)}
        cy={round1(middle)}
        r={round1(head * PIN.hole)}
        fill={props.colors.edge}
      />
    </>
  );
}

function at(x: number, y: number, scale: number): string {
  return `translate(${String(round1(x))} ${String(round1(y))}) scale(${String(Math.round(scale * 1e4) / 1e4)})`;
}

export type PlaceLocatorProps = {
  place: LocatedPlace;
  box: LocatorBox;
  colors: LocatorColors;
  /** The id of the gradient: one no other gradient of the canvas has. */
  gradientId: string;
  /** What stands there until the state's shape is here, and when it cannot be loaded. */
  fallback: ReactNode;
};

/** Inside a canvas: the place in its state, whole, in the box. */
export function PlaceLocator(props: PlaceLocatorProps): JSX.Element {
  const { place, box, colors, gradientId, fallback } = props;
  const path = useStatePath(place.state);
  if (path === null) return <>{fallback}</>;
  const { x, y, scale, pin } = layoutLocator(place, box);
  const whole = place.kind === 'whole';
  const width = lineOf(place) * Math.min(box.width, box.height);
  const line =
    width === 0
      ? {}
      : {
          stroke: whole ? paintOf(gradientId) : colors.line,
          strokeWidth: round1(width / scale),
          strokeLinejoin: 'round' as const,
        };
  return (
    <>
      {whole ? (
        <LinearGradientDef
          id={gradientId}
          line={{ x1: 0, y1: 0, x2: place.width, y2: place.height }}
          stops={colors.whole}
        />
      ) : null}
      <G transform={at(x, y, scale)}>
        <Path
          d={path}
          fill={whole ? paintOf(gradientId) : colors.state}
          fillRule="evenodd"
          {...line}
        />
      </G>
      {place.kind === 'area' ? (
        <G transform={at(x + place.x * scale, y + place.y * scale, scale * place.scale)}>
          <Path d={place.svg} fill={colors.place} fillRule="evenodd" />
        </G>
      ) : null}
      {pin === null ? null : <Pin pin={pin} colors={colors} />}
    </>
  );
}

export type PlaceLocatorSvgProps = {
  place: LocatedPlace;
  width: number;
  height: number;
  colors: LocatorColors;
  /** What stands there instead until the state's shape is here, and when it cannot be loaded: an element of the interface. */
  fallback: ReactNode;
};

/** Standalone, for the native interface: `width` by `height` points, hidden from screen readers. */
export function PlaceLocatorSvg(props: PlaceLocatorSvgProps): JSX.Element {
  const { place, width, height, colors, fallback } = props;
  const gradientId = useCanvasId();
  if (useStatePath(place.state) === null) return <>{fallback}</>;
  return (
    <Svg
      width={width}
      height={height}
      viewBox={`0 0 ${String(width)} ${String(height)}`}
      {...svgRootProps()}
    >
      <PlaceLocator
        place={place}
        box={{ x: 0, y: 0, width, height }}
        colors={colors}
        gradientId={gradientId}
        fallback={null}
      />
    </Svg>
  );
}
