import type { JSX } from 'react';
import { isIssueId } from '@citizenrun/shared';
import type { IssueId } from '@citizenrun/shared';
import { Rect } from '@citizenrun/cards/primitives';
import { IssueIcon } from '../art/issue-icon.tsx';
import { CANVAS, GLOW_CLEAR, round1 } from '../canvas.ts';
import type { CanvasColors } from '../colors.ts';
import { clipText, measureText } from '../layout-text.ts';
import type { TextStyle } from '../layout-text.ts';
import type { KickerModel } from '../model/region-models.ts';
import { CanvasText } from './canvas-text.tsx';

// CARD-region-kicker: the first row of every canvas. The issue's tile leads its short name: the
// tile is the issue's tint with its glyph in the issue's color. A canvas with no issue has the
// label alone. On a poster the tile and the label sit in a white pill, because an issue color
// never touches the gradient, and the pill keeps clear of the glow.

export type Ground = 'paper' | 'poster';

const BASELINE = 108;
/** The share of a tile's side its corner radius, its glyph's inset and its glyph take. */
const TILE_SHARE = { radius: 0.3, inset: 0.18, glyph: 0.64 } as const;
/** On paper: the tile's top, and where the label starts beside a tile. */
const PAPER = { tileTop: 62, labelAfterTile: 82 } as const;
/**
 * On a poster: the pill's top and height, how far it starts left of the margin, the tile's top,
 * where the label starts beside a tile and without one, and the room after the label.
 */
const POSTER = {
  pillTop: 56,
  pillHeight: 76,
  pillOutset: 10,
  tileTop: 66,
  labelAfterTile: 70,
  labelAlone: 24,
  padding: 28,
} as const;

const LABEL_STYLE: TextStyle = {
  face: 'label',
  size: CANVAS.type.small,
  tracking: CANVAS.track.caps,
};

/** A label as a canvas sets it: capitals, in the launch language. */
export function capitals(label: string): string {
  return label.toLocaleUpperCase('en-US');
}

/** The width of a label in capitals, with its tracking. */
export function capitalsWidth(label: string): number {
  return measureText(label, LABEL_STYLE);
}

/** One label in capitals cut to a width: what is drawn, how wide it is, and whether it was cut. */
export function fitCapitals(
  label: string,
  maxWidth: number,
): { text: string; width: number; cut: boolean } {
  const upper = capitals(label);
  const text = clipText(upper, LABEL_STYLE, maxWidth);
  return { text, width: capitalsWidth(text), cut: capitalsWidth(upper) > maxWidth };
}

type Box = { x: number; y: number; width: number; height: number };

export type KickerLayout = {
  /** True when the tile leads the label. */
  tiled: boolean;
  /** The issue tile's square; null without a tile. */
  tile: { x: number; y: number; size: number } | null;
  /** The white pill of a poster; null on paper. */
  pill: Box | null;
  label: { text: string; x: number; baseline: number; width: number; cut: boolean };
};

/**
 * Where the row's parts sit and what of the label is drawn; `tiled` says whether an issue tile
 * leads it. On a poster the label is cut where its pill would reach into the glow.
 */
export function layoutKicker(
  model: KickerModel,
  tiled: boolean,
  ground: Ground = 'paper',
): KickerLayout {
  if (ground === 'poster') {
    const x = CANVAS.margin + (tiled ? POSTER.labelAfterTile : POSTER.labelAlone);
    // The pill's top right corner stays the glow's clear distance from the canvas's corner.
    const reach = Math.sqrt(GLOW_CLEAR ** 2 - POSTER.pillTop ** 2);
    const fitted = fitCapitals(model.label, CANVAS.width - reach - x - POSTER.padding);
    const left = CANVAS.margin - POSTER.pillOutset;
    return {
      tiled,
      tile: tiled ? { x: CANVAS.margin, y: POSTER.tileTop, size: CANVAS.tile.poster } : null,
      pill: {
        x: left,
        y: POSTER.pillTop,
        width: x + fitted.width + POSTER.padding - left,
        height: POSTER.pillHeight,
      },
      label: { ...fitted, x, baseline: BASELINE },
    };
  }
  const x = tiled ? CANVAS.margin + PAPER.labelAfterTile : CANVAS.margin;
  const fitted = fitCapitals(model.label, CANVAS.width - CANVAS.margin - x);
  return {
    tiled,
    tile: tiled ? { x: CANVAS.margin, y: PAPER.tileTop, size: CANVAS.tile.size } : null,
    pill: null,
    label: { ...fitted, x, baseline: BASELINE },
  };
}

/** The issue whose tile a kicker draws: one this build knows and the colors hold; else null. */
export function tileIssue(model: KickerModel, colors: CanvasColors): IssueId | null {
  const id = model.issueId;
  return id !== null && isIssueId(id) && Object.hasOwn(colors.issue, id) ? id : null;
}

export type IssueTileProps = {
  id: IssueId;
  x: number;
  y: number;
  size: number;
  /** The tile's ground and its glyph's color. */
  tint: string;
  color: string;
};

/** An issue tile: a rounded square in the issue's tint with its glyph in the issue's color, whole. */
export function IssueTile(props: IssueTileProps): JSX.Element {
  const { id, x, y, size, tint, color } = props;
  return (
    <>
      <Rect
        x={round1(x)}
        y={round1(y)}
        width={size}
        height={size}
        fill={tint}
        rx={Math.round(size * TILE_SHARE.radius)}
      />
      <IssueIcon
        id={id}
        x={x + size * TILE_SHARE.inset}
        y={y + size * TILE_SHARE.inset}
        size={size * TILE_SHARE.glyph}
        fill={color}
      />
    </>
  );
}

export type KickerRegionProps = { model: KickerModel; colors: CanvasColors; ground: Ground };

export function KickerRegion(props: KickerRegionProps): JSX.Element {
  const { model, colors, ground } = props;
  const issueId = tileIssue(model, colors);
  const issue = issueId === null ? undefined : colors.issue[issueId];
  const { tile, pill, label } = layoutKicker(model, issue !== undefined, ground);
  const onPoster = ground === 'poster';
  return (
    <>
      {pill === null || (tile === null && label.text === '') ? null : (
        <Rect
          x={pill.x}
          y={pill.y}
          width={round1(pill.width)}
          height={pill.height}
          fill={colors.onHero}
          rx={pill.height / 2}
        />
      )}
      {issueId === null || issue === undefined || tile === null ? null : (
        <IssueTile
          id={issueId}
          x={tile.x}
          y={tile.y}
          size={tile.size}
          tint={onPoster ? issue.tintLight : issue.tint}
          color={onPoster ? issue.colorLight : issue.color}
        />
      )}
      {label.text === '' ? null : (
        <CanvasText
          x={label.x}
          y={label.baseline}
          face="label"
          size={CANVAS.type.small}
          tracking={CANVAS.track.caps}
          fill={onPoster ? colors.heroInk : colors.brandText}
        >
          {label.text}
        </CanvasText>
      )}
    </>
  );
}
