import type { JSX } from 'react';
import { Circle, Path, Rect, Svg, svgRootProps } from '@citizenrun/cards/primitives';
import { CANVAS, CAP_HEIGHT, round1 } from '../canvas.ts';
import type { CanvasColors } from '../colors.ts';
import { clipText, fitOneLine, fitWrapped, layoutText, measureText } from '../layout-text.ts';
import type { DeadlineModel } from '../model/deadline.ts';
import {
  gradientLine,
  LinearGradientDef,
  paintOf,
  twoStops,
  useCanvasId,
} from '../primitives/gradients.tsx';
import { CanvasText } from '../regions/canvas-text.tsx';
import { FactsRegion } from '../regions/facts.tsx';
import { KickerRegion } from '../regions/kicker.tsx';
import { SourcesRegion } from '../regions/sources.tsx';

// CARD-deadline: a countdown to a filing deadline, on paper. Top to bottom: the kicker label alone,
// a wash panel holding the ring with the day count inside it and, beside it, what the count means
// and when filing closes, then the office and its place, the two fact tiles, and the source lines.
// The ring is a track and one arc for the days left out of thirty; it never changes color. At seven
// days or fewer of open filing the caption sits on the canvas's one coral pill.

export type DeadlineCanvasProps = { model: DeadlineModel; colors: CanvasColors; width: number };

const VIEW_BOX = `0 0 ${String(CANVAS.width)} ${String(CANVAS.height)}`;
const LEFT = CANVAS.margin;

/** The wash panel across the measure. */
const PANEL = { x: LEFT, y: 150, width: CANVAS.measure, height: 560 } as const;
/** The ring: its outer radius, how far it stands inside the panel, and the room its white disc adds round it. */
const RING_OUTER = 186;
const RING_INSET = 52;
const DISC_ROOM = 24;
const DISC_RADIUS = RING_OUTER + DISC_ROOM;
const RING = {
  cx: PANEL.x + RING_INSET + DISC_RADIUS,
  cy: PANEL.y + PANEL.height / 2,
  /** The middle of the stroke. */
  r: RING_OUTER - CANVAS.ring.stroke / 2,
} as const;
/** The days a full ring stands for. */
const RING_DAYS = 30;
/** The room the count keeps inside the ring's inner edge. */
const COUNT_ROOM = 60;
const COUNT_WIDTH = 2 * (RING_OUTER - CANVAS.ring.stroke) - COUNT_ROOM;
/** The lines beside the ring: their left edge, 40 units from the disc, and their width inside the panel. */
const SIDE_GAP = 40;
const SIDE_X = RING.cx + DISC_RADIUS + SIDE_GAP;
const SIDE_WIDTH = PANEL.x + PANEL.width - SIDE_GAP - SIDE_X;
/**
 * The block beside the ring, centred on the ring's centre line: the caption's nominal height and
 * its baseline in the block, the gap under it, and what the closing line's step adds to its size.
 */
const BLOCK = {
  caption: 56,
  captionBaseline: 44,
  gap: 34,
  closesLeading: 6,
  closesLines: 3,
} as const;
/** The lines the closing line may take at its smallest size, so a closing hour is never cut. */
const CLOSES_LINES_AT_SMALLEST = 4;
/** The days at which the caption turns into a flag. */
const FLAG_DAYS = 7;
/**
 * The flag's pill round the caption: its height, how far it starts left of the lines, where its top
 * and its label's baseline sit from the caption's own baseline, and the room it adds to the label.
 */
const FLAG = { height: 68, outset: 12, top: -46, baseline: 2, labelInset: 12, room: 48 } as const;
/** Under the panel: the office's first baseline, its line step, and the place under its last line. */
const OFFICE = { underPanel: 76, step: 58, lines: 2, placeUnder: 58 } as const;

// The canvas scale holds each of these sizes under another line's name; the Deadline's lines read
// them there, so no size is written here.
const TYPE = CANVAS.type;
/** The caption: the first of 52, 48, 44 and 40 that fits beside the ring. */
const CAPTION_SIZES: readonly number[] = [TYPE.posterSecond, ...TYPE.unknown.slice(1)];
/** The caption in its flag: 48, 44 or 40. */
const FLAG_SIZES: readonly number[] = TYPE.unknown.slice(1);
/** The closing line: 56, 50 or 44 on three lines, then 44 on four. */
const CLOSES_STEPS: readonly (readonly [number, number])[] = [
  [TYPE.deadlineCaption, BLOCK.closesLines],
  [TYPE.deadlineCloses[2], BLOCK.closesLines],
  [TYPE.caption, BLOCK.closesLines],
  [TYPE.caption, CLOSES_LINES_AT_SMALLEST],
];
/** The word in the ring on the last day: 92, 76 or 64. */
const TODAY_SIZES: readonly number[] = [TYPE.title[0][0], TYPE.title[1][0], TYPE.title[2][0]];
const OFFICE_SIZE = TYPE.posterSecond;

