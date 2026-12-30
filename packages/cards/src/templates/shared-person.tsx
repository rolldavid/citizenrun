import type { JSX } from 'react';
import { OfficeArt } from '../art/office-art.tsx';
import { CANVAS, CAP_HEIGHT, round1 } from '../canvas.ts';
import { artRoles } from '../colors.ts';
import type { CanvasColors } from '../colors.ts';
import { layoutText, measureText } from '../layout-text.ts';
import type { SharedLine, SharedPersonModel, SharedQuietModel } from '../model/shared-card.ts';
import { paintOf } from '../primitives/gradients.tsx';
import { CanvasText } from '../regions/canvas-text.tsx';
import {
  fitLines,
  LabelText,
  layoutFoot,
  layoutLabel,
  LEFT,
  RIGHT,
  RoundPicture,
  stackText,
  TextLines,
  WashGround,
} from './shared-parts.tsx';
import type { TextLine } from './shared-parts.tsx';

// CARD-shared, a person's own card and the card of a thing that is being checked or is gone, on the
// wash. A person's card leads with the picture and the name; the drawing of the office stands at the
// foot where the words leave it room.

const KICKER_BASELINE = 112;
const TITLE = { capTop: 182, bearing: 0.01, leading: 1.04 } as const;
/** The lines under a title: the room over the first and between two, and the line step. */
const LINES = { first: 60, gap: 34, leading: 1.26 } as const;
/** The most lines a strong and a quiet line take. */
const MOST = { strong: 3, quiet: 2 } as const;
/** A quiet card: the smallest step of its sentence, and the room over its subject. */
const QUIET_LEAST = [104, 5] as const;
const BYLINE_ROOM = 110;
/** The room between the subject of a quiet card and its place. */
const UNDER = 26;
/**
 * The office's drawing, whole and inside the margins, at the bottom right: its squares from the
 * largest, the least air every drawing leaves inside its square, and the room to the words.
 */
const ART = {
  steps: [520, 480, 440, 400, 360],
  air: { side: 0.02, top: 0.01, foot: 0.08 },
  clear: 36,
} as const;
/** The round picture of a person's own card, from the largest, and the room under it. */
const PORTRAIT = { y: 160, steps: [460, 380, 300], under: 72 } as const;

/** The most letters of a last line that is not left alone. */
const ORPHAN = 3;

type Title = {
  size: number;
  x: number;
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
    lines: lines.map((line, index) => ({ text: line, baseline: round1(first + index * lineStep) })),
    foot: first + Math.max(0, lines.length - 1) * lineStep,
    cut: cut || !whole,
  };
}

/** The lines under a title. The first, the office, is set larger. */
function layoutLines(
  lines: readonly SharedLine[],
  from: number,
  leads: boolean,
): { lines: TextLine[]; foot: number } {
  const { strong, quiet, second } = CANVAS.type.shared;
  const placed: TextLine[] = [];
  let foot = from;
  lines.forEach((line, index) => {
    const most = line.tone === 'strong' ? MOST.strong : MOST.quiet;
    const size =
      leads && index === 0
        ? fitLines(line.text, 'medium', second, CANVAS.measure, most)
        : line.tone === 'strong'
          ? strong
          : quiet;
    const block = stackText(
      line.text,
      {
        size,
        face: line.tone === 'strong' ? 'medium' : 'regular',
        tone: line.tone,
        leading: LINES.leading,
      },
      foot + (index === 0 ? LINES.first : LINES.gap),
      CANVAS.measure,
      most,
    );
    placed.push(...block.lines);
    foot = block.lines.length === 0 ? foot : block.foot;
  });
  return { lines: placed, foot };
}

type Square = { x: number; y: number; size: number };

/** The square of a drawing that stands on `base` at the right margin. */
function artAt(size: number, base: number): Square {
  return {
    x: RIGHT - size,
    y: round1(base - size * (1 - ART.air.foot)),
    size,
  };
}

/** The left edge of what is drawn inside a drawing's square. */
function inkLeft(art: Square): number {
  return art.x + art.size * ART.air.side;
}

type Measured = {
  text: string;
  size: number;
  face: TextLine['face'];
  baseline: number;
};

/** True when a drawing keeps clear of every line: under it, or right of its end. */
function isClear(art: Square, lines: readonly Measured[]): boolean {
  const top = art.y + art.size * ART.air.top;
  return lines.every(
    ({ text, size, face, baseline }) =>
      baseline + ART.clear <= top ||
      LEFT + measureText(text, { face, size }) + ART.clear <= inkLeft(art),
  );
}

function titleLines(title: Title): Measured[] {
  return title.lines.map((line) => ({ ...line, size: title.size, face: 'title' as const }));
}

