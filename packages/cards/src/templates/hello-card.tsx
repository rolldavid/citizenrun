import type { JSX } from 'react';
import {
  Circle,
  ClipPath,
  Defs,
  fontAttrs,
  G,
  Image,
  Path,
  Rect,
  Svg,
  svgRootProps,
  Text,
} from '@citizenrun/cards/primitives';
import { assertNever } from '@citizenrun/shared';
import { HELLO_RING, HELLO_TEXT, HELLO_TREASURER } from '../__fixtures__/hello.fixtures.ts';
import type { HelloRole, HelloShape } from '../__fixtures__/hello.fixtures.ts';
import { CANVAS, PHOTO_BOX, round1 } from '../canvas.ts';
import { artRoles } from '../colors.ts';
import type { CanvasColors } from '../colors.ts';
import { measureText } from '../layout-text.ts';
import {
  GlowDef,
  gradientLine,
  LinearGradientDef,
  paintOf,
  twoStops,
  useCanvasId,
} from '../primitives/gradients.tsx';
import { cornerPieces } from '../regions/office-top.tsx';

// CARD-hello (D-100, D-512, D-903): one canvas that draws each hard case once, so every target can
// be compared with the server's image: the four faces, a tracked label, a pill and a photo with
// round corners, a ring's arc with round ends, a whole drawing with a gradient body, a glow, and a
// clip path. It holds three linear gradients and one radial. The clip path is drawn here and on no card.

export type HelloCardProps = { colors: CanvasColors; photoHref: string; width?: number };

const VIEW_BOX = `0 0 ${String(CANVAS.width)} ${String(CANVAS.height)}`;
const PHOTO_FIT = 'xMidYMid slice';
const LEFT = CANVAS.margin;
/** The foot of the canvas inside its margin: the ring, the clipped photo and the drawing stand on it. */
const FOOT = CANVAS.height - CANVAS.margin;

/** The coral pill: its top, its height and the room its label has at each side. */
const PILL = { y: 520, height: 64, padding: 22, baseline: 566 } as const;
/** The ring: its outer radius, standing on the foot at the left margin. */
const RING_OUTER = 110;
const RING = {
  cx: LEFT + RING_OUTER,
  cy: FOOT - RING_OUTER,
  r: RING_OUTER - CANVAS.ring.stroke / 2,
} as const;
/** The gradient rectangle, and the glow in its top right corner. */
const BAND = { x: 330, y: 1064, width: 200, height: 60 } as const;
const GLOW_RADIUS = 100;
/** The photo drawn again under a clip path: a circle cut from a 4:5 rectangle. */
const CLIPPED = { x: 330, y: 1134, width: 120, height: 150 } as const;
const CLIP_RADIUS = 60;
/** The corners of the drawing's grid its body's gradient runs between. */
const BODY_LINE = { x1: 0, y1: 0, x2: 96, y2: 96 } as const;
/** The grid the drawing is made on. */
const ART_GRID = 96;

/** The tracking switch, read as a boolean so the card keeps both of its branches. */
const SWITCHES: { trackingEnabled: boolean } = CANVAS;

/** The tracking of a line set at `size`, in units, or no attribute when tracked text is switched off. */
function tracking(size: number, em: number): { letterSpacing?: number } {
  return SWITCHES.trackingEnabled ? { letterSpacing: round1(size * em) } : {};
}

function drawShape(
  shape: HelloShape,
  paints: Readonly<Record<HelloRole, string>>,
  key: number,
): JSX.Element {
  const fill = paints[shape.role];
  switch (shape.kind) {
    case 'rect':
      return (
        <Rect
          key={key}
          x={round1(shape.x)}
          y={round1(shape.y)}
          width={round1(shape.width)}
          height={round1(shape.height)}
          fill={fill}
        />
      );
    case 'circle':
      return (
        <Circle
          key={key}
          cx={round1(shape.cx)}
          cy={round1(shape.cy)}
          r={round1(shape.r)}
          fill={fill}
        />
      );
    case 'path':
      return <Path key={key} d={shape.d} fill={fill} />;
    default:
      return assertNever(shape);
  }
}

