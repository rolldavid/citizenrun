import type { JSX } from 'react';
import { Rect } from '@citizenrun/cards/primitives';
import type { LocatedPlace } from '../art/locate-place.ts';
import { OfficeArt } from '../art/office-art.tsx';
import type { OfficeArtBodyRoles } from '../art/office-art.tsx';
import { PlaceLocator } from '../art/place-locator.tsx';
import { round1 } from '../canvas.ts';
import type { CanvasColors } from '../colors.ts';

// The picture of a poster, on its white plate: the office's drawing, or its place in its state.

/** The room round a place on the plate, as a share of the plate. */
const PLACE_INSET = 0.07;

/**
 * The roles of a drawing on a poster's white plate: the same in both themes, so no color of the
 * paper theme reaches the poster. Its body is flat, in the poster's own blue.
 */
function plateRoles(colors: CanvasColors): OfficeArtBodyRoles {
  return {
    ink: colors.posterBg,
    paper: colors.onHero,
    tone: colors.onHeroSecondary,
    spot: colors.accent,
  };
}

export type PlatePictureProps = {
  /** Null draws the office's drawing. */
  place: LocatedPlace | null;
  illustrationId: string;
  /** The plate's square, the radius of its corners and the room round a drawing on it. */
  x: number;
  y: number;
  size: number;
  radius: number;
  inset: number;
  colors: CanvasColors;
  /** The id of the drawing's gradient: one no other gradient of the canvas has. */
  gradientId: string;
};

export function PlatePicture(props: PlatePictureProps): JSX.Element {
  const { place, illustrationId, x, y, size, radius, inset, colors, gradientId } = props;
  const room = size * PLACE_INSET;
  const inner = size - 2 * room;
  const drawing = (
    <OfficeArt
      id={illustrationId}
      x={x + inset}
      y={y + inset}
      size={size - 2 * inset}
      roles={plateRoles(colors)}
      gradientId={gradientId}
    />
  );
  return (
    <>
      <Rect
        x={round1(x)}
        y={round1(y)}
        width={round1(size)}
        height={round1(size)}
        fill={colors.onHero}
        rx={radius}
      />
      {place === null ? (
        drawing
      ) : (
        <PlaceLocator
          place={place}
          box={{ x: x + room, y: y + room, width: inner, height: inner }}
          colors={{
            state: colors.plateTint,
            place: colors.posterBg,
            whole: colors.posterStops,
            line: colors.lightTextSecondary,
            pin: colors.accent,
            edge: colors.onHero,
          }}
          gradientId={gradientId}
          fallback={drawing}
        />
      )}
    </>
  );
}
