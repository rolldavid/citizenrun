import type { JSX } from 'react';
import { isIssueId } from '@citizenrun/shared';
import type { IssueId } from '@citizenrun/shared';
import { Circle, G, Path, Rect, Svg, svgRootProps } from '@citizenrun/cards/primitives';
import { IssueIcon } from '../art/issue-icon.tsx';
import { OfficeArt } from '../art/office-art.tsx';
import { CANVAS, round1 } from '../canvas.ts';
import { artRoles } from '../colors.ts';
import type { CanvasColors } from '../colors.ts';
import {
  baselineFromCapTop,
  clipText,
  fitNumber,
  fitWrapped,
  layoutText,
  measureText,
} from '../layout-text.ts';
import type { HeadlineModel } from '../model/headline-parts.ts';
import { LinearGradientDef, paintOf, twoStops, useCanvasId } from '../primitives/gradients.tsx';
import { CanvasText } from '../regions/canvas-text.tsx';
import { FactsRegion } from '../regions/facts.tsx';
import {
  capitals,
  capitalsWidth,
  fitCapitals,
  IssueTile,
  KickerRegion,
} from '../regions/kicker.tsx';
import { SourcesRegion } from '../regions/sources.tsx';

// CARD-template-headline: one template on paper for six cards. Top to bottom: the kicker row; a
// statement, or on a title page the figure with its sentence; one middle part (a title page's tile,
// a person beside the office's drawing, the drawing alone, or the location prompt's paragraph and
// shapes); then the fact tiles, a pager, the source lines or nothing. A canvas with no figure has
// nothing in the heaviest face. A headline canvas never carries a sticker.

export type HeadlineCanvasProps = { model: HeadlineModel; colors: CanvasColors; width: number };

const VIEW_BOX = `0 0 ${String(CANVAS.width)} ${String(CANVAS.height)}`;
const LEFT = CANVAS.margin;
const RIGHT = CANVAS.width - CANVAS.margin;

/** A statement: its cap top, the share of its size it moves left, and its line step as a share of its size. */
const STATEMENT = { capTop: 176, bearing: 0.01, leading: 1.04 } as const;
/** A title page: the figure's cap top, the share of its size it moves left, and the sentence's cap top under the figure's baseline. */
const TITLE_PAGE = { capTop: 196, bearing: 0.02, sentenceUnder: 56 } as const;
/** The room a statement keeps over a drawing or a tile. */
const CLEARANCE = 40;
/** A title page's tile: whole, at the foot of the canvas, inside the margin. */
const BIG_TILE = {
  size: CANVAS.art.bigTile,
  x: RIGHT - CANVAS.art.bigTile,
  y: CANVAS.height - CANVAS.margin - CANVAS.art.bigTile,
} as const;
/** The shares of a tile's side its corner radius, its glyph's inset and its glyph take: an issue tile's. */
const TILE_SHARE = { radius: 0.3, inset: 0.18, glyph: 0.64 } as const;
/**
 * A drawing beside or under a statement: its largest and smallest side, and the line it stands on
 * beside a person and alone. It is as large as the statement leaves room for.
 */
const ART = { max: CANVAS.art.filing, min: 240, basePerson: 860, baseAlone: 910 } as const;
/**
 * A person: the name's baseline and the width it is cut at; the tag's top, height, the room inside
 * its ends and its label's baseline; and the gap between the tag and the date.
 */
const PERSON = {
  nameBaseline: 684,
  width: 560,
  tagTop: 708,
  tagHeight: 56,
  tagPadding: 24,
  tagBaseline: 750,
  dateGap: 20,
} as const;
/**
 * The location prompt's paragraph: its first baseline under the statement's last, its line step, the
 * most lines it takes, and the column it is set in.
 */
const PARAGRAPH = { underStatement: 86, step: 56, lines: 4, column: 480 } as const;
/** The three district shapes of the location prompt, each on a 100-unit box: fixed decoration, no real district. */
const SHAPE_BOX = 100;
const SHAPES = [
  {
    d: 'M8 12 46 6l8 14 30-4 8 30-10 8 4 26-34 10-12-16-26 6-6-30 10-12z',
    x: 380,
    y: 640,
    size: 340,
    own: false,
  },
  {
    d: 'M6 30 30 8l32 6 8 22 24 10-12 40-40-6-14 14-22-22z',
    x: 690,
    y: 820,
    size: 320,
    own: false,
  },
  {
    d: 'M14 6h42l4 18 28 6-6 34-22 4-4 24H22l-6-30-10-8z',
    x: 330,
    y: 900,
    size: 360,
    own: true,
  },
] as const;
/** Where the shapes' ink starts, the room the paragraph keeps over it, and how far the shapes may move down for a long paragraph. */
const SHAPES_FIELD = { top: 660, clearance: 20, maxShift: 52 } as const;
/** The label on the viewer's own shape: its pill's centre, top, height, least width and inner room, and the label's baseline. */
const YOU = { cx: 500, top: 1056, height: 56, minWidth: 128, padding: 16, baseline: 1098 } as const;
/**
 * The pager: the note's baseline and the width it is cut at; the pill of the page in view; and the
 * dots of the other pages, by their radius, their centre line and the steps between them.
 */
