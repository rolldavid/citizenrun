import type { JSX } from 'react';
import { Image, Path, Rect } from '@citizenrun/cards/primitives';
import { OfficeArt } from '../art/office-art.tsx';
import { CANVAS, PHOTO_BOX } from '../canvas.ts';
import { artRoles } from '../colors.ts';
import type { CanvasColors } from '../colors.ts';
import { baselineFromCapTop, clipText, fitWrapped, layoutText } from '../layout-text.ts';
import type { OfficeTopModel } from '../model/region-models.ts';
import { CanvasText } from './canvas-text.tsx';
import { HOLDER_COLUMN } from './holder-column.ts';
import { capitals, capitalsWidth, KickerRegion, layoutKicker } from './kicker.tsx';

// CARD-region-office-top: the top zone of an office canvas: the kicker, the title in its column,
// the place, the election line, the holder block, and the drawing or the photo. The drawing is
// always whole, inside the margin. The holder block gives way to the figure tile below it, never
// the other way round; a sticker stands in the holder slot in place of the name. Whether a canvas
// has a sticker is its caller's to say: this region leaves the slot free and draws no pill.

/** The text column beside the art, from the margin. */
const COLUMN = 484;
const TITLE_CAP_TOP = 154;
/** Added to the title's size for its line step. */
const TITLE_LEADING = 4;
/** The title lines at which the holder block is left off. */
export const TITLE_LINES_NO_HOLDER = 4;
const PLACE_UNDER_TITLE = 64;
const PLACE_STEP = 48;
const PLACE_LINES = 2;
const ELECTION_UNDER_PLACE = 50;
const HOLDER = { top: 476, underElection: 34, line1: 36, line2: 84, clearance: 40 } as const;
/**
 * The sticker in the holder slot: its top under the holder top, its height, the room its label has
 * at each side, its label's baseline under its top, the line it must clear the figure tile at, and
 * where the second holder line moves to.
 */
export const STICKER = {
  top: 2,
  height: 64,
  padding: 22,
  baseline: 46,
  clearLine: 55,
  line2: 116,
} as const;
const ART_TOP = 86;
/** The air between a kicker and the photo: beside it, and under its baseline when it is too long. */
const PHOTO_UNDER_KICKER = 18;

/**
 * The photo's box. A photo fills its box, so a kicker that reaches it moves the box's top under the
 * kicker's line; the foot stays, and the photo is cropped a little more. A drawing stands clear of
 * the longest kicker at its corner and never moves.
 */
function photoBoxFor(model: OfficeTopModel): Box {
  const { x, width, baseline } = layoutKicker(model.kicker, model.kicker.issueId !== null).label;
  if (x + width + PHOTO_UNDER_KICKER <= PHOTO_BOX.x) {
    return PHOTO_BOX;
  }
  const y = baseline + PHOTO_UNDER_KICKER;
  return { ...PHOTO_BOX, y, height: PHOTO_BOX.y + PHOTO_BOX.height - y };
}

/** Where the sticker of a canvas stands, with its label in capitals. */
export type StickerPlacement = { x: number; y: number; text: string };

type Line = { text: string; baseline: number };
type Box = { x: number; y: number; width: number; height: number };

export type OfficeTopLayout = {
  title: { size: number; lines: string[]; baselines: number[]; cut: boolean };
  place: { lines: string[]; baselines: number[] };
  election: Line;
  /** The top of the holder block: where the holder lines and a sticker are placed from. */
  holderTop: number;
  /** The holder lines that are drawn; a line the figure tile leaves no room for is null. */
  holder: { line1: Line | null; line2: Line | null };
  /** The drawing's box; null when the photo is drawn. */
  art: { id: string; x: number; y: number; size: number } | null;
  /** The photo, the four pieces that round its corners, and its keyline; null when the drawing is drawn. */
  photo: { href: string; box: Box; corners: string; keyline: Box & { rx: number } } | null;
  /** The last baseline, or the sticker's foot, drawn in the text column. */
  bottom: number;
};

