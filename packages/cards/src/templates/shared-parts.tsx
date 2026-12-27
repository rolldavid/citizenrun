import type { JSX, ReactNode } from 'react';
import { Circle, Image, Path, Rect, Svg, svgRootProps } from '@citizenrun/cards/primitives';
import { CANVAS, CAP_HEIGHT, round1 } from '../canvas.ts';
import type { CanvasColors } from '../colors.ts';
import { clipText, fitWrapped, layoutWhole, measureText } from '../layout-text.ts';
import type { FontFace } from '../primitives/types.ts';
import {
  GlowDef,
  gradientLine,
  LinearGradientDef,
  paintOf,
  twoStops,
} from '../primitives/gradients.tsx';
import { CanvasText } from '../regions/canvas-text.tsx';
import { capitals } from '../regions/kicker.tsx';

// CARD-shared: what the cards of a shared thing have in common: the root, the ground of a statement,
// a round picture, a stack of lines and the small lines at the foot.

export const LEFT = CANVAS.margin;
export const RIGHT = CANVAS.width - CANVAS.margin;
const GROUND = { x: 0, y: 0, width: CANVAS.width, height: CANVAS.height } as const;

/** The last baseline of the small lines, and the step between them. */
const FOOT = { last: 1282, step: 54 } as const;
/** The room between the small lines and what stands on them. */
const FOOT_CLEARANCE = 50;

export type TextLine = {
  text: string;
  baseline: number;
  size: number;
  face: FontFace;
  tone: 'strong' | 'quiet';
};

/** The root of a card, `width` wide, at 4:5. */
export function SharedRoot(props: {
  width: number;
  /** In canvas units; the whole canvas without it. */
  height?: number;
  children: ReactNode;
}): JSX.Element {
  const { height = CANVAS.height } = props;
  return (
    <Svg
      width={props.width}
      height={round1((props.width * height) / CANVAS.width)}
      viewBox={`0 0 ${String(CANVAS.width)} ${String(height)}`}
      {...svgRootProps()}
    >
      {props.children}
    </Svg>
  );
}

/**
 * The wash across a whole card, from the blue tint to the violet one, with a quiet violet glow in its
 * top right corner. `id` names the wash's gradient; the glow never reaches a round picture, whose
 * corners are painted with the wash alone.
 */
export function WashGround(props: {
  colors: CanvasColors;
  id: string;
  radius?: number;
}): JSX.Element {
  const { colors, id, radius = CANVAS.washGlow.radius } = props;
  const { peak, fadeAt } = CANVAS.washGlow;
  const glowId = `${id}o`;
  return (
    <>
      <LinearGradientDef
        id={id}
        line={gradientLine(CANVAS.gradient.wash, GROUND)}
        stops={twoStops(colors.tintBlue, colors.tintViolet)}
      />
      <Rect {...GROUND} fill={paintOf(id)} />
      <GlowDef
        id={glowId}
        cx={CANVAS.width}
        cy={0}
        r={radius}
        color={colors.artEnd}
        peak={peak}
        fadeAt={fadeAt}
      />
      <Rect x={CANVAS.width - radius} y={0} width={radius} height={radius} fill={paintOf(glowId)} />
    </>
  );
}

const LABEL = {
  face: 'label',
  size: CANVAS.type.shared.quiet,
  tracking: CANVAS.track.caps,
} as const;

/** The kind of fact in capitals, cut to a width, and how wide it is. */
export function layoutLabel(label: string, maxWidth: number): { text: string; width: number } {
  const text = clipText(capitals(label), LABEL, maxWidth);
  return { text, width: measureText(text, LABEL) };
}

/** The kind of fact in capitals. */
export function LabelText(props: {
  text: string;
  x: number;
  baseline: number;
  fill: string;
}): JSX.Element {
  const { text, x, baseline, fill } = props;
  return (
    <CanvasText x={x} y={baseline} {...LABEL} fill={fill}>
      {text}
    </CanvasText>
  );
}

/** Lines of one text under a cap top, each on its baseline, and where the last one ends. */
export function stackText(
  text: string,
  style: { size: number; face: FontFace; tone: TextLine['tone']; leading: number },
  capTop: number,
  width: number,
  maxLines: number,
): { lines: TextLine[]; foot: number; cut: boolean } {
  const { size, face, tone, leading } = style;
  const { lines, cut } = layoutWhole(text, { face, size }, width, maxLines);
  const first = capTop + CAP_HEIGHT * size;
  const step = Math.round(size * leading);
  return {
    lines: lines.map((line, index) => ({
      text: line,
      baseline: round1(first + index * step),
      size,
      face,
      tone,
    })),
    foot: round1(first + Math.max(0, lines.length - 1) * step),
    cut,
  };
}

/** The first of `sizes` at which a text is whole on at most `maxLines` lines; else the last, cut. */
export function fitLines(
  text: string,
  face: FontFace,
  sizes: readonly number[],
  width: number,
  maxLines: number,
): number {
  return fitWrapped(
    text,
    face,
    sizes.map((size) => [size, maxLines] as const),
    width,
  ).size;
}

