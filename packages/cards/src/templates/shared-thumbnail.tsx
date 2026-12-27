import { memo } from 'react';
import type { JSX } from 'react';
import { assertNever } from '@citizenrun/shared';
import { Rect } from '@citizenrun/cards/primitives';
import { DistrictShape } from '../art/district-shape.tsx';
import { OfficeArt } from '../art/office-art.tsx';
import { CANVAS, CAP_HEIGHT, round1 } from '../canvas.ts';
import { artRoles } from '../colors.ts';
import type { CanvasColors } from '../colors.ts';
import { fitNumber, fitWrapped } from '../layout-text.ts';
import type {
  SharedCardModel,
  SharedPersonModel,
  SharedPosterModel,
  SharedQuietModel,
  SharedStatementModel,
} from '../model/shared-card.ts';
import { paintOf, useCanvasId } from '../primitives/gradients.tsx';
import { PosterGround } from '../primitives/poster-ground.tsx';
import { CanvasText } from '../regions/canvas-text.tsx';
import { plateRoles } from './poster.tsx';
import { RoundPicture, SharedRoot, stackText, TextLines, WashGround } from './shared-parts.tsx';
import type { TextLine } from './shared-parts.tsx';

// CARD-shared in a grid cell: the same 4:5 box and the same ground as the card, with its one large
// thing, its picture and at most one line more, and nothing smaller than a cell can show.

const EDGE = 84;
const WIDTH = CANVAS.width - 2 * EDGE;
const BOTTOM = CANVAS.height - EDGE;
/** The title's cap top, and its line step as a share of its size. */
const TITLE = { capTop: 100, leading: 1.02 } as const;
/** The line under a title: the room over it and its line step. */
const LINE = { gap: 58, leading: 1.14 } as const;
/** The picture at the foot, the least it is drawn at, and the room over it. */
const PICTURE = { size: 560, min: 300, over: 64 } as const;
const PLATE_INSET = 0.09;
/** The round picture beside a name, and the gap to the name. */
const BYLINE = { size: 216, gap: 44 } as const;
/** A person's own round picture. */
const PORTRAIT = { size: 520, under: 84 } as const;
/** How far a statement's drawing stands over the byline. */
const ART_UNDER = 48;

type Placed = {
  size: number;
  face: 'title' | 'bold';
  lines: { text: string; baseline: number }[];
  foot: number;
};

function layoutTitle(text: string, face: 'title' | 'bold', capTop: number): Placed {
  const { size, lines } = fitWrapped(text, face, CANVAS.type.shared.thumbTitle, WIDTH);
  const first = capTop + CAP_HEIGHT * size;
  const step = Math.round(size * TITLE.leading);
  return {
    size,
    face,
    lines: lines.map((line, index) => ({ text: line, baseline: round1(first + index * step) })),
    foot: first + Math.max(0, lines.length - 1) * step,
  };
}

function layoutFigure(text: string): Placed {
  const size = fitNumber(text, WIDTH, CANVAS.type.shared.figure);
  const baseline = round1(TITLE.capTop + CAP_HEIGHT * size);
  return { size, face: 'bold', lines: [{ text, baseline }], foot: baseline };
}

function lineUnder(
  text: string,
  from: number,
  maxLines: number,
): { lines: TextLine[]; foot: number } {
  return stackText(
    text,
    { size: CANVAS.type.shared.thumbLine, face: 'medium', tone: 'strong', leading: LINE.leading },
    from + LINE.gap,
    WIDTH,
    maxLines,
  );
}

function Title(props: { title: Placed; fill: string }): JSX.Element {
  const { title, fill } = props;
  return (
    <>
      {title.lines.map((line) => (
        <CanvasText
          key={String(line.baseline)}
          x={EDGE}
          y={line.baseline}
          face={title.face}
          size={title.size}
          tracking={CANVAS.track.headline}
          fill={fill}
        >
          {line.text}
        </CanvasText>
      ))}
    </>
  );
}

type ThumbProps<M> = { model: M; colors: CanvasColors; id: string };

function PosterThumb(props: ThumbProps<SharedPosterModel>): JSX.Element {
  const { model, colors, id } = props;
  const title = layoutTitle(model.title, 'bold', TITLE.capTop);
  const under =
    model.tileLine === null || title.lines.length > 3
      ? null
      : lineUnder(model.tileLine, title.foot, 1);
  const room = BOTTOM - (under?.foot ?? title.foot) - PICTURE.over;
  const size = Math.floor(Math.min(PICTURE.size, room));
  const x = CANVAS.width - EDGE - size;
  const y = BOTTOM - size;
  const inset = size * PLATE_INSET;
  return (
    <>
      <PosterGround colors={colors} id={id} />
      <Title title={title} fill={colors.posterText} />
      <TextLines
        lines={under?.lines ?? []}
        x={EDGE}
        ink={colors.posterText}
        secondary={colors.posterTextSecondary}
      />
      {size < PICTURE.min ? null : model.picture.kind === 'district' ? (
        <DistrictShape
          svg={model.picture.outline.svg}
          bbox={model.picture.outline.bbox}
          x={x}
          y={y}
          size={size}
          fill={colors.posterText}
        />
      ) : (
        <>
          <Rect
            x={x}
            y={y}
            width={size}
            height={size}
            fill={colors.onHero}
            rx={CANVAS.radius.thumbPanel}
          />
          <OfficeArt
            id={model.picture.illustrationId}
            x={x + inset}
            y={y + inset}
            size={size - 2 * inset}
            roles={plateRoles(colors)}
            gradientId={`${id}a`}
          />
        </>
      )}
    </>
  );
}