function Kicker(props: { label: string; colors: CanvasColors }): JSX.Element | null {
  const { text } = layoutLabel(props.label, CANVAS.measure);
  return text === '' ? null : (
    <LabelText text={text} x={LEFT} baseline={KICKER_BASELINE} fill={props.colors.brandText} />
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
          face="title"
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
      roles={artRoles(colors, colors.tintViolet)}
      gradientId={gradientId}
    />
  );
}

type BodyProps<M> = { model: M; colors: CanvasColors; id: string };

export type SharedPersonLayout = {
  portrait: Square;
  title: Title;
  lines: TextLine[];
  art: Square | null;
  foot: TextLine[];
};

/** The largest name that is whole, and leaves no "III" alone on its last line where it can. */
function layoutName(name: string, capTop: number): Title {
  const titles = CANVAS.type.shared.person.map((step) => layoutTitle(name, step, capTop));
  const whole = titles.filter((each) => !each.cut);
  const best =
    whole.find((each) => Array.from(each.lines.at(-1)?.text ?? '').length > ORPHAN) ??
    whole[0] ??
    titles.at(-1);
  if (best === undefined) throw new RangeError('A name needs at least one step.');
  return best;
}

/** A person's own card: the large picture, the name, what the record says of the office, its drawing. */
export function layoutSharedPerson(model: SharedPersonModel): SharedPersonLayout {
  const foot = layoutFoot(model);
  const tries = PORTRAIT.steps.map((size) => {
    const title = layoutName(model.face.name, PORTRAIT.y + size + PORTRAIT.under);
    const lines = layoutLines(model.lines, title.foot, true);
    return { size, title, lines };
  });
  const best = tries.find(({ lines }) => lines.foot <= foot.base) ?? tries.at(-1);
  if (best === undefined) throw new RangeError('A picture needs at least one step.');
  const { size, title, lines } = best;
  const words = [...titleLines(title), ...lines.lines];
  const art = ART.steps.map((side) => artAt(side, foot.base)).find((each) => isClear(each, words));
  return {
    portrait: { x: LEFT, y: PORTRAIT.y, size },
    title,
    lines: lines.lines,
    art: model.illustrationId === null ? null : (art ?? null),
    foot: foot.lines,
  };
}

export function SharedPersonBody(props: BodyProps<SharedPersonModel>): JSX.Element {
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

/** Whom or what a quiet card was about: the name and the place, standing on `base`. */
function layoutSubject(subject: SharedQuietModel['subject'], base: number): TextLine[] {
  if (subject === null) return [];
  const { byline, quiet } = CANVAS.type.shared;
  const style = { leading: LINES.leading } as const;
  const name = stackText(
    subject.name,
    {
      ...style,
      size: fitLines(subject.name, 'medium', byline, CANVAS.measure, 2),
      face: 'medium',
      tone: 'strong',
    },
    0,
    CANVAS.measure,
    2,
  );
  const place =
    subject.place === null
      ? null
      : stackText(
          subject.place,
          { ...style, size: quiet, face: 'regular', tone: 'quiet' },
          name.foot + UNDER,
          CANVAS.measure,
          1,
        );
  const shift = base - (place?.foot ?? name.foot);
  return [...name.lines, ...(place?.lines ?? [])].map((line) => ({
    ...line,
    baseline: round1(line.baseline + shift),
  }));
}

/** A thing that is being checked or is gone: one sentence that fills the card, and whom or what it was about. */
export function SharedQuietBody(props: BodyProps<SharedQuietModel>): JSX.Element {
  const { model, colors, id } = props;
  const { base } = layoutFoot({ note: null, credits: [] });
  const about = layoutSubject(model.subject, base);
  const steps = CANVAS.type.shared.quietTitle.map((step) => layoutTitle(model.title, step, 0));
  const said = steps.find((each) => !each.cut) ?? layoutTitle(model.title, QUIET_LEAST, 0);
  const under = layoutLines([{ text: model.more, tone: 'quiet' }], said.foot, false);
  // The two stand together in the middle of the room between the first line and the last ones.
  const end = (about[0]?.baseline ?? base) - BYLINE_ROOM;
  const shift = TITLE.capTop + (end - TITLE.capTop - under.foot) / 2;
  const moved = <L extends { baseline: number }>(lines: readonly L[]): L[] =>
    lines.map((line) => ({ ...line, baseline: round1(line.baseline + shift) }));
  const ink = { ink: colors.text, secondary: colors.textSecondary };
  return (
    <>
      <WashGround colors={colors} id={`${id}w`} />
      <Kicker label={model.kicker} colors={colors} />
      <TitleLines title={{ ...said, lines: moved(said.lines) }} fill={colors.text} />
      <TextLines lines={moved(under.lines)} {...ink} />
      <TextLines lines={about} {...ink} />
    </>
  );
}