const PAGER = {
  noteBaseline: 1180,
  noteWidth: 500,
  top: 1236,
  pillWidth: 60,
  pillHeight: 24,
  afterPill: 76,
  dotRadius: 12,
  dotStep: 40,
} as const;

const NAME_STYLE = { face: 'medium', size: CANVAS.type.personName } as const;
const DATE_STYLE = { face: 'regular', size: CANVAS.type.text } as const;
const PARAGRAPH_STYLE = { face: 'regular', size: CANVAS.type.paragraph } as const;
const NOTE_STYLE = { face: 'regular', size: CANVAS.type.small } as const;

type Line = { text: string; baseline: number };
type Box = { x: number; y: number; width: number; height: number };
type Square = { x: number; y: number; size: number };

export type HeadlineLayout = {
  /** A title page's figure; null on a canvas with a statement. */
  figure: { text: string; size: number; x: number; baseline: number } | null;
  /** The statement, or a title page's sentence. */
  statement: { size: number; x: number; lines: Line[]; cut: boolean };
  /** A title page's tile. */
  tile: Square | null;
  /** The office's drawing, whole. */
  art: Square | null;
  person: {
    name: Line | null;
    tag: { text: string; pill: Box; x: number; baseline: number; cut: boolean };
    date: { text: string; x: number; baseline: number } | null;
  } | null;
  location: {
    paragraph: Line[];
    cut: boolean;
    shapes: readonly { d: string; x: number; y: number; size: number; own: boolean }[];
    you: { text: string; pill: Box; x: number; baseline: number };
  } | null;
  pager: {
    note: Line | null;
    pill: Box;
    dots: { cx: number; cy: number }[];
  } | null;
};

/** Lines of one size from a first baseline down, a step apart. */
function stack(lines: readonly string[], first: number, step: number): Line[] {
  return lines.map((text, index) => ({ text, baseline: round1(first + index * step) }));
}

function layoutTop(top: HeadlineModel['top']): Pick<HeadlineLayout, 'figure' | 'statement'> {
  if (top.kind === 'titlePage') {
    const size = fitNumber(top.number, CANVAS.measure, CANVAS.type.titleNumber);
    const baseline = baselineFromCapTop(TITLE_PAGE.capTop, size);
    const sentence = fitWrapped(top.sentence, 'title', CANVAS.type.titlePage, CANVAS.measure);
    return {
      figure: { text: top.number, size, x: LEFT - TITLE_PAGE.bearing * size, baseline },
      statement: {
        size: sentence.size,
        x: LEFT - STATEMENT.bearing * sentence.size,
        lines: stack(
          sentence.lines,
          baselineFromCapTop(baseline + TITLE_PAGE.sentenceUnder, sentence.size),
          Math.round(sentence.size * STATEMENT.leading),
        ),
        cut: sentence.cut,
      },
    };
  }
  const fitted = fitWrapped(top.text, 'title', CANVAS.type[top.steps], CANVAS.measure);
  return {
    figure: null,
    statement: {
      size: fitted.size,
      x: LEFT - STATEMENT.bearing * fitted.size,
      lines: stack(
        fitted.lines,
        baselineFromCapTop(STATEMENT.capTop, fitted.size),
        Math.round(fitted.size * STATEMENT.leading),
      ),
      cut: fitted.cut,
    },
  };
}

/** The drawing's square on its base line, right-aligned: as large as the statement above leaves room for. */
function layoutArt(base: number, statementFoot: number): Square {
  const size = Math.min(ART.max, Math.max(ART.min, Math.floor(base - statementFoot - CLEARANCE)));
  return { x: RIGHT - size, y: base - size, size };
}

