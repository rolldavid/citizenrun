import { memo } from 'react';
import type { JSX } from 'react';
import { assertNever } from '@citizenrun/shared';
import { CANVAS, CAP_HEIGHT, round1 } from '../canvas.ts';
import type { CanvasColors } from '../colors.ts';
import { fitWrapped } from '../layout-text.ts';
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
import { PlatePicture } from './plate-picture.tsx';
import {
  fitLines,
  RoundPicture,
  SharedRoot,
  stackText,
  TextLines,
  WashGround,
} from './shared-parts.tsx';
import type { TextLine } from './shared-parts.tsx';
import { Sign } from './shared-statement.tsx';

// CARD-shared in a grid cell: the same 4:5 box and the same ground as the card, with its one large
// thing, its picture and at most one line more, and nothing smaller than a cell can show.

const EDGE = 84;
const WIDTH = CANVAS.width - 2 * EDGE;
/** The title's cap top, and its line step as a share of its size. */
const TITLE = { capTop: 100, leading: 1.02 } as const;
/** The line under a title: the room over it and its line step. */
const LINE = { gap: 58, leading: 1.14 } as const;
/** The picture at the foot, the least it is drawn at, and the room over it. */
const PICTURE = { size: 560, min: 300, over: 64 } as const;
const PLATE_INSET = 0.09;
/** What a poster keeps free under its title, so the line under it always has its place. */
const POSTER_KEEPS = 390;
/** The round picture at the head of a statement, the gap to the words, the room between two, and the sign at its foot. */
const BYLINE = { size: 240, gap: 44, under: 34, sign: 240 } as const;
/** The least room over and under a statement's sentence. */
const SAY_CLEAR = 64;
/** A person's own round picture. */
const PORTRAIT = { size: 520, square: 400, under: 84 } as const;
/**
 * A statement in a square, which a phone draws three of beside each other: the picture and the sign
 * at the two upper corners, the room round the sentence, and the words at the foot.
 */
const SQUARE = { picture: 260, clear: 48, under: 44 } as const;

type Placed = {
  size: number;
  face: 'title' | 'bold';
  lines: { text: string; baseline: number }[];
  foot: number;
};

/** A title at the largest step that is whole and no taller than its room. */
function layoutTitle(
  text: string,
  face: 'title' | 'bold',
  capTop: number,
  room: number = CANVAS.height,
): Placed {
  const steps = CANVAS.type.shared.thumbTitle.map(([size, most]): readonly [number, number] => {
    const more = Math.floor((room - CAP_HEIGHT * size) / Math.round(size * TITLE.leading));
    return [size, Math.max(1, Math.min(most, more + 1))];
  });
  const { size, lines } = fitWrapped(text, face, steps, WIDTH);
  const first = capTop + CAP_HEIGHT * size;
  const step = Math.round(size * TITLE.leading);
  return {
    size,
    face,
    lines: lines.map((line, index) => ({ text: line, baseline: round1(first + index * step) })),
    foot: first + Math.max(0, lines.length - 1) * step,
  };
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

/** `height` is the cell's in canvas units: 4:5, or as tall as it is wide. */
type ThumbProps<M> = { model: M; colors: CanvasColors; id: string; height: number };

function movedBy<L extends { baseline: number }>(lines: readonly L[], shift: number): L[] {
  return lines.map((each) => ({ ...each, baseline: round1(each.baseline + shift) }));
}

function PosterThumb(props: ThumbProps<SharedPosterModel>): JSX.Element {
  const { model, colors, id, height } = props;
  const bottom = height - EDGE;
  const title = layoutTitle(model.title, 'bold', TITLE.capTop, height - POSTER_KEEPS);
  const under = model.tileLine === null ? null : lineUnder(model.tileLine, title.foot, 1);
  const room = bottom - (under?.foot ?? title.foot) - PICTURE.over;
  const size = Math.floor(Math.min(PICTURE.size, room));
  const x = CANVAS.width - EDGE - size;
  const y = bottom - size;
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
      {size < PICTURE.min ? null : (
        <PlatePicture
          place={model.place}
          illustrationId={model.illustrationId}
          x={x}
          y={y}
          size={size}
          radius={CANVAS.radius.thumbPanel}
          inset={size * PLATE_INSET}
          colors={colors}
          gradientId={`${id}a`}
        />
      )}
    </>
  );
}

/** The person and how they stand to the office, then the sentence, then what it is about. */
function StatementThumb(props: ThumbProps<SharedStatementModel>): JSX.Element {
  const { model, colors, id, height } = props;
  const bottom = height - EDGE;
  const { person, tile, matter } = model;
  const picture = { x: EDGE, y: EDGE, size: BYLINE.size };
  const besideX = EDGE + BYLINE.size + BYLINE.gap;
  const beside = CANVAS.width - EDGE - besideX;
  const words = { size: CANVAS.type.shared.thumbLine, leading: LINE.leading } as const;
  const name = stackText(
    person.name,
    { ...words, face: 'medium', tone: 'strong' },
    0,
    beside,
    tile.standing === null ? 2 : 1,
  );
  const standing =
    tile.standing === null
      ? null
      : stackText(
          tile.standing,
          { ...words, face: 'regular', tone: 'quiet' },
          name.foot + BYLINE.under,
          beside,
          1,
        );
  const who = [...name.lines, ...(standing?.lines ?? [])];
  const whoAt = picture.y + (picture.size - (standing?.foot ?? name.foot)) / 2;
  const sign = { x: EDGE, y: bottom - BYLINE.sign, size: BYLINE.sign };
  const line =
    tile.line === null
      ? null
      : stackText(tile.line, { ...words, face: 'medium', tone: 'strong' }, 0, beside, 2);
  const lineAt = sign.y + (sign.size - (line?.foot ?? 0)) / 2;
  const from = picture.y + picture.size + SAY_CLEAR;
  const said = layoutTitle(model.title, 'title', 0, sign.y - SAY_CLEAR - from);
  const saidAt = from + (sign.y - SAY_CLEAR - from - said.foot) / 2;
  const ink = { ink: colors.text, secondary: colors.textSecondary };
  return (
    <>
      <WashGround colors={colors} id={`${id}w`} radius={CANVAS.washGlow.behindHead} />
      <RoundPicture
        face={person}
        {...picture}
        colors={colors}
        ground={paintOf(`${id}w`)}
        gradientId={`${id}f`}
      />
      <TextLines lines={movedBy(who, whoAt)} x={besideX} {...ink} />
      <Title title={{ ...said, lines: movedBy(said.lines, saidAt) }} fill={colors.text} />
      <Sign
        sign={matter.sign}
        at={sign}
        colors={colors}
        ground={colors.surface}
        gradientId={`${id}a`}
      />
      <TextLines lines={movedBy(line?.lines ?? [], lineAt)} x={besideX} {...ink} />
    </>
  );
}

