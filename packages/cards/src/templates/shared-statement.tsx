import type { JSX } from 'react';
import { Rect } from '@citizenrun/cards/primitives';
import { OfficeArt } from '../art/office-art.tsx';
import { CANVAS, CAP_HEIGHT, round1 } from '../canvas.ts';
import { artRoles } from '../colors.ts';
import type { CanvasColors } from '../colors.ts';
import { fitWrapped, layoutText, measureText } from '../layout-text.ts';
import type { SharedSign, SharedStatementModel } from '../model/shared-card.ts';
import { LinearGradientDef, paintOf, twoStops } from '../primitives/gradients.tsx';
import { CanvasText } from '../regions/canvas-text.tsx';
import { IssueTile } from '../regions/kicker.tsx';
import {
  fitLines,
  layoutFoot,
  LEFT,
  RIGHT,
  RoundPicture,
  stackText,
  TextLines,
  WashGround,
} from './shared-parts.tsx';
import type { TextLine } from './shared-parts.tsx';

// CARD-shared, the statement: a vote or money raised, on the wash. The person leads as on a post,
// with a round picture, the name and how they stand to the office. The one sentence fills the middle
// as large as its room lets it. The plate at the foot holds what it is about: the issue's tile or a
// building, the words of the record and, for money, a bar. The person and the plate keep their size
// whatever the sentence needs.

/** The head: the picture, the gap to the words, the room between two texts, the line step, and the width that keeps a number with its word. */
const HEAD = {
  top: 66,
  picture: 232,
  gap: 40,
  under: 26,
  leading: 1.14,
  narrower: 0.82,
} as const;
/** The most lines the office takes, and the height past which the place is left out. */
const OFFICE = { lines: 3, tallest: 290 } as const;
/**
 * The plate: its corner, the room round what it holds, the side of its sign, the gap to the words,
 * the room between two texts and the line step.
 */
const PLATE = { radius: 72, padding: 44, sign: 208, gap: 40, under: 24, leading: 1.18 } as const;
/** The drawing of a building on its tile: the tile's corner and the room round the drawing. */
const BUILDING = { radius: 0.3, inset: 0.11 } as const;
/** The bar of a share: its height and the room under it. */
const BAR = { height: 36, under: 38 } as const;
/** The most lines of a plate's strong and quiet texts, from the most room to the least. */
const PLATE_LINES = [
  { strong: 3, quiet: 3 },
  { strong: 2, quiet: 2 },
  { strong: 2, quiet: 1 },
] as const;
/** The sentence: the least room over and under it, its line step, how far it moves left, and the letters of a last line that is not left alone. */
const SAY = { clear: 48, leading: 1.02, bearing: 0.01, orphan: 3 } as const;

type Square = { x: number; y: number; size: number };
type Block = { lines: TextLine[]; foot: number; cut: boolean };

function movedBy(lines: readonly TextLine[], shift: number): TextLine[] {
  return lines.map((line) => ({ ...line, baseline: round1(line.baseline + shift) }));
}

/** Whether a line after the first starts with a number. */
function parts(block: Block): boolean {
  return block.lines.slice(1).some((line) => /^\d/u.test(line.text));
}

type Head = { picture: Square; x: number; lines: TextLine[]; foot: number; cut: boolean };

/** The person: the name whole, then the office, then its place, which goes first where room is short. */
function layoutHead(person: SharedStatementModel['person']): Head {
  const x = LEFT + HEAD.picture + HEAD.gap;
  const width = RIGHT - x;
  const { head, quiet } = CANVAS.type.shared;
  const { size, lines: named, cut } = fitWrapped(person.name, 'title', head, width);
  const step = Math.round(size * HEAD.leading);
  const name = named.map((text, index) => ({
    text,
    baseline: CAP_HEIGHT * size + index * step,
    size,
    face: 'title' as const,
    tone: 'strong' as const,
  }));
  const under = (text: string, from: number, most: number): Block => {
    const laid = (within: number): Block =>
      stackText(
        text,
        { size: quiet, face: 'regular', tone: 'quiet', leading: HEAD.leading },
        from + HEAD.under,
        within,
        most,
      );
    const whole = laid(width);
    // A number stays with its word: "District 12" is not parted over two lines where that costs none.
    const kept = laid(width * HEAD.narrower);
    return parts(whole) && !parts(kept) && kept.lines.length === whole.lines.length && !kept.cut
      ? kept
      : whole;
  };
  const nameFoot = name.at(-1)?.baseline ?? 0;
  const office = person.office === null ? null : under(person.office, nameFoot, OFFICE.lines);
  const place =
    person.place === null || office === null || office.cut
      ? null
      : under(person.place, office.foot, 1);
  const shown = place !== null && !place.cut && place.foot <= OFFICE.tallest ? place : null;
  const height = shown?.foot ?? office?.foot ?? nameFoot;
  const tall = Math.max(HEAD.picture, height);
  return {
    picture: { x: LEFT, y: HEAD.top, size: HEAD.picture },
    x,
    lines: movedBy(
      [...name, ...(office?.lines ?? []), ...(shown?.lines ?? [])],
      HEAD.top + (tall - height) / 2,
    ),
    foot: HEAD.top + tall,
    cut,
  };
}