function layoutPerson(
  middle: Extract<HeadlineModel['middle'], { kind: 'person' }>,
): NonNullable<HeadlineLayout['person']> {
  const name = clipText(middle.name ?? '', NAME_STYLE, PERSON.width);
  const date = middle.date ?? '';
  const dateWidth = date === '' ? 0 : PERSON.dateGap + measureText(date, DATE_STYLE);
  // The tag and the date beside it keep to the name's column, so neither reaches the drawing.
  const tag = fitCapitals(middle.tag, PERSON.width - 2 * PERSON.tagPadding - dateWidth);
  const pill = {
    x: LEFT,
    y: PERSON.tagTop,
    width: tag.width + 2 * PERSON.tagPadding,
    height: PERSON.tagHeight,
  };
  return {
    name: name === '' ? null : { text: name, baseline: PERSON.nameBaseline },
    tag: {
      text: tag.text,
      pill,
      x: LEFT + PERSON.tagPadding,
      baseline: PERSON.tagBaseline,
      cut: tag.cut,
    },
    date:
      date === ''
        ? null
        : { text: date, x: pill.x + pill.width + PERSON.dateGap, baseline: PERSON.tagBaseline },
  };
}

function layoutLocation(
  middle: Extract<HeadlineModel['middle'], { kind: 'location' }>,
  statementFoot: number,
): NonNullable<HeadlineLayout['location']> {
  const first = statementFoot + PARAGRAPH.underStatement;
  const footOf = (lines: readonly string[]): number =>
    first + Math.max(0, lines.length - 1) * PARAGRAPH.step;
  // The paragraph stands in its column while it ends clear of the shapes there; a longer one, or one
  // under a longer statement, takes the measure, and the shapes give way to it as far as the foot
  // margin lets them.
  const column = layoutText(middle.paragraph, PARAGRAPH_STYLE, PARAGRAPH.column, PARAGRAPH.lines);
  const paragraph =
    column.cut || footOf(column.lines) + SHAPES_FIELD.clearance > SHAPES_FIELD.top
      ? layoutText(middle.paragraph, PARAGRAPH_STYLE, CANVAS.measure, PARAGRAPH.lines)
      : column;
  const lines = stack(paragraph.lines, first, PARAGRAPH.step);
  const shift = Math.min(
    SHAPES_FIELD.maxShift,
    Math.max(0, Math.ceil(footOf(paragraph.lines) + SHAPES_FIELD.clearance - SHAPES_FIELD.top)),
  );
  const label = capitals(middle.youLabel);
  const width = Math.max(YOU.minWidth, capitalsWidth(label) + 2 * YOU.padding);
  return {
    paragraph: lines,
    cut: paragraph.cut,
    shapes: SHAPES.map((shape) => ({ ...shape, y: shape.y + shift })),
    you: {
      text: label,
      pill: { x: YOU.cx - width / 2, y: YOU.top + shift, width, height: YOU.height },
      x: YOU.cx,
      baseline: YOU.baseline + shift,
    },
  };
}

function layoutPager(
  bottom: Extract<HeadlineModel['bottom'], { kind: 'pager' }>,
): NonNullable<HeadlineLayout['pager']> {
  const note = clipText(bottom.note, NOTE_STYLE, PAGER.noteWidth);
  const others = Math.max(0, Math.floor(bottom.pages) - 1);
  return {
    note: note === '' ? null : { text: note, baseline: PAGER.noteBaseline },
    pill: { x: LEFT, y: PAGER.top, width: PAGER.pillWidth, height: PAGER.pillHeight },
    dots: Array.from({ length: others }, (_unused, index) => ({
      cx: LEFT + PAGER.afterPill + PAGER.dotRadius + index * PAGER.dotStep,
      cy: PAGER.top + PAGER.pillHeight / 2,
    })),
  };
}

/** Every line and shape of a headline canvas above its fact tiles and source lines. */
export function layoutHeadline(model: HeadlineModel): HeadlineLayout {
  const { middle, bottom } = model;
  const top = layoutTop(model.top);
  const statementFoot = top.statement.lines.at(-1)?.baseline ?? STATEMENT.capTop;
  return {
    ...top,
    tile: middle.kind === 'bigIcon' ? BIG_TILE : null,
    art:
      middle.kind === 'person'
        ? layoutArt(ART.basePerson, statementFoot)
        : middle.kind === 'art'
          ? layoutArt(ART.baseAlone, statementFoot)
          : null,
    person: middle.kind === 'person' ? layoutPerson(middle) : null,
    location: middle.kind === 'location' ? layoutLocation(middle, statementFoot) : null,
    pager: bottom.kind === 'pager' ? layoutPager(bottom) : null,
  };
}