/** The four corner pieces of a box: what lies outside a corner of radius `r`, as one path. */
export function cornerPieces(box: Box, r: number): string {
  const piece = (x: number, y: number, alongX: number, alongY: number): string =>
    `M${String(x)} ${String(y)}h${String(alongX * r)}a${String(r)} ${String(r)} 0 0 ${alongX * alongY > 0 ? '0' : '1'} ${String(-alongX * r)} ${String(alongY * r)}z`;
  const right = box.x + box.width;
  const foot = box.y + box.height;
  return (
    piece(box.x, box.y, 1, 1) +
    piece(right, box.y, -1, 1) +
    piece(right, foot, -1, -1) +
    piece(box.x, foot, 1, -1)
  );
}

/** The width of a sticker's pill round its label. */
export function stickerWidth(sticker: string): number {
  return capitalsWidth(capitals(sticker)) + 2 * STICKER.padding;
}

/** The widest a sticker's pill may be: the holder column. */
export { HOLDER_COLUMN as STICKER_MAX_WIDTH };

/** True when a line of the holder block at `baseline` keeps its air over what starts at `capTop`. */
export function holderLineClear(baseline: number, capTop: number): boolean {
  return baseline + HOLDER.clearance <= capTop;
}

/**
 * Every line of the top zone, top to bottom. `capTop` is the top of the figure tile below, or
 * infinity when nothing is below: a holder line is drawn only when it clears it. With `sticker`,
 * the pill its caller draws stands in place of the name and the second line moves under it.
 */
export function layoutOfficeTop(
  model: OfficeTopModel,
  capTop: number,
  sticker: StickerPlacement | null = null,
): OfficeTopLayout {
  const fitted = fitWrapped(model.title, 'title', CANVAS.type.title, COLUMN);
  const titleStep = fitted.size + TITLE_LEADING;
  const firstTitle = baselineFromCapTop(TITLE_CAP_TOP, fitted.size);
  const titleBaselines = fitted.lines.map((_line, index) => firstTitle + index * titleStep);
  const lastTitle = titleBaselines.at(-1) ?? firstTitle;

  const place = layoutText(
    model.place,
    { face: 'medium', size: CANVAS.type.text },
    COLUMN,
    PLACE_LINES,
  );
  const firstPlace = lastTitle + PLACE_UNDER_TITLE;
  const placeBaselines = place.lines.map((_line, index) => firstPlace + index * PLACE_STEP);
  const lastPlace = placeBaselines.at(-1);

  const election: Line = {
    text: clipText(model.electionLine, { face: 'regular', size: CANVAS.type.text }, COLUMN),
    baseline:
      lastPlace === undefined ? lastTitle + PLACE_UNDER_TITLE : lastPlace + ELECTION_UNDER_PLACE,
  };

  let bottom = election.baseline;
  let line1: Line | null = null;
  let line2: Line | null = null;
  const holderTop = Math.max(HOLDER.top, election.baseline + HOLDER.underElection);
  if (model.holder !== null && fitted.lines.length < TITLE_LINES_NO_HOLDER) {
    const second = (baseline: number): Line | null =>
      model.holder?.line2 == null || !holderLineClear(baseline, capTop)
        ? null
        : {
            text: clipText(
              model.holder.line2,
              { face: 'regular', size: CANVAS.type.holderSecond },
              HOLDER_COLUMN,
            ),
            baseline,
          };
    if (sticker !== null) {
      bottom = sticker.y + STICKER.height;
      // The sticker takes the first line's place, and with it a second line that needs the first.
      line2 = model.holder.together === true ? null : second(holderTop + STICKER.line2);
      bottom = line2?.baseline ?? bottom;
    } else if (
      model.holder.line1 !== null &&
      holderLineClear(
        holderTop + (model.holder.together === true ? HOLDER.line2 : HOLDER.line1),
        capTop,
      )
    ) {
      line1 = {
        text: clipText(
          model.holder.line1,
          { face: 'medium', size: CANVAS.type.caption },
          HOLDER_COLUMN,
        ),
        baseline: holderTop + HOLDER.line1,
      };
      bottom = line1.baseline;
      line2 = second(holderTop + HOLDER.line2);
      bottom = line2?.baseline ?? bottom;
    }
  }

  const half = CANVAS.stroke.keyline / 2;
  const photoBox = photoBoxFor(model);
  return {
    title: {
      size: fitted.size,
      lines: fitted.lines,
      baselines: titleBaselines,
      cut: fitted.cut,
    },
    place: { lines: place.lines, baselines: placeBaselines },
    election,
    holderTop,
    holder: { line1, line2 },
    art:
      model.photoHref === null
        ? {
            id: model.illustrationId,
            // The box ends at the right margin: nothing is cut by the canvas's edge.
            x: CANVAS.width - CANVAS.margin - CANVAS.art.box,
            y: ART_TOP,
            size: CANVAS.art.box,
          }
        : null,
    photo:
      model.photoHref === null
        ? null
        : {
            href: model.photoHref,
            box: photoBox,
            corners: cornerPieces(photoBox, CANVAS.radius.stat),
            keyline: {
              x: photoBox.x + half,
              y: photoBox.y + half,
              width: photoBox.width - CANVAS.stroke.keyline,
              height: photoBox.height - CANVAS.stroke.keyline,
              rx: CANVAS.radius.stat - half,
            },
          },
    bottom,
  };
}