type Line = { text: string; baseline: number };

export type DeadlineLayout = {
  /** The share of the ring the arc covers, from 0 to 1. */
  share: number;
  /** The arc's path from twelve o'clock, clockwise; null for an empty ring and for a full one. */
  arc: string | null;
  count: { text: string; size: number; baseline: number };
  caption: {
    text: string;
    size: number;
    x: number;
    baseline: number;
    /** The coral pill of seven days or fewer. */
    flag: { x: number; y: number; width: number; height: number } | null;
  };
  closes: { size: number; lines: Line[]; cut: boolean };
  office: Line[];
  place: Line | null;
};

/** The arc for a share of the ring between none and all of it: a path, never a dash pattern. */
function ringArc(share: number): string {
  const angle = share * 2 * Math.PI;
  const endX = round1(RING.cx + RING.r * Math.sin(angle));
  const endY = round1(RING.cy - RING.r * Math.cos(angle));
  const radius = String(round1(RING.r));
  return `M${String(RING.cx)} ${String(round1(RING.cy - RING.r))}A${radius} ${radius} 0 ${share > 0.5 ? '1' : '0'} 1 ${String(endX)} ${String(endY)}`;
}

/** Every line of the Deadline canvas above its fact tiles, and the ring's arc. */
export function layoutDeadline(model: DeadlineModel): DeadlineLayout {
  const share = Math.min(Math.max(model.days, 0), RING_DAYS) / RING_DAYS;
  const countText = model.today ?? String(model.days);
  const countSizes = model.today === null ? TYPE.ringNumber : TODAY_SIZES;
  const countSize = fitOneLine(countText, 'bold', countSizes, COUNT_WIDTH);

  // The closing line takes the first step at which it wraps whole.
  const closes = fitWrapped(model.closes, 'title', CLOSES_STEPS, SIDE_WIDTH);
  const closesSize = closes.size;
  const closesStep = closesSize + BLOCK.closesLeading;
  const blockHeight = BLOCK.caption + BLOCK.gap + closes.lines.length * closesStep;
  const captionBaseline = RING.cy - blockHeight / 2 + BLOCK.captionBaseline;
  const closesFirst = captionBaseline + BLOCK.gap + closesSize;

  const flagged = model.open && model.days <= FLAG_DAYS;
  const captionSize = flagged
    ? fitOneLine(model.caption, 'medium', FLAG_SIZES, SIDE_WIDTH - FLAG.room)
    : fitOneLine(model.caption, 'medium', CAPTION_SIZES, SIDE_WIDTH);
  const captionStyle = { face: 'medium', size: captionSize } as const;
  const captionText = clipText(
    model.caption,
    captionStyle,
    flagged ? SIDE_WIDTH - FLAG.room : SIDE_WIDTH,
  );

  const office = layoutText(
    model.office,
    { face: 'medium', size: OFFICE_SIZE },
    CANVAS.measure,
    OFFICE.lines,
  ).lines;
  const officeFirst = PANEL.y + PANEL.height + OFFICE.underPanel;
  const officeLast = officeFirst + Math.max(0, office.length - 1) * OFFICE.step;
  const placeText = clipText(model.place, { face: 'regular', size: TYPE.text }, CANVAS.measure);

  return {
    share,
    arc: share > 0 && share < 1 ? ringArc(share) : null,
    count: {
      text: countText,
      size: countSize,
      // The count stands centred in the ring by its cap height.
      baseline: RING.cy + (CAP_HEIGHT * countSize) / 2,
    },
    caption: {
      text: captionText,
      size: captionSize,
      x: flagged ? SIDE_X + FLAG.labelInset : SIDE_X,
      baseline: flagged ? captionBaseline + FLAG.baseline : captionBaseline,
      flag: flagged
        ? {
            x: SIDE_X - FLAG.outset,
            y: captionBaseline + FLAG.top,
            width: measureText(captionText, captionStyle) + FLAG.room,
            height: FLAG.height,
          }
        : null,
    },
    closes: {
      size: closesSize,
      lines: closes.lines.map((text, index) => ({
        text,
        baseline: closesFirst + index * closesStep,
      })),
      cut: closes.cut,
    },
    office: office.map((text, index) => ({ text, baseline: officeFirst + index * OFFICE.step })),
    place: placeText === '' ? null : { text: placeText, baseline: officeLast + OFFICE.placeUnder },
  };
}