function StatementThumb(props: ThumbProps<SharedStatementModel>): JSX.Element {
  const { model, colors, id } = props;
  const title = model.figure
    ? layoutFigure(model.title)
    : layoutTitle(model.title, 'title', TITLE.capTop);
  const [first] = model.lines;
  const under = model.figure && first !== undefined ? lineUnder(first.text, title.foot, 2) : null;
  const picture = { x: EDGE, y: BOTTOM - BYLINE.size, size: BYLINE.size };
  const nameX = EDGE + BYLINE.size + BYLINE.gap;
  const name = stackText(
    model.person.name,
    { size: CANVAS.type.shared.thumbLine, face: 'medium', tone: 'strong', leading: LINE.leading },
    0,
    CANVAS.width - EDGE - nameX,
    2,
  );
  const shift = picture.y + (picture.size - name.foot) / 2;
  const artBase = picture.y - ART_UNDER;
  const art = Math.floor(
    Math.min(PICTURE.size, artBase - (under?.foot ?? title.foot) - PICTURE.over),
  );
  const ink = { ink: colors.text, secondary: colors.textSecondary };
  return (
    <>
      <WashGround colors={colors} id={`${id}w`} />
      <Title title={title} fill={colors.text} />
      <TextLines lines={under?.lines ?? []} x={EDGE} {...ink} />
      {model.illustrationId === null || art < PICTURE.min ? null : (
        <OfficeArt
          id={model.illustrationId}
          x={CANVAS.width - EDGE - art}
          y={artBase - art}
          size={art}
          roles={artRoles(colors)}
          gradientId={`${id}a`}
        />
      )}
      <RoundPicture
        face={model.person}
        {...picture}
        colors={colors}
        ground={paintOf(`${id}w`)}
        gradientId={`${id}f`}
      />
      <TextLines
        lines={name.lines.map((line) => ({ ...line, baseline: round1(line.baseline + shift) }))}
        x={nameX}
        {...ink}
      />
    </>
  );
}

function PersonThumb(props: ThumbProps<SharedPersonModel>): JSX.Element {
  const { model, colors, id } = props;
  const title = layoutTitle(model.face.name, 'title', EDGE + PORTRAIT.size + PORTRAIT.under);
  const [first] = model.lines;
  const step = LINE.leading * CANVAS.type.shared.thumbLine;
  const lines = Math.min(2, Math.floor((BOTTOM - title.foot - LINE.gap) / step));
  const under = first === undefined || lines < 1 ? null : lineUnder(first.text, title.foot, lines);
  return (
    <>
      <WashGround colors={colors} id={`${id}w`} />
      <RoundPicture
        face={model.face}
        x={EDGE}
        y={EDGE}
        size={PORTRAIT.size}
        colors={colors}
        ground={paintOf(`${id}w`)}
        gradientId={`${id}f`}
      />
      <Title title={title} fill={colors.text} />
      <TextLines
        lines={under?.lines ?? []}
        x={EDGE}
        ink={colors.textSecondary}
        secondary={colors.textSecondary}
      />
    </>
  );
}

function QuietThumb(props: ThumbProps<SharedQuietModel>): JSX.Element {
  const { model, colors, id } = props;
  return (
    <>
      <WashGround colors={colors} id={`${id}w`} />
      <Title title={layoutTitle(model.title, 'title', TITLE.capTop)} fill={colors.textSecondary} />
    </>
  );
}

function Body(props: ThumbProps<SharedCardModel>): JSX.Element {
  const { model, colors, id } = props;
  switch (model.kind) {
    case 'poster':
      return <PosterThumb model={model} colors={colors} id={id} />;
    case 'statement':
      return <StatementThumb model={model} colors={colors} id={id} />;
    case 'person':
      return <PersonThumb model={model} colors={colors} id={id} />;
    case 'quiet':
      return <QuietThumb model={model} colors={colors} id={id} />;
    default:
      return assertNever(model);
  }
}

/** A shared thing's tile in a grid, as a 4:5 canvas `width` wide. Its cell carries the description. */
export const SharedThumbnailCanvas = memo(function SharedThumbnailCanvas(props: {
  model: SharedCardModel;
  colors: CanvasColors;
  width: number;
}): JSX.Element {
  const { model, colors, width } = props;
  const id = useCanvasId();
  return (
    <SharedRoot width={width}>
      <Body model={model} colors={colors} id={id} />
    </SharedRoot>
  );
});
