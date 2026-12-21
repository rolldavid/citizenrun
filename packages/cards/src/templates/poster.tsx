import type { JSX } from 'react';
import { Rect, Svg, svgRootProps } from '@citizenrun/cards/primitives';
import { DistrictShape } from '../art/district-shape.tsx';
import { OfficeArt } from '../art/office-art.tsx';
import type { OfficeArtBodyRoles } from '../art/office-art.tsx';
import { CANVAS, CAP_HEIGHT, round1 } from '../canvas.ts';
import type { CanvasColors } from '../colors.ts';
import {
  baselineFromCapTop,
  clipText,
  fitWrapped,
  layoutText,
  measureText,
} from '../layout-text.ts';
import type { PosterModel } from '../model/poster-parts.ts';
import { GlowDef, paintOf, useCanvasId } from '../primitives/gradients.tsx';
import { CanvasText } from '../regions/canvas-text.tsx';
import { FactsRegion } from '../regions/facts.tsx';
import { capitals, KickerRegion } from '../regions/kicker.tsx';
import { SourcesRegion } from '../regions/sources.tsx';
import { foldForCanvas } from '../text/fold.ts';

// CARD-template-poster: a fact stated as a headline, the same in both themes. Top to bottom: the
// kicker in its white pill, the statement across the measure, the second sentence and the address
// block in a column beside the district's shape, the two white fact tiles, the source lines. The
// district is whole and inside the margin, and its name closes the block beside it. A poster never
// carries a sticker. Its ground is the flat stand-in of the featured gradient under the coral glow:
// the colors a canvas is given hold no stop of that gradient.

export type PosterCanvasProps = { model: PosterModel; colors: CanvasColors; width: number };

const VIEW_BOX = `0 0 ${String(CANVAS.width)} ${String(CANVAS.height)}`;
const LEFT = CANVAS.margin;
const RIGHT = CANVAS.width - CANVAS.margin;

/** The statement: its cap top, the share of its size it moves left, and its line step as a share of its size. */
const STATEMENT = { capTop: 172, bearing: 0.02, leading: 0.96 } as const;
/** The line the district's box and the address block stand on, above the fact tiles. */
const BASE = 902;
/**
 * The district's square: its largest and smallest side, the room it keeps under the statement, and
 * the gap between it and the column of text.
 */
const DISTRICT = { max: 420, min: 280, underStatement: 44, gap: 36 } as const;
/** The white plate a drawing stands on in the district's place, and the room round the drawing. */
const PLATE_PADDING = 28;
/**
 * The address block, bottom up: the district label's last baseline over the base line and its line
 * step, the place line over the label, the office over the place line, and the step of a two-line
 * office.
 */
const ADDRESS = {
  labelOverBase: 12,
  labelStep: 48,
  labelLines: 2,
  placeOverLabel: 54,
  officeOverPlace: 58,
  officeStep: 50,
  officeLines: 2,
} as const;
/** The second sentence: its first baseline under the statement, its line step, the most lines it takes, and the air it keeps over the office. */
const SECOND = { underStatement: 76, step: 60, lines: 2, clearance: 40 } as const;

const LABEL_STYLE = {
  face: 'label',
  size: CANVAS.type.small,
  tracking: CANVAS.track.caps,
} as const;
const PLACE_STYLE = { face: 'regular', size: CANVAS.type.text } as const;
const SECOND_STYLE = { face: 'medium', size: CANVAS.type.posterSecond } as const;

type Line = { text: string; baseline: number };

export type PosterLayout = {
  statement: { size: number; x: number; lines: Line[]; cut: boolean };
  /** The district's square, or the plate's when the drawing stands in its place. */
  district: { x: number; y: number; size: number };
  /** The width of the column left of the district. */
  column: number;
  second: Line[];
  office: { size: number; lines: Line[] };
  place: Line | null;
  label: Line[];
};