/**
 * One sentence per line of a headline canvas that does not keep to its slot; [] when every line
 * does: a statement or a paragraph that is cut, a statement that reaches the drawing or the tile
 * under it, and a tag that is cut.
 */
export function headlineFitProblems(model: HeadlineModel): string[] {
  const layout = layoutHeadline(model);
  const problems: string[] = [];
  const foot = layout.statement.lines.at(-1)?.baseline ?? STATEMENT.capTop;
  if (layout.statement.cut) {
    problems.push('the statement is cut');
  }
  if (layout.tile !== null && foot + CLEARANCE > layout.tile.y) {
    problems.push('the sentence reaches the tile');
  }
  if (layout.art !== null && foot + CLEARANCE > layout.art.y) {
    problems.push('the statement reaches the drawing');
  }
  if (layout.person?.tag.cut === true) {
    problems.push('the tag is cut');
  }
  if (layout.location?.cut === true) {
    problems.push('the paragraph is cut');
  }
  return problems;
}

/** The issue whose own tile a title page draws: one this build knows and the colors hold; else null. */
function ownTileIssue(
  middle: Extract<HeadlineModel['middle'], { kind: 'bigIcon' }>,
  colors: CanvasColors,
): IssueId | null {
  const id = middle.iconIssueId;
  return middle.fill === 'issue' && isIssueId(id) && Object.hasOwn(colors.issue, id) ? id : null;
}

/**
 * A title page's tile, whole. With an issue it is that issue's tile. A card with no issue takes the
 * brand: the tile is the blue tint and its glyph is painted corner to corner like the body of a drawing.
 */
function BigTile(props: {
  middle: Extract<HeadlineModel['middle'], { kind: 'bigIcon' }>;
  tile: Square;
  colors: CanvasColors;
  gradientId: string;
}): JSX.Element | null {
  const { middle, tile, colors, gradientId } = props;
  const own = ownTileIssue(middle, colors);
  const issue = own === null ? undefined : colors.issue[own];
  if (own !== null && issue !== undefined) {
    return (
      <IssueTile
        id={own}
        x={tile.x}
        y={tile.y}
        size={tile.size}
        tint={issue.tint}
        color={issue.color}
      />
    );
  }
  if (!isIssueId(middle.iconIssueId)) {
    return null;
  }
  return (
    <>
      <LinearGradientDef
        id={gradientId}
        line={{ x1: tile.x, y1: tile.y, x2: tile.x + tile.size, y2: tile.y + tile.size }}
        stops={twoStops(colors.artStart, colors.artEnd)}
      />
      <Rect
        x={tile.x}
        y={tile.y}
        width={tile.size}
        height={tile.size}
        fill={colors.tintBlue}
        rx={Math.round(tile.size * TILE_SHARE.radius)}
      />
      <IssueIcon
        id={middle.iconIssueId}
        x={tile.x + tile.size * TILE_SHARE.inset}
        y={tile.y + tile.size * TILE_SHARE.inset}
        size={tile.size * TILE_SHARE.glyph}
        fill={paintOf(gradientId)}
      />
    </>
  );
}

function PersonBlock(props: {
  person: NonNullable<HeadlineLayout['person']>;
  colors: CanvasColors;
}): JSX.Element {
  const { person, colors } = props;
  const { name, tag, date } = person;
  return (
    <>
      {name === null ? null : (
        <CanvasText
          x={LEFT}
          y={name.baseline}
          face="medium"
          size={CANVAS.type.personName}
          fill={colors.text}
        >
          {name.text}
        </CanvasText>
      )}
      {tag.text === '' ? null : (
        <>
          <Rect
            x={tag.pill.x}
            y={tag.pill.y}
            width={round1(tag.pill.width)}
            height={tag.pill.height}
            fill={colors.tintBlue}
            rx={tag.pill.height / 2}
          />
          <CanvasText
            x={tag.x}
            y={tag.baseline}
            face="label"
            size={CANVAS.type.small}
            tracking={CANVAS.track.caps}
            fill={colors.onTintBlue}
          >
            {tag.text}
          </CanvasText>
        </>
      )}
      {date === null ? null : (
        <CanvasText
          x={date.x}
          y={date.baseline}
          face="regular"
          size={CANVAS.type.text}
          fill={colors.text}
        >
          {date.text}
        </CanvasText>
      )}
    </>
  );
}