type Plate = {
  box: { y: number; height: number };
  sign: Square;
  x: number;
  width: number;
  bar: { y: number; share: number } | null;
  lines: TextLine[];
  cut: boolean;
};

/** The plate standing on `base`, with its texts at the most lines `most` gives them. */
function layoutPlate(
  { share, lines: texts }: Pick<SharedStatementModel['matter'], 'share' | 'lines'>,
  base: number,
  most: { strong: number; quiet: number },
): Plate {
  const x = LEFT + PLATE.padding + PLATE.sign + PLATE.gap;
  const width = RIGHT - PLATE.padding - x;
  const { plate, strong, quiet } = CANVAS.type.shared;
  const lines: TextLine[] = [];
  let foot = share === null ? 0 : BAR.height + BAR.under;
  let cut = false;
  texts.forEach((line, index) => {
    const isStrong = line.tone === 'strong';
    const size = !isStrong
      ? quiet
      : index === 0
        ? fitLines(line.text, 'medium', plate, width, 2)
        : Math.min(strong, quiet);
    const block = stackText(
      line.text,
      { size, face: isStrong ? 'medium' : 'regular', tone: line.tone, leading: PLATE.leading },
      index === 0 ? foot : foot + PLATE.under,
      width,
      isStrong ? most.strong : most.quiet,
    );
    lines.push(...block.lines);
    foot = block.lines.length === 0 ? foot : block.foot;
    cut ||= block.cut;
  });
  const height = Math.max(PLATE.sign, foot) + 2 * PLATE.padding;
  const y = base - height;
  const top = y + (height - foot) / 2;
  return {
    box: { y: round1(y), height: round1(height) },
    sign: {
      x: LEFT + PLATE.padding,
      y: round1(y + (height - PLATE.sign) / 2),
      size: PLATE.sign,
    },
    x,
    width,
    bar: share === null ? null : { y: round1(top), share },
    lines: movedBy(lines, top),
    cut,
  };
}

type Said = { size: number; x: number; lines: { text: string; baseline: number }[]; cut: boolean };

/** The sentence in the middle of its room, at the largest step that is whole and leaves no short word alone. */
function layoutSaid(model: SharedStatementModel, from: number, to: number): Said {
  const room = to - from;
  const { statement, amount } = CANVAS.type.shared;
  const steps: readonly (readonly [number, number])[] = model.figure ? amount : statement;
  const tries = steps.map(([size, most]) => {
    const style = { face: 'title', size } as const;
    const laid = layoutText(model.title, style, CANVAS.measure, most);
    const step = Math.round(size * SAY.leading);
    const height = CAP_HEIGHT * size + Math.max(0, laid.lines.length - 1) * step;
    const whole =
      !laid.cut && laid.lines.every((line) => measureText(line, style) <= CANVAS.measure);
    const tidy = Array.from(laid.lines.at(-1) ?? '').length > SAY.orphan;
    return { size, step, height, lines: laid.lines, whole, tidy, fits: height <= room };
  });
  const best =
    tries.find((each) => each.whole && each.fits && each.tidy) ??
    tries.find((each) => each.whole && each.fits) ??
    tries.at(-1);
  if (best === undefined) throw new RangeError('A statement needs at least one step.');
  const { size, step, height, lines, whole } = best;
  const first = from + (room - height) / 2 + CAP_HEIGHT * size;
  return {
    size,
    x: LEFT - SAY.bearing * size,
    lines: lines.map((text, index) => ({ text, baseline: round1(first + index * step) })),
    cut: !whole || !best.fits,
  };
}

export type SharedStatementLayout = {
  head: Head;
  said: Said;
  plate: Plate;
  foot: TextLine[];
};