/** The office in the column: one line at the first size that fits, else two lines at the smallest. */
function layoutOffice(office: string, column: number, baseline: number): PosterLayout['office'] {
  const sizes: readonly number[] = CANVAS.type.posterOffice;
  const smallest = sizes.at(-1) ?? CANVAS.type.posterOffice[0];
  const one = sizes.find((size) => measureText(office, { face: 'medium', size }) <= column);
  if (one !== undefined) {
    return { size: one, lines: office === '' ? [] : [{ text: office, baseline }] };
  }
  const { lines } = layoutText(
    office,
    { face: 'medium', size: smallest },
    column,
    ADDRESS.officeLines,
  );
  return {
    size: smallest,
    lines: lines.map((text, index) => ({
      text,
      baseline: baseline - (lines.length - 1 - index) * ADDRESS.officeStep,
    })),
  };
}

/** Every line of a poster above its fact tiles, and the district's square. */
export function layoutPoster(model: PosterModel): PosterLayout {
  const fitted = fitWrapped(model.statement, 'bold', CANVAS.type.statement, CANVAS.measure);
  const step = Math.round(fitted.size * STATEMENT.leading);
  const first = baselineFromCapTop(STATEMENT.capTop, fitted.size);
  const statementLines = fitted.lines.map((text, index) => ({
    text,
    baseline: first + index * step,
  }));
  const statementBase = statementLines.at(-1)?.baseline ?? first;

  // The district is as large as the statement leaves room for, in whole units.
  const size = Math.min(
    DISTRICT.max,
    Math.max(DISTRICT.min, Math.floor(BASE - statementBase - DISTRICT.underStatement)),
  );
  const district = { x: RIGHT - size, y: BASE - size, size };
  const column = district.x - LEFT - DISTRICT.gap;

  // The address block is built from the base line up: the district's name, the place, the office.
  // A capital the label face cannot draw is folded after the name is set in capitals.
  const name = foldForCanvas(capitals(model.districtName), 'label');
  const label = layoutText(name, LABEL_STYLE, column, ADDRESS.labelLines);
  const labelFirst =
    BASE - ADDRESS.labelOverBase - Math.max(0, label.lines.length - 1) * ADDRESS.labelStep;
  const placeBaseline = labelFirst - ADDRESS.placeOverLabel;
  const placeText = clipText(model.placeLine, PLACE_STYLE, column);
  const officeBaseline = placeBaseline - ADDRESS.officeOverPlace;
  const office = layoutOffice(model.office, column, officeBaseline);
  const officeTop = (office.lines[0]?.baseline ?? officeBaseline) - CAP_HEIGHT * office.size;

  // The second sentence is drawn whole or not at all: it is left off when it needs more than its
  // two lines, or when its last line would crowd the office. A sentence is never cut short.
  const secondFirst = statementBase + SECOND.underStatement;
  const second = layoutText(model.second ?? '', SECOND_STYLE, column, SECOND.lines);
  const secondLast = secondFirst + (second.lines.length - 1) * SECOND.step;
  const secondLines = second.cut || secondLast + SECOND.clearance > officeTop ? [] : second.lines;

  return {
    statement: {
      size: fitted.size,
      x: LEFT - STATEMENT.bearing * fitted.size,
      lines: statementLines,
      cut: fitted.cut,
    },
    district,
    column,
    second: secondLines.map((text, index) => ({
      text,
      baseline: secondFirst + index * SECOND.step,
    })),
    office,
    place: placeText === '' ? null : { text: placeText, baseline: placeBaseline },
    label: label.lines.map((text, index) => ({
      text,
      baseline: labelFirst + index * ADDRESS.labelStep,
    })),
  };
}

/**
 * The ground of a poster, the same in both themes: the flat stand-in of the featured gradient, and
 * over it the coral glow centred on the top right corner. Nothing on a poster moves.
 */