function LocationBlock(props: {
  location: NonNullable<HeadlineLayout['location']>;
  colors: CanvasColors;
}): JSX.Element {
  const { location, colors } = props;
  const { you } = location;
  return (
    <>
      {location.paragraph.map((line) => (
        <CanvasText
          key={`paragraph-${String(line.baseline)}`}
          x={LEFT}
          y={line.baseline}
          face="regular"
          size={CANVAS.type.paragraph}
          fill={colors.textSecondary}
        >
          {line.text}
        </CanvasText>
      ))}
      {location.shapes.map((shape) => (
        <G
          key={shape.d}
          transform={`translate(${String(shape.x)} ${String(shape.y)}) scale(${String(shape.size / SHAPE_BOX)})`}
        >
          <Path d={shape.d} fill={shape.own ? colors.brand : colors.artTint} />
        </G>
      ))}
      <Rect
        x={round1(you.pill.x)}
        y={you.pill.y}
        width={round1(you.pill.width)}
        height={you.pill.height}
        fill={colors.surface}
        rx={you.pill.height / 2}
      />
      <CanvasText
        x={you.x}
        y={you.baseline}
        face="label"
        size={CANVAS.type.small}
        tracking={CANVAS.track.caps}
        fill={colors.text}
        anchor="middle"
      >
        {you.text}
      </CanvasText>
    </>
  );
}

function Pager(props: {
  pager: NonNullable<HeadlineLayout['pager']>;
  colors: CanvasColors;
}): JSX.Element {
  const { pager, colors } = props;
  return (
    <>
      {pager.note === null ? null : (
        <CanvasText
          x={LEFT}
          y={pager.note.baseline}
          face="regular"
          size={CANVAS.type.small}
          fill={colors.textSecondary}
        >
          {pager.note.text}
        </CanvasText>
      )}
      <Rect
        x={pager.pill.x}
        y={pager.pill.y}
        width={pager.pill.width}
        height={pager.pill.height}
        fill={colors.brand}
        rx={pager.pill.height / 2}
      />
      {pager.dots.map((dot) => (
        <Circle key={dot.cx} cx={dot.cx} cy={dot.cy} r={PAGER.dotRadius} fill={colors.rule} />
      ))}
    </>
  );
}

/** One headline card as a 4:5 canvas `width` wide. */
export function HeadlineCanvas(props: HeadlineCanvasProps): JSX.Element {
  const { model, colors, width } = props;
  const id = useCanvasId();
  const layout = layoutHeadline(model);
  const { figure, statement, tile, art, person, location, pager } = layout;
  const { middle, bottom } = model;
  return (
    <Svg
      width={width}
      height={round1((width * CANVAS.height) / CANVAS.width)}
      viewBox={VIEW_BOX}
      {...svgRootProps()}
    >
      <Rect x={0} y={0} width={CANVAS.width} height={CANVAS.height} fill={colors.surface} />
      <KickerRegion model={model.kicker} colors={colors} ground="paper" />
      {figure === null ? null : (
        <CanvasText
          x={figure.x}
          y={figure.baseline}
          face="bold"
          size={figure.size}
          tracking={CANVAS.track.number}
          fill={colors.text}
        >
          {figure.text}
        </CanvasText>
      )}
      {statement.lines.map((line) => (
        <CanvasText
          key={`statement-${String(line.baseline)}`}
          x={statement.x}
          y={line.baseline}
          face="title"
          size={statement.size}
          tracking={CANVAS.track.headline}
          fill={colors.text}
        >
          {line.text}
        </CanvasText>
      ))}
      {middle.kind !== 'bigIcon' || tile === null ? null : (
        <BigTile middle={middle} tile={tile} colors={colors} gradientId={`${id}i`} />
      )}
      {(middle.kind !== 'person' && middle.kind !== 'art') || art === null ? null : (
        <OfficeArt
          id={middle.illustrationId}
          x={art.x}
          y={art.y}
          size={art.size}
          roles={artRoles(colors)}
          gradientId={`${id}a`}
        />
      )}
      {person === null ? null : <PersonBlock person={person} colors={colors} />}
      {location === null ? null : <LocationBlock location={location} colors={colors} />}
      {pager === null ? null : <Pager pager={pager} colors={colors} />}
      {bottom.kind !== 'facts' ? null : (
        <FactsRegion facts={bottom.facts} colors={colors} ground="paper" />
      )}
      {bottom.kind !== 'facts' && bottom.kind !== 'sources' ? null : (
        <SourcesRegion lines={bottom.sources} colors={colors} ground="paper" />
      )}
    </Svg>
  );
}
