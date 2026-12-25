import type { JSX } from 'react';
import { Rect } from '@citizenrun/cards/primitives';
import { CANVAS } from '../canvas.ts';
import type { CanvasColors } from '../colors.ts';
import { GlowDef, gradientLine, LinearGradientDef, paintOf } from './gradients.tsx';

const GROUND = { x: 0, y: 0, width: CANVAS.width, height: CANVAS.height } as const;

/**
 * The ground of a poster, of its thumbnail and of the default link preview, in canvas units: the
 * featured gradient across the canvas and the coral glow in its top right corner. `id` is the
 * caller's own, one per root.
 */
export function PosterGround(props: { colors: CanvasColors; id: string }): JSX.Element {
  const { colors, id } = props;
  const groundId = `${id}p`;
  const glowId = `${id}o`;
  const { radius, peak, fadeAt } = CANVAS.glow;
  return (
    <>
      <LinearGradientDef
        id={groundId}
        line={gradientLine(CANVAS.gradient.featured, GROUND)}
        stops={colors.posterStops}
      />
      <Rect {...GROUND} fill={paintOf(groundId)} />
      <GlowDef
        id={glowId}
        cx={CANVAS.width}
        cy={0}
        r={radius}
        color={colors.highlight}
        peak={peak}
        fadeAt={fadeAt}
      />
      <Rect x={CANVAS.width - radius} y={0} width={radius} height={radius} fill={paintOf(glowId)} />
    </>
  );
}
