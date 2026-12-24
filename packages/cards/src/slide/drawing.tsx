import type { JSX } from 'react';
import { faceAttrs, G, Image, Rect, Svg, svgRootProps, Text } from '@citizenrun/cards/primitives';
import { SLIDE_FONTS } from '@citizenrun/shared/slide';
import type { SlideDesign } from '@citizenrun/shared/slide';
import { gradientLine, LinearGradientDef, paintOf, useCanvasId } from '../primitives/gradients.tsx';
import { layoutSlide } from './layout.ts';
import type { SlideBoxLayout, SlideLayout } from './layout.ts';

// A slide drawn from its layout: the preview on every platform, and on a phone the image itself.
// It is hidden from screen readers; whoever shows it names it with `slideWords`.

const PHOTO_FIT = 'xMidYMid slice';

/** The transform of a box: to its centre, turned, then scaled. */
export function slideBoxTransform(box: Pick<SlideBoxLayout, 'cx' | 'cy' | 'rotation' | 'scale'>) {
  return `translate(${String(box.cx)} ${String(box.cy)}) rotate(${String(box.rotation)}) scale(${String(box.scale)})`;
}

function Background({ layout }: { layout: SlideLayout }): JSX.Element | null {
  const id = useCanvasId();
  const { background, width, height } = layout;
  if (background === null) return null;
  const box = { x: 0, y: 0, width, height };
  if (background.kind === 'flat') return <Rect {...box} fill={background.color} />;
  return (
    <G>
      <LinearGradientDef
        id={id}
        line={gradientLine(background.angle, box)}
        stops={background.stops}
      />
      <Rect {...box} fill={paintOf(id)} />
    </G>
  );
}

function Box({ box }: { box: SlideBoxLayout }): JSX.Element {
  const { plate, width, height } = box;
  return (
    <G transform={slideBoxTransform(box)}>
      {plate === null ? null : (
        <Rect
          x={-width / 2}
          y={-height / 2}
          width={width}
          height={height}
          rx={plate.radius}
          fill={plate.color}
        />
      )}
      {box.lines.map((line, index) =>
        line.text === '' ? null : (
          <Text
            key={index}
            {...faceAttrs(SLIDE_FONTS[box.font])}
            x={line.x}
            y={line.baseline}
            fontSize={box.size}
            fill={box.color}
            textAnchor={box.anchor}
          >
            {line.text}
          </Text>
        ),
      )}
    </G>
  );
}

/** Everything of a slide but its photo, for a root of the caller's own. */
export function SlideShapes({ layout }: { layout: SlideLayout }): JSX.Element {
  return (
    <G>
      <Background layout={layout} />
      {layout.boxes.map((box, index) => (
        <Box key={index} box={box} />
      ))}
    </G>
  );
}

export type SlideDrawingProps = {
  design: SlideDesign;
  /** The photo under the words, already cropped to the slide's ratio; null for a background. */
  photoHref: string | null;
  /** The width it is drawn at, in the layout's points or pixels. */
  width: number;
};

/** A slide at any size. */
export function SlideDrawing({ design, photoHref, width }: SlideDrawingProps): JSX.Element {
  const layout = layoutSlide(design);
  const box = { x: 0, y: 0, width: layout.width, height: layout.height };
  return (
    <Svg
      {...svgRootProps()}
      width={width}
      height={(width * layout.height) / layout.width}
      viewBox={`0 0 ${String(layout.width)} ${String(layout.height)}`}
    >
      {photoHref === null ? null : (
        <Image {...box} href={photoHref} preserveAspectRatio={PHOTO_FIT} />
      )}
      <SlideShapes layout={layout} />
    </Svg>
  );
}