/** One Deadline card as a 4:5 canvas `width` wide. */
export function DeadlineCanvas(props: DeadlineCanvasProps): JSX.Element {
  const { model, colors, width } = props;
  const id = useCanvasId();
  const washId = `${id}w`;
  const ringId = `${id}r`;
  const layout = layoutDeadline(model);
  const { share, arc, count, caption, closes, office, place } = layout;
  return (
    <Svg
      width={width}
      height={round1((width * CANVAS.height) / CANVAS.width)}
      viewBox={VIEW_BOX}
      {...svgRootProps()}
    >
      <Rect x={0} y={0} width={CANVAS.width} height={CANVAS.height} fill={colors.surface} />
      <KickerRegion
        model={{ issueId: null, label: model.kickerLabel }}
        colors={colors}
        ground="paper"
      />
      <LinearGradientDef
        id={washId}
        line={gradientLine(CANVAS.gradient.wash, PANEL)}
        stops={twoStops(colors.tintBlue, colors.tintViolet)}
      />
      <Rect
        x={PANEL.x}
        y={PANEL.y}
        width={PANEL.width}
        height={PANEL.height}
        fill={paintOf(washId)}
        rx={CANVAS.radius.panel}
      />
      <Circle cx={RING.cx} cy={RING.cy} r={DISC_RADIUS} fill={colors.surface} />
      <LinearGradientDef
        id={ringId}
        line={gradientLine(CANVAS.gradient.ring, {
          x: RING.cx - RING_OUTER,
          y: RING.cy - RING_OUTER,
          width: 2 * RING_OUTER,
          height: 2 * RING_OUTER,
        })}
        stops={twoStops(colors.ringStart, colors.ringEnd)}
      />
      <Circle
        cx={RING.cx}
        cy={RING.cy}
        r={RING.r}
        fill="none"
        stroke={colors.track}
        strokeWidth={CANVAS.ring.stroke}
      />
      {share < 1 ? null : (
        <Circle
          cx={RING.cx}
          cy={RING.cy}
          r={RING.r}
          fill="none"
          stroke={paintOf(ringId)}
          strokeWidth={CANVAS.ring.stroke}
        />
      )}
      {arc === null ? null : (
        <Path
          d={arc}
          fill="none"
          stroke={paintOf(ringId)}
          strokeWidth={CANVAS.ring.stroke}
          strokeLinecap="round"
        />
      )}
      <CanvasText
        x={RING.cx}
        y={count.baseline}
        face="bold"
        size={count.size}
        tracking={CANVAS.track.number}
        fill={colors.text}
        anchor="middle"
      >
        {count.text}
      </CanvasText>
      {caption.flag === null ? null : (
        <Rect
          x={caption.flag.x}
          y={round1(caption.flag.y)}
          width={round1(caption.flag.width)}
          height={caption.flag.height}
          fill={colors.highlight}
          rx={caption.flag.height / 2}
        />
      )}
      {caption.text === '' ? null : (
        <CanvasText
          x={caption.x}
          y={caption.baseline}
          face="medium"
          size={caption.size}
          fill={caption.flag === null ? colors.text : colors.onHighlight}
        >
          {caption.text}
        </CanvasText>
      )}
      {closes.lines.map((line) => (
        <CanvasText
          key={`closes-${String(line.baseline)}`}
          x={SIDE_X}
          y={line.baseline}
          face="title"
          size={closes.size}
          tracking={CANVAS.track.title}
          fill={colors.text}
        >
          {line.text}
        </CanvasText>
      ))}
      {office.map((line) => (
        <CanvasText
          key={`office-${String(line.baseline)}`}
          x={LEFT}
          y={line.baseline}
          face="medium"
          size={OFFICE_SIZE}
          fill={colors.text}
        >
          {line.text}
        </CanvasText>
      ))}
      {place === null ? null : (
        <CanvasText
          x={LEFT}
          y={place.baseline}
          face="regular"
          size={TYPE.text}
          fill={colors.textSecondary}
        >
          {place.text}
        </CanvasText>
      )}
      <FactsRegion facts={model.facts} colors={colors} ground="paper" />
      <SourcesRegion lines={model.sources} colors={colors} ground="paper" />
    </Svg>
  );
}
