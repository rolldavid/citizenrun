import type { JSX } from 'react';
import { assertNever } from '@citizenrun/shared';
import { G, Image, Path, Rect, Svg, svgRootProps } from '@citizenrun/cards/primitives';
import { EmptyChairSvg } from '../art/empty-chair.tsx';
import { MARK, MARK_BESIDE_NAME, MARK_SMALL, MarkOn } from '../brand/mark.ts';
import { WORDMARK } from '../brand/wordmark.ts';
import { CANVAS, round1 } from '../canvas.ts';
import { artRoles } from '../colors.ts';
import type { CanvasColors } from '../colors.ts';
import { PREVIEW_LAYOUT } from '../preview/preview-model.ts';
import type { PreviewFrameModel, PreviewLeft } from '../preview/preview-model.ts';
import { useCanvasId } from '../primitives/gradients.tsx';
import { PosterGround } from '../primitives/poster-ground.tsx';
import { CanvasText } from '../regions/canvas-text.tsx';
import { cornerPieces } from '../regions/office-top.tsx';
import { RunAgainstBody } from './run-against.tsx';

// CARD-preview-frame (D-274, PC7A-29): the 1200 by 630 link preview. A 4:5 card with round
// corners at the left holds the office's canvas, the empty chair, a post's image or the brand's
// ground; at the right stand the mark and the wordmark, the title, a quiet line, the deal or the
// caption, the link in its pill and the caution line.
// It draws in the colors it is given; its caller always gives the light theme's.

export type PreviewFrameCanvasProps = {
  model: PreviewFrameModel;
  colors: CanvasColors;
  width: number;
};

const FRAME = CANVAS.preview;
const VIEW_BOX = `0 0 ${String(FRAME.width)} ${String(FRAME.height)}`;
const CARD = PREVIEW_LAYOUT.card;
const CARD_BOX = { x: CARD.x, y: CARD.y, width: CARD.width, height: CARD.height } as const;
const CARD_CORNERS = cornerPieces(CARD_BOX, CARD.radius);

/** A canvas is drawn whole in the card, to its very edges: each side takes its own scale, a thousandth apart. */
const CANVAS_PLACE = `translate(${String(CARD.x)} ${String(CARD.y)}) scale(${String(CARD.width / CANVAS.width)} ${String(CARD.height / CANVAS.height)})`;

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
 * The mark beside the wordmark, centred on the capitals. A preview is shown at a fraction of its
 * size, so this is the small drawing.
 */
const NAME_MARK = {
  size: WORDMARK_CAP * MARK_BESIDE_NAME.side,
  rise: (WORDMARK_CAP * (MARK_BESIDE_NAME.side - 1)) / 2,
  advance: WORDMARK_CAP * (MARK_BESIDE_NAME.side + MARK_BESIDE_NAME.gap),
} as const;

/** The mark on the brand's ground: its disc half as wide as the card, centred in it. */
const HERO_MARK_SIZE = round1(((CARD.width / 2) * MARK.size) / MARK.disc);
const HERO_MARK_X = round1(CARD.x + (CARD.width - HERO_MARK_SIZE) / 2);
const HERO_MARK_Y = round1(CARD.y + (CARD.height - HERO_MARK_SIZE) / 2);

/** The brand's ground in the card: a poster's ground, whole, with the mark over it, alone. */
function HeroBox(props: { colors: CanvasColors }): JSX.Element {
  const { colors } = props;
  const id = useCanvasId();
  return (
    <>
      <G transform={CANVAS_PLACE}>
        <PosterGround colors={colors} id={id} />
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

/** The empty chair, whole, centred on paper in the card, in the roles a drawing takes on paper. */
function ChairBox(props: { colors: CanvasColors }): JSX.Element {
  const { colors } = props;
  const roles = artRoles(colors);
  return (
    <>
      <Rect {...CARD_BOX} fill={colors.surface} />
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

/** What fills the card, to its square corners. */
function CardContent(props: { left: PreviewLeft; colors: CanvasColors }): JSX.Element {
  const { left, colors } = props;
  switch (left.kind) {
    case 'canvas':
      return (
        <G transform={CANVAS_PLACE}>
          <RunAgainstBody model={left.canvas} colors={colors} />
        </G>
      );
    case 'chair':
      return <ChairBox colors={colors} />;
    case 'image':
      return <Image {...CARD_BOX} href={left.href} preserveAspectRatio="xMidYMid slice" />;
    case 'hero':
      return <HeroBox colors={colors} />;
    default:
      return assertNever(left);
  }
}

/** The card at the left: its content, and the frame's ground over what lies outside its round corners. */
function LeftCard(props: { left: PreviewLeft; colors: CanvasColors }): JSX.Element {
  return (
    <>
      <CardContent left={props.left} colors={props.colors} />
      <Path d={CARD_CORNERS} fill={props.colors.bg} />
    </>
  );
}

/** CARD-preview-frame: 1200 by 630 units, drawn at `width` pixels wide. */
export function PreviewFrameCanvas(props: PreviewFrameCanvasProps): JSX.Element {
  const { model, colors, width } = props;
  const { x, wordmarkTop, pill } = PREVIEW_LAYOUT;
  const { second } = model;
  const sizes = CANVAS.type.preview;
  return (
    <Svg
      width={width}
      height={round1((width * FRAME.height) / FRAME.width)}
      viewBox={VIEW_BOX}
      {...svgRootProps()}
    >
      <Rect x={0} y={0} width={FRAME.width} height={FRAME.height} fill={colors.bg} />
      <LeftCard left={model.left} colors={colors} />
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
      {second === null
        ? null
        : second.lines.map((line) => (
            <CanvasText
              key={`second-${String(line.baseline)}`}
              x={x}
              y={line.baseline}
              face={second.face}
              size={second.size}
              fill={colors.textSecondary}
            >
              {line.text}
            </CanvasText>
          ))}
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
        y={pill.y}
        width={model.link.pillWidth}
        height={pill.height}
        fill={colors.tintBlue}
        rx={pill.height / 2}
      />
      <CanvasText
        x={x + pill.padding}
        y={model.link.baseline}
        face="medium"
        size={sizes.link}
        fill={colors.onTintBlue}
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
