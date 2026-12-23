import type { JSX } from 'react';
import { assertNever } from '@citizenrun/shared';
import { G, Image, Path, Rect, Svg, svgRootProps } from '@citizenrun/cards/primitives';
import { EmptyChairSvg } from '../art/empty-chair.tsx';
import { MARK, MARK_SMALL, MarkOn } from '../brand/mark.ts';
import { WORDMARK } from '../brand/wordmark.ts';
import { CANVAS, round1 } from '../canvas.ts';
import { artRoles } from '../colors.ts';
import type { CanvasColors } from '../colors.ts';
import { PREVIEW_LAYOUT } from '../preview/preview-model.ts';
import type { PreviewFrameModel, PreviewLeft } from '../preview/preview-model.ts';
import { GlowDef, paintOf, useCanvasId } from '../primitives/gradients.tsx';
import { CanvasText } from '../regions/canvas-text.tsx';
import { RunAgainstBody } from './run-against.tsx';

// CARD-preview-frame (D-274, PC7A-29): the 1200 by 630 link preview. A 4:5 box at the left holds
// the office's canvas, the empty chair, a post's image or the brand's ground; at the right stand
// the mark and the wordmark, the title, one quiet line, the deal or the caption, the link and the
// caution line.
// It draws in the colors it is given; its caller always gives the light theme's.

export type PreviewFrameCanvasProps = {
  model: PreviewFrameModel;
  colors: CanvasColors;
  width: number;
};

const FRAME = CANVAS.preview;
const VIEW_BOX = `0 0 ${String(FRAME.width)} ${String(FRAME.height)}`;
const BOX = { width: FRAME.canvasWidth, height: FRAME.height } as const;

/** The office canvas is drawn whole in the left box: its 1350 units become the frame's 630. */
const CANVAS_SCALE = `scale(${String(FRAME.height / CANVAS.height)})`;

/**
 * A wordmark's scale from its outline's units, written with five decimals as a shared image writes
 * its own.
 */
const SCALE_DECIMALS = 100_000;
function wordmarkScale(capHeight: number): number {
  return Math.round((capHeight / WORDMARK.height) * SCALE_DECIMALS) / SCALE_DECIMALS;
}

const WORDMARK_CAP = CANVAS.type.preview.wordmarkCap;
const WORDMARK_SCALE = wordmarkScale(WORDMARK_CAP);

/**
 * The mark beside the wordmark: one and a half cap heights, centred on the capitals, with the
 * wordmark 0.4 of a cap height to its right. A preview is shown at a fraction of its size, so this
 * is the small drawing.
 */
const NAME_MARK = {
  size: WORDMARK_CAP * 1.5,
  rise: (WORDMARK_CAP * 1.5 - WORDMARK_CAP) / 2,
  advance: WORDMARK_CAP * 1.5 + WORDMARK_CAP * 0.4,
} as const;

/** The mark on the brand's ground: its disc half as wide as the left box, centred in it. */
const HERO_MARK_SIZE = round1(((BOX.width / 2) * MARK.size) / MARK.disc);
const HERO_MARK_X = round1((BOX.width - HERO_MARK_SIZE) / 2);
const HERO_MARK_Y = round1((BOX.height - HERO_MARK_SIZE) / 2);

/**
 * The brand's ground in the left box: a poster's ground, the flat stand-in of the featured
 * gradient under the coral glow in its top right corner, drawn whole at the box's scale, with the
 * mark over it, alone.
 */
function HeroBox(props: { colors: CanvasColors }): JSX.Element {
  const { colors } = props;
  const glowId = `${useCanvasId()}o`;
  const radius = CANVAS.glow.radius;
  return (
    <>
      <G transform={CANVAS_SCALE}>
        <Rect x={0} y={0} width={CANVAS.width} height={CANVAS.height} fill={colors.posterBg} />
        <GlowDef
          id={glowId}
          cx={CANVAS.width}
          cy={0}
          r={radius}
          color={colors.highlight}
          peak={CANVAS.glow.peak}
          fadeAt={CANVAS.glow.fadeAt}
        />
        <Rect
          x={CANVAS.width - radius}
          y={0}
          width={radius}
          height={radius}
          fill={paintOf(glowId)}
        />
      </G>
      <MarkOn
        outline={MARK}
        x={HERO_MARK_X}
        y={HERO_MARK_Y}
        size={HERO_MARK_SIZE}
        fill={colors.onHero}
      />
    </>
  );
}