function PosterGround(props: { colors: CanvasColors; glowId: string }): JSX.Element {
  const { colors, glowId } = props;
  const radius = CANVAS.glow.radius;
  return (
    <>
      <Rect x={0} y={0} width={CANVAS.width} height={CANVAS.height} fill={colors.posterBg} />
      <GlowDef
        id={glowId}
        cx={CANVAS.width}
        cy={0}
        r={radius}
        color={colors.highlight}
        peak={CANVAS.glow.peak}
        fadeAt={CANVAS.glow.fadeAt}
      />
      <Rect x={CANVAS.width - radius} y={0} width={radius} height={radius} fill={paintOf(glowId)} />
    </>
  );
}

/**
 * The roles of a drawing on a poster's white plate: the same in both themes, so no color of the
 * paper theme reaches the poster. Its body is flat, in the poster's own blue.
 */
function plateRoles(colors: CanvasColors): OfficeArtBodyRoles {
  return {
    ink: colors.posterBg,
    paper: colors.onHero,
    tone: colors.onHeroSecondary,
    spot: colors.accent,
  };
}

/** One poster as a 4:5 canvas `width` wide. */
export function PosterCanvas(props: PosterCanvasProps): JSX.Element {
  const { model, colors, width } = props;
  const id = useCanvasId();
  const layout = layoutPoster(model);
  const { statement, district, second, office, place, label } = layout;
  const ink = colors.posterText;
  const secondary = colors.posterTextSecondary;
  return (
    <Svg
      width={width}
      height={round1((width * CANVAS.height) / CANVAS.width)}
      viewBox={VIEW_BOX}
      {...svgRootProps()}
    >
      <PosterGround colors={colors} glowId={`${id}o`} />
      <KickerRegion model={model.kicker} colors={colors} ground="poster" />
      {statement.lines.map((line) => (
        <CanvasText
          key={`statement-${String(line.baseline)}`}
          x={statement.x}
          y={line.baseline}
          face="bold"
          size={statement.size}
          tracking={CANVAS.track.statement}
          fill={ink}
        >
          {line.text}
        </CanvasText>
      ))}
      {model.outline === null ? (
        <>
          <Rect
            x={round1(district.x)}
            y={round1(district.y)}
            width={round1(district.size)}
            height={round1(district.size)}
            fill={colors.onHero}
            rx={CANVAS.radius.plate}
          />
          <OfficeArt
            id={model.illustrationId}
            x={district.x + PLATE_PADDING}
            y={district.y + PLATE_PADDING}
            size={district.size - 2 * PLATE_PADDING}
            roles={plateRoles(colors)}
            gradientId={`${id}a`}
          />
        </>
      ) : (
        <DistrictShape
          svg={model.outline.svg}
          bbox={model.outline.bbox}
          x={district.x}
          y={district.y}
          size={district.size}
          fill={ink}
        />
      )}
      {second.map((line) => (
        <CanvasText
          key={`second-${String(line.baseline)}`}
          x={LEFT}
          y={line.baseline}
          face="medium"
          size={CANVAS.type.posterSecond}
          fill={ink}
        >
          {line.text}
        </CanvasText>
      ))}
      {office.lines.map((line) => (
        <CanvasText
          key={`office-${String(line.baseline)}`}
          x={LEFT}
          y={line.baseline}
          face="medium"
          size={office.size}
          fill={ink}
        >
          {line.text}
        </CanvasText>
      ))}
      {place === null ? null : (
        <CanvasText
          x={LEFT}
          y={place.baseline}
          face="regular"
          size={CANVAS.type.text}
          fill={secondary}
        >
          {place.text}
        </CanvasText>
      )}
      {label.map((line) => (
        <CanvasText
          key={`label-${String(line.baseline)}`}
          x={LEFT}
          y={line.baseline}
          face="label"
          size={CANVAS.type.small}
          tracking={CANVAS.track.caps}
          fill={secondary}
        >
          {line.text}
        </CanvasText>
      ))}
      <FactsRegion facts={model.facts} colors={colors} ground="poster" />
      <SourcesRegion lines={model.sources} colors={colors} ground="poster" />
    </Svg>
  );
}