export type OfficeTopRegionProps = {
  model: OfficeTopModel;
  capTop: number;
  colors: CanvasColors;
  /** The id of the gradient of the drawing's body: one no other gradient of the canvas has. */
  gradientId: string;
  /** The sticker the canvas draws in the holder slot; left out or null, the holder's name stands there. */
  sticker?: StickerPlacement | null;
};

/** The top zone on paper: the art or the photo first, then the text column beside it. */
export function OfficeTopRegion(props: OfficeTopRegionProps): JSX.Element {
  const { model, capTop, colors, gradientId, sticker = null } = props;
  const layout = layoutOfficeTop(model, capTop, sticker);
  const { art, photo, title, place, election, holder } = layout;
  return (
    <>
      {art === null ? null : (
        <OfficeArt
          id={art.id}
          x={art.x}
          y={art.y}
          size={art.size}
          roles={artRoles(colors)}
          gradientId={gradientId}
        />
      )}
      {photo === null ? null : (
        <>
          <Image
            x={photo.box.x}
            y={photo.box.y}
            width={photo.box.width}
            height={photo.box.height}
            href={photo.href}
            preserveAspectRatio="xMidYMid slice"
          />
          <Path d={photo.corners} fill={colors.surface} />
          <Rect
            x={photo.keyline.x}
            y={photo.keyline.y}
            width={photo.keyline.width}
            height={photo.keyline.height}
            fill="none"
            rx={photo.keyline.rx}
            stroke={colors.ruleSoft}
            strokeWidth={CANVAS.stroke.keyline}
          />
        </>
      )}
      <KickerRegion model={model.kicker} colors={colors} ground="paper" />
      {title.lines.map((line, index) => (
        <CanvasText
          key={`title-${String(index)}`}
          x={CANVAS.margin}
          y={title.baselines[index] ?? 0}
          face="title"
          size={title.size}
          tracking={CANVAS.track.title}
          fill={colors.text}
        >
          {line}
        </CanvasText>
      ))}
      {place.lines.map((line, index) => (
        <CanvasText
          key={`place-${String(index)}`}
          x={CANVAS.margin}
          y={place.baselines[index] ?? 0}
          face="medium"
          size={CANVAS.type.text}
          fill={colors.text}
        >
          {line}
        </CanvasText>
      ))}
      {election.text === '' ? null : (
        <CanvasText
          x={CANVAS.margin}
          y={election.baseline}
          face="regular"
          size={CANVAS.type.text}
          fill={colors.textSecondary}
        >
          {election.text}
        </CanvasText>
      )}
      {holder.line1 === null ? null : (
        <CanvasText
          x={CANVAS.margin}
          y={holder.line1.baseline}
          face="medium"
          size={CANVAS.type.caption}
          fill={colors.text}
        >
          {holder.line1.text}
        </CanvasText>
      )}
      {holder.line2 === null ? null : (
        <CanvasText
          x={CANVAS.margin}
          y={holder.line2.baseline}
          face="regular"
          size={CANVAS.type.holderSecond}
          fill={colors.textSecondary}
        >
          {holder.line2.text}
        </CanvasText>
      )}
    </>
  );
}