/** The empty chair, whole, centred on paper in the left box, in the roles a drawing takes on paper. */
function ChairBox(props: { colors: CanvasColors }): JSX.Element {
  const { colors } = props;
  const roles = artRoles(colors);
  return (
    <>
      <Rect x={0} y={0} width={BOX.width} height={BOX.height} fill={colors.surface} />
      <G transform={`translate(${String(PREVIEW_LAYOUT.chairX)} ${String(PREVIEW_LAYOUT.chairY)})`}>
        <EmptyChairSvg
          width={CANVAS.art.chairPreview}
          ink={roles.ink}
          paper={roles.paper}
          tone={roles.tone}
          spot={roles.spot}
          body={roles.body}
        />
      </G>
    </>
  );
}

/** The left box. Nothing is drawn over a photo. */
function LeftBox(props: { left: PreviewLeft; colors: CanvasColors }): JSX.Element {
  const { left, colors } = props;
  switch (left.kind) {
    case 'canvas':
      return (
        <G transform={CANVAS_SCALE}>
          <RunAgainstBody model={left.canvas} colors={colors} />
        </G>
      );
    case 'chair':
      return <ChairBox colors={colors} />;
    case 'image':
      return (
        <Image
          x={0}
          y={0}
          width={BOX.width}
          height={BOX.height}
          href={left.href}
          preserveAspectRatio="xMidYMid slice"
        />
      );
    case 'hero':
      return <HeroBox colors={colors} />;
    default:
      return assertNever(left);
  }
}

/** CARD-preview-frame: 1200 by 630 units, drawn at `width` pixels wide. */
export function PreviewFrameCanvas(props: PreviewFrameCanvasProps): JSX.Element {
  const { model, colors, width } = props;
  const { x, measure, wordmarkTop, ruleY } = PREVIEW_LAYOUT;
  const sizes = CANVAS.type.preview;
  return (
    <Svg
      width={width}
      height={round1((width * FRAME.height) / FRAME.width)}
      viewBox={VIEW_BOX}
      {...svgRootProps()}
    >
      <Rect x={0} y={0} width={FRAME.width} height={FRAME.height} fill={colors.bg} />
      <LeftBox left={model.left} colors={colors} />
      <MarkOn
        outline={MARK_SMALL}
        x={x}
        y={wordmarkTop - NAME_MARK.rise}
        size={NAME_MARK.size}
        fill={colors.text}
      />
      <G
        transform={`translate(${String(x + NAME_MARK.advance)} ${String(wordmarkTop)}) scale(${String(WORDMARK_SCALE)})`}
      >
        <Path d={WORDMARK.d} fill={colors.text} />
      </G>
      {model.title.lines.map((line) => (
        <CanvasText
          key={`title-${String(line.baseline)}`}
          x={x}
          y={line.baseline}
          face="title"
          size={model.title.size}
          tracking={CANVAS.track.title}
          fill={colors.text}
        >
          {line.text}
        </CanvasText>
      ))}
      {model.second === null ? null : (
        <CanvasText
          x={x}
          y={model.second.baseline}
          face={model.second.face}
          size={model.second.size}
          fill={colors.textSecondary}
        >
          {model.second.text}
        </CanvasText>
      )}
      {model.third.map((line) => (
        <CanvasText
          key={`third-${String(line.baseline)}`}
          x={x}
          y={line.baseline}
          face="medium"
          size={sizes.deal}
          fill={colors.text}
        >
          {line.text}
        </CanvasText>
      ))}
      <Rect
        x={x}
        y={ruleY}
        width={measure}
        height={CANVAS.stroke.previewRule}
        fill={colors.ruleSoft}
      />
      <CanvasText
        x={x}
        y={model.link.baseline}
        face="medium"
        size={sizes.link}
        fill={colors.brandText}
      >
        {model.link.text}
      </CanvasText>
      {model.caution.map((line) => (
        <CanvasText
          key={`caution-${String(line.baseline)}`}
          x={x}
          y={line.baseline}
          face="regular"
          size={sizes.caution}
          fill={colors.textSecondary}
        >
          {line.text}
        </CanvasText>
      ))}
    </Svg>
  );
}
