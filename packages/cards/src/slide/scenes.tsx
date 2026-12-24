import type { JSX } from 'react';
import { Circle, G, Path, Rect, Svg, svgRootProps } from '@citizenrun/cards/primitives';
import { slideTones } from '@citizenrun/shared/slide';
import { LinearGradientDef, paintOf, useCanvasId } from '../primitives/gradients.tsx';

// Two small drawn pictures that stand for "a photo" and "a video" where someone has none yet. They
// are nobody's photo and no real place.

/** The drawing's own size: four wide by five high. */
const SIZE = { width: 80, height: 100 } as const;

/** `hall`: a public building on a green hill at noon. `mill`: a windmill at dusk. */
export type SlideScene = 'hall' | 'mill';

function Hall({ sky }: { sky: string }): JSX.Element {
  return (
    <G>
      <Rect x={0} y={0} width={SIZE.width} height={SIZE.height} fill={paintOf(sky)} />
      <Circle cx={61} cy={22} r={8} fill={slideTones.white} />
      <Path d="M0 66 C18 52 34 54 48 60 S72 58 80 52 V100 H0 Z" fill={slideTones.violet} />
      <Path d="M20 47 L40 34 L60 47 Z" fill={slideTones.white} />
      <Rect x={22} y={49} width={36} height={3} fill={slideTones.white} />
      <Path
        d="M25 54 h4 v16 h-4 Z M34 54 h4 v16 h-4 Z M42 54 h4 v16 h-4 Z M51 54 h4 v16 h-4 Z"
        fill={slideTones.white}
      />
      <Rect x={20} y={71} width={40} height={4} fill={slideTones.white} />
      <Path d="M0 78 C20 70 44 70 80 80 V100 H0 Z" fill={slideTones.green} />
    </G>
  );
}

function Mill({ sky }: { sky: string }): JSX.Element {
  return (
    <G>
      <Rect x={0} y={0} width={SIZE.width} height={SIZE.height} fill={paintOf(sky)} />
      <Circle cx={18} cy={20} r={6} fill={slideTones.sun} />
      <Path d="M0 74 C22 64 52 70 80 62 V100 H0 Z" fill={slideTones.plum} />
      <Path d="M46 42 L38 84 H42 L48 50 L54 84 H58 L50 42 Z" fill={slideTones.ink} />
      <Path
        d="M48 40 L45 22 H51 Z M48 40 L64 31 L67 36 Z M48 40 L64 49 L61 54 Z M48 40 L51 58 H45 Z M48 40 L32 49 L29 44 Z M48 40 L32 31 L35 26 Z"
        fill={slideTones.ink}
      />
      <Path d="M0 84 C26 78 50 80 80 84 V100 H0 Z" fill={slideTones.ink} />
    </G>
  );
}

/** One of the two pictures, `width` points wide. */
export function SceneDrawing({ scene, width }: { scene: SlideScene; width: number }): JSX.Element {
  const id = useCanvasId();
  const hall = scene === 'hall';
  return (
    <Svg
      {...svgRootProps()}
      width={width}
      height={(width * SIZE.height) / SIZE.width}
      viewBox={`0 0 ${String(SIZE.width)} ${String(SIZE.height)}`}
    >
      <LinearGradientDef
        id={id}
        line={{ x1: 0, y1: 0, x2: 0, y2: SIZE.height }}
        stops={
          hall
            ? [
                [slideTones.coral, 0],
                [slideTones.sun, 1],
              ]
            : [
                [slideTones.cobalt, 0],
                [slideTones.coral, 1],
              ]
        }
      />
      {hall ? <Hall sky={id} /> : <Mill sky={id} />}
    </Svg>
  );
}
