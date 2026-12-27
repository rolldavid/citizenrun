import type { JSX } from 'react';
import { OfficeArt } from '../art/office-art.tsx';
import { CANVAS, CAP_HEIGHT, round1 } from '../canvas.ts';
import { artRoles } from '../colors.ts';
import type { CanvasColors } from '../colors.ts';
import { fitNumber, layoutText, measureText } from '../layout-text.ts';
import type {
  SharedLine,
  SharedPersonModel,
  SharedQuietModel,
  SharedStatementModel,
} from '../model/shared-card.ts';
import { paintOf } from '../primitives/gradients.tsx';
import { CanvasText } from '../regions/canvas-text.tsx';
import { fitCapitals } from '../regions/kicker.tsx';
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

// CARD-shared, the statement: a person, a vote or money raised, on the wash. A vote and a sum say
// what the record says in the largest type, with the person under it as one signs a letter: a small
// round picture, the name and the office. A person's own card leads with the picture and the name.

const KICKER_BASELINE = 108;
const TITLE = { capTop: 182, bearing: 0.01, leading: 1.04 } as const;
const FIGURE_BEARING = 0.02;
/** The lines under a title: the room over the first and between two, and the line step. */
const LINES = { first: 60, gap: 34, leading: 1.26 } as const;
/** The most lines a strong and a quiet line take, from the most room to the least. */
const LINE_COUNTS = [
  { strong: 4, quiet: 3 },
  { strong: 3, quiet: 2 },
  { strong: 2, quiet: 1 },
] as const;
/** The round picture beside a name, the gap between them, and the room between and over the words. */
const BYLINE = { picture: 148, gap: 34, leading: 1.16, under: 22, over: 52 } as const;
/** The office's drawing, over a byline or at the foot of a person's own card, and the room round it. */
const ART = { max: 440, min: 220, over: 40, under: 28 } as const;
/** The round picture of a person's own card, and the room under it. */
const PORTRAIT = { y: 176, size: 260, under: 64 } as const;

/** The most letters of a last line that is not left alone. */
const ORPHAN = 3;

type Title = {
  size: number;
  x: number;
  face: 'title' | 'bold';
  lines: { text: string; baseline: number }[];
  foot: number;
  cut: boolean;
};

function layoutTitle(text: string, step: readonly [number, number], capTop: number): Title {
  const [size, maxLines] = step;
  const { lines, cut } = layoutText(text, { face: 'title', size }, CANVAS.measure, maxLines);
  const whole = lines.every((line) => measureText(line, { face: 'title', size }) <= CANVAS.measure);
  const first = capTop + CAP_HEIGHT * size;
  const lineStep = Math.round(size * TITLE.leading);
  return {
    size,
    x: LEFT - TITLE.bearing * size,
    face: 'title',
    lines: lines.map((line, index) => ({ text: line, baseline: round1(first + index * lineStep) })),
    foot: first + Math.max(0, lines.length - 1) * lineStep,
    cut: cut || !whole,
  };
}

function layoutFigure(text: string): Title {
  const size = fitNumber(text, CANVAS.measure, CANVAS.type.shared.figure);
  const baseline = round1(TITLE.capTop + CAP_HEIGHT * size);
  return {
    size,
    x: LEFT - FIGURE_BEARING * size,
    face: 'bold',
    lines: [{ text, baseline }],
    foot: baseline,
    cut: false,
  };
}

/** The lines under a title. The first line under a figure belongs to it and is set larger. */
function layoutLines(
  lines: readonly SharedLine[],
  from: number,
  figure: boolean,
  counts: { strong: number; quiet: number },
): { lines: TextLine[]; foot: number; cut: boolean } {
  const { strong, quiet, second } = CANVAS.type.shared;
  const sizeOf = (line: SharedLine, lead: boolean): number =>
    lead
      ? fitLines(line.text, 'medium', second, CANVAS.measure, counts.strong)
      : line.tone === 'strong'
        ? strong
        : quiet;
  const placed: TextLine[] = [];
  let foot = from;
  let cut = false;
  lines.forEach((line, index) => {
    const lead = figure && index === 0;
    const block = stackText(
      line.text,
      {
        size: sizeOf(line, lead),
        face: line.tone === 'strong' ? 'medium' : 'regular',
        tone: line.tone,
        leading: LINES.leading,
      },
      foot + (index === 0 ? LINES.first : LINES.gap),
      CANVAS.measure,
      line.tone === 'strong' ? counts.strong : counts.quiet,
    );
    placed.push(...block.lines);
    foot = block.lines.length === 0 ? foot : block.foot;
    cut ||= block.cut;
  });
  return { lines: placed, foot, cut };
}

