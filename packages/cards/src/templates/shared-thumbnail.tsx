import { memo } from 'react';
import type { JSX } from 'react';
import { assertNever } from '@citizenrun/shared';
import { CANVAS, CAP_HEIGHT, round1 } from '../canvas.ts';
import type { CanvasColors } from '../colors.ts';
import { fitWrapped, measureText } from '../layout-text.ts';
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
// thing, its picture and at most one line more, and nothing smaller than a cell can show. A square is
// the smallest of all: what has no room in it at a size that can be read is left out.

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
const PORTRAIT = { size: 520, under: 84 } as const;
/** The same in a square, smaller, so the line that says how the person stands has its room. */
const SQUARE_PORTRAIT = { size: 254, under: 60, keeps: 250 } as const;
/**
 * A square, which a phone draws three of beside each other. A statement has the picture and the sign
 * at its two upper corners, the name under them, the room round the sentence, and what makes it true
 * at the foot. The initials in a picture are as large as the least words. `keeps` is what a poster
 * leaves free under its title.
 */
const SQUARE = { picture: 254, name: 36, clear: 72, under: 40, keeps: 540 } as const;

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
  least = 0,
): Placed {
  const steps = CANVAS.type.shared.thumbTitle
    .filter(([size]) => size >= least)
    .map(([size, most]): readonly [number, number] => {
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
  size: number,
): { lines: TextLine[]; foot: number } {
  return stackText(
    text,
    { size, face: 'medium', tone: 'strong', leading: LINE.leading },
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

/** The least a cell sets its words at: a square is drawn much smaller than a 4:5 cell. */
function leastOf(height: number): number {
  return height < CANVAS.height ? CANVAS.type.shared.squareLeast : CANVAS.type.shared.thumbLine;
}

function movedBy<L extends { baseline: number }>(lines: readonly L[], shift: number): L[] {
  return lines.map((each) => ({ ...each, baseline: round1(each.baseline + shift) }));
}

function PosterThumb(props: ThumbProps<SharedPosterModel>): JSX.Element {
  const { model, colors, id, height } = props;
  const bottom = height - EDGE;
  const least = leastOf(height);
  const square = height < CANVAS.height;
  const title = layoutTitle(
    model.title,
    'bold',
    TITLE.capTop,
    height - (square ? SQUARE.keeps : POSTER_KEEPS),
    least,
  );
  const under =
    model.tileLine === null ? null : lineUnder(model.tileLine, title.foot, square ? 2 : 1, least);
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
          2,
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

/** What ends a name and is no surname. */
const NAME_END = /^(?:jr|sr|i{1,3}|iv|v)\.?$/iu;

/** A name, then shorter forms of it: its first letter and the surname, and the surname alone. */
function nameForms(name: string): string[] {
  const words = name.split(' ');
  const end = NAME_END.test(words.at(-1) ?? '') ? words.length - 2 : words.length - 1;
  const surname = words[end];
  const initial = Array.from(words[0] ?? '')[0];
  return surname === undefined || initial === undefined || end < 1
    ? [name]
    : [name, `${initial}. ${surname}`, surname];
}

/** The longest form of a name that is whole on one line of a square; the shortest where none is. */
function squareName(name: string): string {
  const style = { face: 'medium', size: CANVAS.type.shared.squareLeast } as const;
  const forms = nameForms(name);
  return forms.find((form) => measureText(form, style) <= WIDTH) ?? forms.at(-1) ?? name;
}

/** A line of a square, over two at the most. An office too long for them loses its district. */
function squareLine(text: string, capTop: number, maxLines: number): ReturnType<typeof stackText> {
  const set = (words: string): ReturnType<typeof stackText> =>
    stackText(
      words,
      {
        size: fitLines(words, 'medium', CANVAS.type.shared.squareLine, WIDTH, 1),
        face: 'medium',
        tone: 'strong',
        leading: LINE.leading,
      },
      capTop,
      WIDTH,
      maxLines,
    );
  const whole = set(text);
  const comma = text.lastIndexOf(',');
  return whole.cut && comma > 0 ? set(text.slice(0, comma)) : whole;
}

/**
 * The person and what it is about side by side, whose it is, the sentence, and what makes it true at
 * the foot: the campaign or the standing, and the last day of a sum's reports.
 */
function StatementSquare(props: ThumbProps<SharedStatementModel>): JSX.Element {
  const { model, colors, id, height } = props;
  const { person, tile, matter } = model;
  const size = SQUARE.picture;
  const least = CANVAS.type.shared.squareLeast;
  const name = squareLine(squareName(person.name), EDGE + size + SQUARE.name, 1);
  const words: TextLine[] = [];
  let foot = 0;
  for (const text of [tile.standing, tile.squareLine]) {
    if (text === null) continue;
    const block = squareLine(text, foot === 0 ? 0 : foot + SQUARE.under, 2);
    words.push(...block.lines);
    foot = block.foot;
  }
  const wordsAt = height - EDGE - foot;
  const from = name.foot + SQUARE.clear;
  const room = (foot === 0 ? height - EDGE : wordsAt - SQUARE.clear) - from;
  const said = layoutTitle(model.title, 'title', 0, room, least);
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
      <TextLines
        lines={name.lines}
        x={EDGE}
        ink={colors.textSecondary}
        secondary={colors.textSecondary}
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
  const square = height < CANVAS.height;
  const { size, under: gap } = square ? SQUARE_PORTRAIT : PORTRAIT;
  const least = leastOf(height);
  const top = EDGE + size + gap;
  const room = square ? height - EDGE - SQUARE_PORTRAIT.keeps - top : CANVAS.height;
  const title = layoutTitle(model.face.name, 'title', top, room, least);
  const step = LINE.leading * least;
  const line = square ? model.squareLine : model.tileLine;
  const lines = Math.min(2, Math.floor((height - EDGE - title.foot - LINE.gap) / step));
  const under =
    line === null || lines < 1
      ? null
      : square
        ? squareLine(line, title.foot + LINE.gap, lines)
        : lineUnder(line, title.foot, lines, least);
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
  const { model, colors, id, height } = props;
  const room = height - TITLE.capTop - EDGE;
  const title = layoutTitle(model.title, 'title', TITLE.capTop, room, leastOf(height));
  return (
    <>
      <WashGround colors={colors} id={`${id}w`} radius={CANVAS.washGlow.tile} />
      <Title title={title} fill={colors.textSecondary} />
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
