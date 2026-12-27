import type { JSX } from 'react';
import { Rect } from '@citizenrun/cards/primitives';
import { OfficeArt } from '../art/office-art.tsx';
import { CANVAS, CAP_HEIGHT, round1 } from '../canvas.ts';
import type { CanvasColors } from '../colors.ts';
import { fitWrapped } from '../layout-text.ts';
import type { SharedPosterModel } from '../model/shared-card.ts';
import { PosterGround } from '../primitives/poster-ground.tsx';
import { CanvasText } from '../regions/canvas-text.tsx';
import { layoutKicker } from '../regions/kicker.tsx';
import { plateRoles } from './poster.tsx';
import { fitLines, layoutFoot, LEFT, RIGHT, stackText, TextLines } from './shared-parts.tsx';
import type { TextLine } from './shared-parts.tsx';

// CARD-shared, the poster: an office, an open seat or a result, the same in both themes. The title
// stands largest under the kicker's pill; the office's drawing on its white plate stands at
// the right of the foot, and what else is known beside it.

/** The title's cap top, the share of its size it moves left, and its line step as a share of its size. */
const TITLE = { capTop: 190, bearing: 0.02, leading: 0.98 } as const;
/** The line under the title: the room over its cap top and its line step. */
const SECOND = { gap: 52, leading: 1.2, lines: 2 } as const;
/** The room over the quiet line under that. */
const THIRD_GAP = 36;
/**
 * The picture's square: its sides from the largest, the largest where no words stand beside it, the
 * room over it, and the gap to the words.
 */
const PICTURE = { steps: [500, 440, 380, 320, 260], alone: 640, over: 56, gap: 44 } as const;
/** The room round a drawing on its plate, as a share of the plate. */
const PLATE_INSET = 0.09;
/** The words beside the picture: the line step, the room between two, the most lines each takes, and the room under the last. */
const WORDS = { leading: 1.18, gap: 26, lead: 3, more: 2, under: 14 } as const;

export type SharedPosterLayout = {
  title: { size: number; x: number; lines: { text: string; baseline: number }[]; cut: boolean };
  second: TextLine[];
  picture: { x: number; y: number; size: number };
  words: TextLine[];
  foot: TextLine[];
};

/** The words beside the picture, standing on `base`: where the first starts, and whether one is cut. */
function layoutWords(
  model: SharedPosterModel,
  width: number,
  base: number,
): { lines: TextLine[]; top: number; cut: boolean } {
  const { lead: leadSizes, quiet } = CANVAS.type.shared;
  const blocks = model.lines.map((line, index) => {
    const lead = index === 0;
    const face = lead ? ('medium' as const) : ('regular' as const);
    const size = lead ? fitLines(line.text, 'medium', leadSizes, width, WORDS.lead) : quiet;
    return stackText(
      line.text,
      { size, face, tone: line.tone, leading: WORDS.leading },
      0,
      width,
      lead ? WORDS.lead : WORDS.more,
    );
  });
  let foot = base;
  const placed: TextLine[] = [];
  for (const block of [...blocks].reverse()) {
    const shift = foot - block.foot;
    placed.unshift(
      ...block.lines.map((line) => ({ ...line, baseline: round1(line.baseline + shift) })),
    );
    foot -= block.foot + WORDS.gap;
  }
  return { lines: placed, top: foot, cut: blocks.some((block) => block.cut) };
}