type Square = { x: number; y: number; size: number };

type Byline = { picture: Square; x: number; lines: TextLine[]; top: number };

/** The person under a statement, standing on `base`: the picture, and the words centred beside it. */
function layoutByline(person: SharedStatementModel['person'], base: number): Byline {
  const x = LEFT + BYLINE.picture + BYLINE.gap;
  const column = RIGHT - x;
  const { byline, quiet } = CANVAS.type.shared;
  const name = stackText(
    person.name,
    {
      size: fitLines(person.name, 'medium', byline, column, 2),
      face: 'medium',
      tone: 'strong',
      leading: BYLINE.leading,
    },
    0,
    column,
    2,
  );
  let foot = name.foot;
  const lines = [...name.lines];
  for (const text of [person.office, person.place]) {
    if (text === null) continue;
    const block = stackText(
      text,
      { size: quiet, face: 'regular', tone: 'quiet', leading: BYLINE.leading },
      foot + BYLINE.under,
      column,
      1,
    );
    lines.push(...block.lines);
    foot = block.foot;
  }
  const height = Math.max(BYLINE.picture, foot);
  const top = base - height;
  const shift = top + (height - foot) / 2;
  return {
    picture: { x: LEFT, y: round1(top + (height - BYLINE.picture) / 2), size: BYLINE.picture },
    x,
    lines: lines.map((line) => ({ ...line, baseline: round1(line.baseline + shift) })),
    top,
  };
}

export type SharedStatementLayout = {
  title: Title;
  lines: TextLine[];
  byline: Byline;
  art: Square | null;
  foot: TextLine[];
  cut: boolean;
};

/** Every line of a statement: the largest title that leaves the person and the source their room. */
export function layoutSharedStatement(model: SharedStatementModel): SharedStatementLayout {
  const foot = layoutFoot(model);
  const byline = layoutByline(model.person, foot.base);
  const room = byline.top - BYLINE.over;
  const titles = model.figure
    ? [layoutFigure(model.title)]
    : CANVAS.type.shared.statement.map((step) => layoutTitle(model.title, step, TITLE.capTop));
  const tries = LINE_COUNTS.flatMap((counts) =>
    titles.map((title) => {
      const lines = layoutLines(model.lines, title.foot, model.figure, counts);
      return { title, ...lines, fits: !title.cut && lines.foot <= room };
    }),
  );
  const best =
    tries.find((each) => each.fits && !each.cut) ?? tries.find((each) => each.fits) ?? tries.at(-1);
  if (best === undefined) throw new RangeError('A statement needs at least one title step.');
  return {
    title: best.title,
    lines: best.lines,
    byline,
    art: model.illustrationId === null ? null : layoutArt(best.foot, byline.top - ART.under),
    foot: foot.lines,
    cut: best.cut || best.title.cut || best.foot > room,
  };
}

/** The drawing's square between the words over it and its base, at the right; null for too little room. */
function layoutArt(wordsFoot: number, base: number): Square | null {
  const size = Math.min(ART.max, Math.floor(base - wordsFoot - ART.over));
  return size < ART.min ? null : { x: RIGHT - size, y: round1(base - size), size };
}

function Kicker(props: { label: string; colors: CanvasColors }): JSX.Element | null {
  const { text } = fitCapitals(props.label, CANVAS.measure);
  return text === '' ? null : (
    <CanvasText
      x={LEFT}
      y={KICKER_BASELINE}
      face="label"
      size={CANVAS.type.small}
      tracking={CANVAS.track.caps}
      fill={props.colors.brandText}
    >
      {text}
    </CanvasText>
  );
}

function TitleLines(props: { title: Title; fill: string }): JSX.Element {
  const { title, fill } = props;
  return (
    <>
      {title.lines.map((line) => (
        <CanvasText
          key={String(line.baseline)}
          x={title.x}
          y={line.baseline}
          face={title.face}
          size={title.size}
          tracking={title.face === 'bold' ? CANVAS.track.number : CANVAS.track.headline}
          fill={fill}
        >
          {line.text}
        </CanvasText>
      ))}
    </>
  );
}

function Drawing(props: {
  id: string | null;
  at: Square | null;
  colors: CanvasColors;
  gradientId: string;
}): JSX.Element | null {
  const { id, at, colors, gradientId } = props;
  return id === null || at === null ? null : (
    <OfficeArt
      id={id}
      x={at.x}
      y={at.y}
      size={at.size}
      roles={artRoles(colors)}
      gradientId={gradientId}
    />
  );
}