/** The arc of a ring from twelve o'clock, clockwise, over `share` of the circle: a path, not a dash pattern. */
function ringArc(share: number): string {
  const angle = share * 2 * Math.PI;
  const endX = round1(RING.cx + RING.r * Math.sin(angle));
  const endY = round1(RING.cy - RING.r * Math.cos(angle));
  const radius = String(round1(RING.r));
  return `M${String(RING.cx)} ${String(round1(RING.cy - RING.r))}A${radius} ${radius} 0 ${share > 0.5 ? '1' : '0'} 1 ${String(endX)} ${String(endY)}`;
}

/** The hello card. */
export function HelloCard(props: HelloCardProps): JSX.Element {
  const { colors, photoHref, width = CANVAS.width } = props;
  const id = useCanvasId();
  const bodyId = `${id}a`;
  const bandId = `${id}g`;
  const ringId = `${id}r`;
  const glowId = `${id}o`;
  const clipId = `${id}c`;
  const roles = artRoles(colors);
  const label = CANVAS.type.small;
  const title = CANVAS.type.title[0][0];
  const figure = CANVAS.type.hero.max;
  const half = CANVAS.stroke.keyline / 2;
  const photoRadius = CANVAS.radius.stat;
  const pillWidth = round1(
    measureText(HELLO_TEXT.sticker, { face: 'label', size: label, tracking: CANVAS.track.caps }) +
      2 * PILL.padding,
  );
  const artScale = Math.round((CANVAS.art.box / ART_GRID) * 1000) / 1000;
  const artX = CANVAS.width - CANVAS.margin - CANVAS.art.box;
  return (
    <Svg
      width={width}
      height={round1((width * CANVAS.height) / CANVAS.width)}
      viewBox={VIEW_BOX}
      {...svgRootProps()}
    >
      <Rect x={0} y={0} width={CANVAS.width} height={CANVAS.height} fill={colors.surface} />
      <Text
        x={LEFT}
        y={110}
        {...fontAttrs('label')}
        fontSize={label}
        {...tracking(label, CANVAS.track.caps)}
        fill={colors.brandText}
      >
        {HELLO_TEXT.eyebrow}
      </Text>
      <Text
        x={LEFT}
        y={214}
        {...fontAttrs('title')}
        fontSize={title}
        {...tracking(title, CANVAS.track.title)}
        fill={colors.text}
      >
        {HELLO_TEXT.title}
      </Text>
      <Image
        x={PHOTO_BOX.x}
        y={PHOTO_BOX.y}
        width={PHOTO_BOX.width}
        height={PHOTO_BOX.height}
        href={photoHref}
        preserveAspectRatio={PHOTO_FIT}
      />
      <Path d={cornerPieces(PHOTO_BOX, photoRadius)} fill={colors.surface} />
      <Rect
        x={PHOTO_BOX.x + half}
        y={PHOTO_BOX.y + half}
        width={PHOTO_BOX.width - CANVAS.stroke.keyline}
        height={PHOTO_BOX.height - CANVAS.stroke.keyline}
        fill="none"
        rx={photoRadius - half}
        stroke={colors.ruleSoft}
        strokeWidth={CANVAS.stroke.keyline}
      />
      <Text
        x={LEFT}
        y={400}
        {...fontAttrs('bold')}
        fontSize={figure}
        {...tracking(figure, CANVAS.track.number)}
        fill={colors.text}
      >
        {HELLO_TEXT.bigNumber}
      </Text>
      <Text
        x={LEFT}
        y={470}
        {...fontAttrs('regular')}
        fontSize={CANVAS.type.caption}
        fill={colors.textSecondary}
      >
        {HELLO_TEXT.caption}
      </Text>
      <Rect
        x={LEFT}
        y={PILL.y}
        width={pillWidth}
        height={PILL.height}
        fill={colors.highlight}
        rx={CANVAS.radius.pill}
      />
      <Text
        x={LEFT + PILL.padding}
        y={PILL.baseline}
        {...fontAttrs('label')}
        fontSize={label}
        {...tracking(label, CANVAS.track.caps)}
        fill={colors.onHighlight}
      >
        {HELLO_TEXT.sticker}
      </Text>
      <Text
        x={LEFT}
        y={720}
        {...fontAttrs('medium')}
        fontSize={CANVAS.type.fact[0]}
        fill={colors.text}
      >
        {HELLO_TEXT.fact}
      </Text>
      <Text
        x={LEFT}
        y={800}
        {...fontAttrs('regular')}
        fontSize={CANVAS.type.paragraph}
        fill={colors.text}
      >
        {HELLO_TEXT.paragraph[0]}
      </Text>
      <Text
        x={LEFT}
        y={856}
        {...fontAttrs('regular')}
        fontSize={CANVAS.type.paragraph}
        fill={colors.text}
      >
        {HELLO_TEXT.paragraph[1]}
      </Text>
      <Text
        x={LEFT}
        y={912}
        {...fontAttrs('regular')}
        fontSize={CANVAS.type.paragraph}
        fill={colors.text}
      >
        {HELLO_TEXT.paragraph[2]}
      </Text>
      <LinearGradientDef
        id={ringId}
        line={gradientLine(CANVAS.gradient.ring, {
          x: RING.cx - RING_OUTER,
          y: RING.cy - RING_OUTER,
          width: 2 * RING_OUTER,
          height: 2 * RING_OUTER,
        })}
        stops={twoStops(colors.ringStart, colors.ringEnd)}
      />
      <Circle
        cx={RING.cx}
        cy={RING.cy}
        r={RING.r}
        fill="none"
        stroke={colors.track}
        strokeWidth={CANVAS.ring.stroke}
      />
      <Path
        d={ringArc(HELLO_RING.days / HELLO_RING.of)}
        fill="none"
        stroke={paintOf(ringId)}
        strokeWidth={CANVAS.ring.stroke}
        strokeLinecap="round"
      />
      <LinearGradientDef
        id={bandId}
        line={gradientLine(CANVAS.gradient.featured, BAND)}
        stops={twoStops(colors.posterBg, colors.artEnd)}
      />
      <Rect x={BAND.x} y={BAND.y} width={BAND.width} height={BAND.height} fill={paintOf(bandId)} />
      <GlowDef
        id={glowId}
        cx={BAND.x + BAND.width}
        cy={BAND.y}
        r={GLOW_RADIUS}
        color={colors.highlight}
        peak={CANVAS.glow.peak}
        fadeAt={CANVAS.glow.fadeAt}
      />
      <Rect
        x={BAND.x + BAND.width - GLOW_RADIUS}
        y={BAND.y}
        width={GLOW_RADIUS}
        height={BAND.height}
        fill={paintOf(glowId)}
      />
      <Defs>
        <ClipPath id={clipId}>
          <Circle
            cx={CLIPPED.x + CLIPPED.width / 2}
            cy={CLIPPED.y + CLIPPED.height / 2}
            r={CLIP_RADIUS}
            fill={colors.text}
          />
        </ClipPath>
      </Defs>
      <G clipPath={paintOf(clipId)}>
        <Image
          x={CLIPPED.x}
          y={CLIPPED.y}
          width={CLIPPED.width}
          height={CLIPPED.height}
          href={photoHref}
          preserveAspectRatio={PHOTO_FIT}
        />
      </G>
      <G
        transform={`translate(${String(artX)} ${String(FOOT - CANVAS.art.box)}) scale(${String(artScale)})`}
      >
        <LinearGradientDef
          id={bodyId}
          line={BODY_LINE}
          stops={twoStops(roles.body[0], roles.body[1])}
        />
        {HELLO_TREASURER.shapes.map((shape, index) =>
          drawShape(shape, { ...roles, ink: paintOf(bodyId) }, index),
        )}
      </G>
    </Svg>
  );
}