/** Where every part of a statement stands. */
export function layoutSharedStatement(model: SharedStatementModel): SharedStatementLayout {
  const foot = layoutFoot(model);
  const head = layoutHead(model.person);
  const { matter } = model;
  const { statement, amount } = CANVAS.type.shared;
  // The least height the sentence needs: two lines of a sum's one size, or a vote's in its smaller ones.
  const least = (model.figure ? amount[0] : statement[4])[0] * (1 + SAY.leading);
  const tallest = foot.base - head.foot - 2 * SAY.clear - least;
  const fewer = { ...matter, lines: matter.lines.filter((line) => line.spare !== true) };
  const plates = [matter, fewer].flatMap((shown) =>
    PLATE_LINES.map((most) => layoutPlate(shown, foot.base, most)),
  );
  const plate =
    plates.find((each) => !each.cut && each.box.height <= tallest) ??
    plates.filter((each) => each.box.height <= tallest).at(-1) ??
    plates.at(-1);
  if (plate === undefined) throw new RangeError('A plate needs at least one count of lines.');
  const said = layoutSaid(model, head.foot + SAY.clear, plate.box.y - SAY.clear);
  return { head, said, plate, foot: foot.lines };
}

/** The issue's tile, or a building on a tile of `ground`. */
export function Sign(props: {
  sign: SharedSign;
  at: Square;
  colors: CanvasColors;
  ground: string;
  gradientId: string;
}): JSX.Element | null {
  const { sign, at, colors, ground, gradientId } = props;
  if (sign.kind === 'issue') {
    const issue = colors.issue[sign.id];
    return issue === undefined ? null : (
      <IssueTile id={sign.id} {...at} tint={issue.tint} color={issue.color} />
    );
  }
  const inset = at.size * BUILDING.inset;
  return (
    <>
      <Rect
        x={at.x}
        y={at.y}
        width={at.size}
        height={at.size}
        fill={ground}
        rx={Math.round(at.size * BUILDING.radius)}
      />
      <OfficeArt
        id={sign.illustrationId}
        x={at.x + inset}
        y={at.y + inset}
        size={at.size - 2 * inset}
        roles={artRoles(colors, ground)}
        gradientId={gradientId}
      />
    </>
  );
}

/** A share of a whole as a bar: filled from the left as far as the share. */
function ShareBar(props: {
  x: number;
  y: number;
  width: number;
  share: number;
  colors: CanvasColors;
  gradientId: string;
}): JSX.Element {
  const { x, y, width, share, colors, gradientId } = props;
  const { height } = BAR;
  // A share over nothing is always seen: never narrower than the bar is tall.
  const filled = share <= 0 ? 0 : Math.max(height, round1(width * Math.min(1, share)));
  return (
    <>
      <LinearGradientDef
        id={gradientId}
        line={{ x1: x, y1: y, x2: x + width, y2: y }}
        stops={twoStops(colors.artStart, colors.artEnd)}
      />
      <Rect x={x} y={y} width={width} height={height} fill={colors.track} rx={height / 2} />
      {filled === 0 ? null : (
        <Rect
          x={x}
          y={y}
          width={filled}
          height={height}
          fill={paintOf(gradientId)}
          rx={height / 2}
        />
      )}
    </>
  );
}

export function SharedStatementBody(props: {
  model: SharedStatementModel;
  colors: CanvasColors;
  id: string;
}): JSX.Element {
  const { model, colors, id } = props;
  const { head, said, plate, foot } = layoutSharedStatement(model);
  const ink = { ink: colors.text, secondary: colors.textSecondary };
  const ground = `${id}w`;
  return (
    <>
      <WashGround colors={colors} id={ground} radius={CANVAS.washGlow.behindHead} />
      <RoundPicture
        face={model.person}
        {...head.picture}
        colors={colors}
        ground={paintOf(ground)}
        gradientId={`${id}f`}
      />
      <TextLines lines={head.lines} x={head.x} {...ink} />
      {said.lines.map((line) => (
        <CanvasText
          key={String(line.baseline)}
          x={said.x}
          y={line.baseline}
          face="title"
          size={said.size}
          tracking={CANVAS.track.headline}
          fill={colors.text}
        >
          {line.text}
        </CanvasText>
      ))}
      <Rect
        x={LEFT}
        y={plate.box.y}
        width={CANVAS.measure}
        height={plate.box.height}
        fill={colors.surface}
        rx={PLATE.radius}
      />
      <Sign
        sign={model.matter.sign}
        at={plate.sign}
        colors={colors}
        ground={colors.tintBlue}
        gradientId={`${id}a`}
      />
      {plate.bar === null ? null : (
        <ShareBar
          x={plate.x}
          width={plate.width}
          {...plate.bar}
          colors={colors}
          gradientId={`${id}b`}
        />
      )}
      <TextLines lines={plate.lines} x={plate.x} {...ink} />
      <TextLines lines={foot} {...ink} />
    </>
  );
}