export type StatementBodyProps<M> = { model: M; colors: CanvasColors; id: string };

export function SharedStatementBody(props: StatementBodyProps<SharedStatementModel>): JSX.Element {
  const { model, colors, id } = props;
  const { title, lines, byline, art, foot } = layoutSharedStatement(model);
  const ink = { ink: colors.text, secondary: colors.textSecondary };
  const ground = `${id}w`;
  return (
    <>
      <WashGround colors={colors} id={ground} />
      <Kicker label={model.kicker} colors={colors} />
      <TitleLines title={title} fill={colors.text} />
      <TextLines lines={lines} {...ink} />
      <Drawing id={model.illustrationId} at={art} colors={colors} gradientId={`${id}a`} />
      <RoundPicture
        face={model.person}
        {...byline.picture}
        colors={colors}
        ground={paintOf(ground)}
        gradientId={`${id}f`}
      />
      <TextLines lines={byline.lines} x={byline.x} {...ink} />
      <TextLines lines={foot} {...ink} />
    </>
  );
}

export type SharedPersonLayout = {
  portrait: Square;
  title: Title;
  lines: TextLine[];
  art: Square | null;
  foot: TextLine[];
};

/** A person's own card: the picture, the name, what the record says of the office, and its drawing. */
export function layoutSharedPerson(model: SharedPersonModel): SharedPersonLayout {
  const foot = layoutFoot(model);
  const portrait = { x: LEFT, y: PORTRAIT.y, size: PORTRAIT.size };
  const capTop = PORTRAIT.y + PORTRAIT.size + PORTRAIT.under;
  const titles = CANVAS.type.shared.person.map((step) =>
    layoutTitle(model.face.name, step, capTop),
  );
  // A last line of two or three letters ("III") does not stand alone where a smaller size joins it.
  const whole = titles.filter((each) => !each.cut);
  const title =
    whole.find((each) => Array.from(each.lines.at(-1)?.text ?? '').length > ORPHAN) ??
    whole[0] ??
    titles.at(-1);
  if (title === undefined) throw new RangeError('A name needs at least one step.');
  const lines = layoutLines(model.lines, title.foot, true, LINE_COUNTS[1]);
  return {
    portrait,
    title,
    lines: lines.lines,
    art: model.illustrationId === null ? null : layoutArt(lines.foot, foot.base),
    foot: foot.lines,
  };
}

export function SharedPersonBody(props: StatementBodyProps<SharedPersonModel>): JSX.Element {
  const { model, colors, id } = props;
  const { portrait, title, lines, art, foot } = layoutSharedPerson(model);
  const ink = { ink: colors.text, secondary: colors.textSecondary };
  const ground = `${id}w`;
  return (
    <>
      <WashGround colors={colors} id={ground} />
      <Kicker label={model.kicker} colors={colors} />
      <RoundPicture
        face={model.face}
        {...portrait}
        colors={colors}
        ground={paintOf(ground)}
        gradientId={`${id}f`}
      />
      <TitleLines title={title} fill={colors.text} />
      <TextLines lines={lines} {...ink} />
      <Drawing id={model.illustrationId} at={art} colors={colors} gradientId={`${id}a`} />
      <TextLines lines={foot} {...ink} />
    </>
  );
}

/** A thing that is being checked or is gone: one sentence, and whom or what it was about. */
export function SharedQuietBody(props: StatementBodyProps<SharedQuietModel>): JSX.Element {
  const { model, colors, id } = props;
  const title = layoutTitle(model.title, CANVAS.type.shared.statement[2], TITLE.capTop);
  const more = layoutLines(
    [{ text: model.more, tone: 'quiet' }],
    title.foot,
    false,
    LINE_COUNTS[0],
  );
  const { subject } = model;
  const { base } = layoutFoot({ note: null, sources: [] });
  const about =
    subject === null
      ? []
      : layoutByline(
          { name: subject.name, office: subject.place, place: null, initials: '', photoHref: null },
          base,
        ).lines;
  const ink = { ink: colors.text, secondary: colors.textSecondary };
  return (
    <>
      <WashGround colors={colors} id={`${id}w`} />
      <Kicker label={model.kicker} colors={colors} />
      <TitleLines title={title} fill={colors.text} />
      <TextLines lines={more.lines} {...ink} />
      <TextLines lines={about} {...ink} />
    </>
  );
}