/** Drawn lines, in the ground's two text colors. */
export function TextLines(props: {
  lines: readonly TextLine[];
  x?: number;
  ink: string;
  secondary: string;
}): JSX.Element {
  const { lines, x = LEFT, ink, secondary } = props;
  return (
    <>
      {lines.map((line) => (
        <CanvasText
          key={String(line.baseline)}
          x={x}
          y={line.baseline}
          face={line.face}
          size={line.size}
          fill={line.tone === 'strong' ? ink : secondary}
        >
          {line.text}
        </CanvasText>
      ))}
    </>
  );
}

/** The small lines at the foot: that the fact was corrected, its source, the picture's credit. */
export function layoutFoot(model: { note: string | null; sources: readonly string[] }): {
  lines: TextLine[];
  /** What stands above them ends here. */
  base: number;
} {
  const size = CANVAS.type.shared.quiet;
  const sources = model.sources.filter((text) => text !== '');
  const joined = sources.join(' ');
  // The source and the picture's credit share a line where both fit it whole.
  const quiet =
    sources.length > 1 && measureText(joined, { face: 'regular', size }) <= CANVAS.measure
      ? [joined]
      : sources;
  const said: { text: string; face: 'medium' | 'regular'; tone: TextLine['tone'] }[] = [
    ...(model.note === null
      ? []
      : [{ text: model.note, face: 'medium' as const, tone: 'strong' as const }]),
    ...quiet.map((text) => ({ text, face: 'regular' as const, tone: 'quiet' as const })),
  ];
  const first = FOOT.last - Math.max(0, said.length - 1) * FOOT.step;
  return {
    lines: said.map(({ text, face, tone }, index) => ({
      text: clipText(text, { face, size }, CANVAS.measure),
      baseline: first + index * FOOT.step,
      size,
      face,
      tone,
    })),
    base:
      said.length === 0
        ? CANVAS.height - CANVAS.margin
        : round1(first - CAP_HEIGHT * size - FOOT_CLEARANCE),
  };
}

/** How far the ground is painted past a picture's square, so no edge of the picture shows on a small card. */
const CORNER_OVERLAP = 12;

/** The square of a round picture, a little larger, as a path with a round hole. */
function cornersPath(x: number, y: number, size: number): string {
  const r = size / 2;
  const at = (n: number): string => String(round1(n));
  const [left, top] = [x - CORNER_OVERLAP, y - CORNER_OVERLAP];
  const [right, bottom] = [x + size + CORNER_OVERLAP, y + size + CORNER_OVERLAP];
  return (
    `M${at(left)} ${at(top)}H${at(right)}V${at(bottom)}H${at(left)}Z` +
    `M${at(x)} ${at(y + r)}A${at(r)} ${at(r)} 0 1 0 ${at(x + size)} ${at(y + r)}` +
    `A${at(r)} ${at(r)} 0 1 0 ${at(x)} ${at(y + r)}Z`
  );
}

/**
 * A person's round picture. The initials on the brand's gradient always stand under it, so a picture
 * that does not load leaves them. The picture is a square whose corners the ground covers again.
 */
export function RoundPicture(props: {
  face: { initials: string; photoHref: string | null };
  x: number;
  y: number;
  size: number;
  colors: CanvasColors;
  /** The paint of what the picture stands on. */
  ground: string;
  gradientId: string;
}): JSX.Element {
  const { face, x, y, size, colors, ground, gradientId } = props;
  const [start, end] = colors.posterStops;
  const initials = size * CANVAS.type.shared.initialsShare;
  const middle = { x: x + size / 2, y: y + size / 2 };
  const ring = CANVAS.ring.face;
  return (
    <>
      <LinearGradientDef
        id={gradientId}
        line={{ x1: x, y1: y, x2: x + size, y2: y + size }}
        stops={twoStops(start?.[0] ?? colors.posterBg, end?.[0] ?? colors.posterBg)}
      />
      <Circle cx={round1(middle.x)} cy={round1(middle.y)} r={size / 2} fill={paintOf(gradientId)} />
      {face.initials === '' ? null : (
        <CanvasText
          x={middle.x}
          y={middle.y + (CAP_HEIGHT * initials) / 2}
          face="title"
          size={round1(initials)}
          fill={colors.onHero}
          anchor="middle"
        >
          {face.initials}
        </CanvasText>
      )}
      {face.photoHref === null ? null : (
        <>
          <Image
            x={round1(x)}
            y={round1(y)}
            width={size}
            height={size}
            href={face.photoHref}
            preserveAspectRatio="xMidYMid slice"
          />
          <Path d={cornersPath(x, y, size)} fill={ground} fillRule="evenodd" />
        </>
      )}
      <Circle
        cx={round1(middle.x)}
        cy={round1(middle.y)}
        r={size / 2}
        fill="none"
        stroke={colors.surface}
        strokeWidth={ring}
      />
    </>
  );
}