/** The person and what it is about side by side, the sentence, and what makes it true at the foot. */
function StatementSquare(props: ThumbProps<SharedStatementModel>): JSX.Element {
  const { model, colors, id, height } = props;
  const { person, tile, matter, figure } = model;
  const size = SQUARE.picture;
  const words: TextLine[] = [];
  let foot = 0;
  // The day of a vote is left to the card; the last day of a sum's reports is not.
  for (const text of [tile.standing, figure ? tile.line : null]) {
    if (text === null) continue;
    const block = stackText(
      text,
      {
        size: fitLines(text, 'medium', CANVAS.type.shared.squareLine, WIDTH, 1),
        face: 'medium',
        tone: 'strong',
        leading: LINE.leading,
      },
      foot === 0 ? 0 : foot + SQUARE.under,
      WIDTH,
      1,
    );
    words.push(...block.lines);
    foot = block.foot;
  }
  const wordsAt = height - EDGE - foot;
  const from = EDGE + size + SQUARE.clear;
  const room = (foot === 0 ? height - EDGE : wordsAt - SQUARE.clear) - from;
  const said = layoutTitle(model.title, 'title', 0, room);
  return (
    <>
      <WashGround colors={colors} id={`${id}w`} radius={CANVAS.washGlow.behindHead} />
      <RoundPicture
        face={person}
        x={EDGE}
        y={EDGE}
        size={size}
        colors={colors}
        ground={paintOf(`${id}w`)}
        gradientId={`${id}f`}
      />
      <Sign
        sign={matter.sign}
        at={{ x: CANVAS.width - EDGE - size, y: EDGE, size }}
        colors={colors}
        ground={colors.surface}
        gradientId={`${id}a`}
      />
      <Title
        title={{ ...said, lines: movedBy(said.lines, from + (room - said.foot) / 2) }}
        fill={colors.text}
      />
      <TextLines
        lines={movedBy(words, wordsAt)}
        x={EDGE}
        ink={colors.textSecondary}
        secondary={colors.textSecondary}
      />
    </>
  );
}

function PersonThumb(props: ThumbProps<SharedPersonModel>): JSX.Element {
  const { model, colors, id, height } = props;
  const size = height < CANVAS.height ? PORTRAIT.square : PORTRAIT.size;
  const title = layoutTitle(model.face.name, 'title', EDGE + size + PORTRAIT.under);
  const step = LINE.leading * CANVAS.type.shared.thumbLine;
  const lines = Math.min(2, Math.floor((height - EDGE - title.foot - LINE.gap) / step));
  const under =
    model.tileLine === null || lines < 1 ? null : lineUnder(model.tileLine, title.foot, lines);
  return (
    <>
      <WashGround colors={colors} id={`${id}w`} radius={CANVAS.washGlow.tile} />
      <RoundPicture
        face={model.face}
        x={EDGE}
        y={EDGE}
        size={size}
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
      <WashGround colors={colors} id={`${id}w`} radius={CANVAS.washGlow.tile} />
      <Title title={layoutTitle(model.title, 'title', TITLE.capTop)} fill={colors.textSecondary} />
    </>
  );
}

function Body(props: ThumbProps<SharedCardModel>): JSX.Element {
  const { model, ...rest } = props;
  switch (model.kind) {
    case 'poster':
      return <PosterThumb model={model} {...rest} />;
    case 'statement':
      return rest.height < CANVAS.height ? (
        <StatementSquare model={model} {...rest} />
      ) : (
        <StatementThumb model={model} {...rest} />
      );
    case 'person':
      return <PersonThumb model={model} {...rest} />;
    case 'quiet':
      return <QuietThumb model={model} {...rest} />;
    default:
      return assertNever(model);
  }
}

/**
 * A shared thing's tile in a grid, `width` wide: 4:5, or a square for a grid of squares. Its cell
 * carries the description.
 */
export const SharedThumbnailCanvas = memo(function SharedThumbnailCanvas(props: {
  model: SharedCardModel;
  colors: CanvasColors;
  width: number;
  square?: boolean;
}): JSX.Element {
  const { model, colors, width, square = false } = props;
  const height = square ? CANVAS.width : CANVAS.height;
  const id = useCanvasId();
  return (
    <SharedRoot width={width} height={height}>
      <Body model={model} colors={colors} id={id} height={height} />
    </SharedRoot>
  );
});