/** Every line of a poster and the square of its picture: the largest that leaves the words whole. */
export function layoutSharedPoster(model: SharedPosterModel): SharedPosterLayout {
  const foot = layoutFoot(model);
  const title = fitWrapped(model.title, 'bold', CANVAS.type.shared.poster, CANVAS.measure);
  const step = Math.round(title.size * TITLE.leading);
  const first = TITLE.capTop + CAP_HEIGHT * title.size;
  const titleFoot = first + Math.max(0, title.lines.length - 1) * step;
  const second =
    model.second === null
      ? null
      : stackText(
          model.second,
          {
            size: fitLines(model.second, 'medium', CANVAS.type.shared.second, CANVAS.measure, 1),
            face: 'medium',
            tone: 'strong',
            leading: SECOND.leading,
          },
          titleFoot + SECOND.gap,
          CANVAS.measure,
          SECOND.lines,
        );
  const third =
    model.third === null
      ? null
      : stackText(
          model.third,
          {
            size: CANVAS.type.shared.quiet,
            face: 'regular',
            tone: 'quiet',
            leading: SECOND.leading,
          },
          (second?.foot ?? titleFoot) + THIRD_GAP,
          CANVAS.measure,
          1,
        );
  const top = (third?.foot ?? second?.foot ?? titleFoot) + PICTURE.over;
  const room = Math.floor(foot.base - top);
  const smallest = PICTURE.steps[PICTURE.steps.length - 1] ?? PICTURE.steps[0];
  const sides = model.lines.length === 0 ? [PICTURE.alone] : PICTURE.steps;
  const tries = [...new Set(sides.map((side) => Math.max(smallest, Math.min(side, room))))].map(
    (size) => ({
      size,
      words: layoutWords(model, CANVAS.measure - size - PICTURE.gap, foot.base - WORDS.under),
    }),
  );
  const best = tries.find(({ words }) => !words.cut && words.top >= top) ?? tries.at(-1);
  const size = best?.size ?? smallest;
  return {
    title: {
      size: title.size,
      x: LEFT - TITLE.bearing * title.size,
      lines: title.lines.map((text, index) => ({ text, baseline: round1(first + index * step) })),
      cut: title.cut,
    },
    second: [...(second?.lines ?? []), ...(third?.lines ?? [])],
    picture: { x: RIGHT - size, y: foot.base - size, size },
    words: best?.words.lines ?? [],
    foot: foot.lines,
  };
}

/** The kicker in its pill: white, or coral in the last days to file. */
function Pill(props: { model: SharedPosterModel; colors: CanvasColors }): JSX.Element | null {
  const { model, colors } = props;
  const { pill, label } = layoutKicker({ issueId: null, label: model.kicker }, false, 'poster');
  return pill === null || label.text === '' ? null : (
    <>
      <Rect
        x={pill.x}
        y={pill.y}
        width={round1(pill.width)}
        height={pill.height}
        fill={model.soon ? colors.highlight : colors.onHero}
        rx={pill.height / 2}
      />
      <CanvasText
        x={label.x}
        y={label.baseline}
        face="label"
        size={CANVAS.type.small}
        tracking={CANVAS.track.caps}
        fill={model.soon ? colors.onHighlight : colors.heroInk}
      >
        {label.text}
      </CanvasText>
    </>
  );
}

export function SharedPosterBody(props: {
  model: SharedPosterModel;
  colors: CanvasColors;
  id: string;
}): JSX.Element {
  const { model, colors, id } = props;
  const { title, second, picture, words, foot } = layoutSharedPoster(model);
  const inset = picture.size * PLATE_INSET;
  const ink = colors.posterText;
  const secondary = colors.posterTextSecondary;
  return (
    <>
      <PosterGround colors={colors} id={id} />
      <Pill model={model} colors={colors} />
      {title.lines.map((line) => (
        <CanvasText
          key={String(line.baseline)}
          x={title.x}
          y={line.baseline}
          face="bold"
          size={title.size}
          tracking={CANVAS.track.statement}
          fill={ink}
        >
          {line.text}
        </CanvasText>
      ))}
      <TextLines lines={second} ink={ink} secondary={secondary} />
      <Rect
        x={round1(picture.x)}
        y={round1(picture.y)}
        width={round1(picture.size)}
        height={round1(picture.size)}
        fill={colors.onHero}
        rx={CANVAS.radius.thumbPanel}
      />
      <OfficeArt
        id={model.illustrationId}
        x={picture.x + inset}
        y={picture.y + inset}
        size={picture.size - 2 * inset}
        roles={plateRoles(colors)}
        gradientId={`${id}a`}
      />
      <TextLines lines={words} ink={ink} secondary={secondary} />
      <TextLines lines={foot} ink={ink} secondary={secondary} />
    </>
  );
}
