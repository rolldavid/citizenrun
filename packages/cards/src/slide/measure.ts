import { SLIDE_FONTS } from '@citizenrun/shared/slide';
import type { SlideFontId } from '@citizenrun/shared/slide';
import { CAP_HEIGHT } from '../canvas.ts';
import type { FaceMetrics } from '../layout-text.ts';
import { faceAdvances, faceMetrics } from '../layout-text.ts';
import slideMetrics from './font-metrics.json' with { type: 'json' };

// The width of a person's words. Unlike a card's text they may hold any character: an emoji, a
// letter of another script. Those are drawn in the device's own font, so their widths here are the
// usual ones of their kind, and every platform still breaks a line in the same place.

const METRICS = slideMetrics as Readonly<Record<string, FaceMetrics>>;

/** Usual advances of characters no face here has, in thousandths of an em. */
const WIDTH = { narrow: 600, wide: 1000, emoji: 1250 } as const;

type Range = readonly [first: number, last: number];
/** Marks, joiners, variation selectors, skin tones and tags: they join the character before them. */
const JOINING: readonly Range[] = [
  [0x0300, 0x036f],
  [0x0591, 0x05bd],
  [0x0610, 0x061a],
  [0x064b, 0x065f],
  [0x0900, 0x0903],
  [0x093a, 0x094f],
  [0x0e31, 0x0e31],
  [0x0e34, 0x0e3a],
  [0x0e47, 0x0e4e],
  [0x200b, 0x200f],
  [0x20d0, 0x20ff],
  [0xfe00, 0xfe0f],
  [0x1f3fb, 0x1f3ff],
  [0xe0020, 0xe007f],
];
const WIDE: readonly Range[] = [
  [0x1100, 0x115f],
  [0x2e80, 0x9fff],
  [0xa960, 0xa97f],
  [0xac00, 0xd7a3],
  [0xf900, 0xfaff],
  [0xfe30, 0xfe4f],
  [0xff00, 0xff60],
  [0xffe0, 0xffe6],
  [0x20000, 0x3fffd],
];
const EMOJI: readonly Range[] = [
  [0x231a, 0x231b],
  [0x23e9, 0x23fa],
  [0x2600, 0x27bf],
  [0x2b05, 0x2b55],
  [0x1f000, 0x1faff],
];
const REGIONAL: readonly Range[] = [[0x1f1e6, 0x1f1ff]];
const JOINER = 0x200d;

function within(ranges: readonly Range[], point: number): boolean {
  return ranges.some(([first, last]) => point >= first && point <= last);
}

function pointOf(text: string): number {
  return text.codePointAt(0) ?? 0;
}

/** The text in pieces a line may break between: a character with the marks and joined emoji after it. */
export function clustersOf(text: string): string[] {
  const clusters: string[] = [];
  let joined = false;
  let flags = 0;
  for (const ch of text) {
    const point = pointOf(ch);
    const regional = within(REGIONAL, point);
    flags = regional ? flags + 1 : 0;
    const last = clusters.length - 1;
    const continues = joined || within(JOINING, point) || (regional && flags % 2 === 0);
    if (continues && last >= 0) {
      clusters[last] = (clusters[last] ?? '') + ch;
    } else {
      clusters.push(ch);
    }
    joined = point === JOINER;
  }
  return clusters;
}

function advancesOf(font: SlideFontId): Readonly<Record<string, number>> {
  return METRICS[SLIDE_FONTS[font].file]?.advances ?? faceAdvances('bold');
}

function clusterWidth(cluster: string, font: SlideFontId): number {
  const first = Array.from(cluster)[0] ?? '';
  const advances = advancesOf(font);
  // A person types U+FE0F to ask for the emoji form of a character a face may have.
  if (!cluster.includes('\uFE0F') && Object.hasOwn(advances, first)) {
    return advances[first] ?? 0;
  }
  const point = pointOf(first);
  if (cluster.includes('\uFE0F') || within(EMOJI, point)) return WIDTH.emoji;
  if (within(WIDE, point)) return WIDTH.wide;
  if (within(JOINING, point)) return 0;
  return faceAdvances('bold')[first] ?? WIDTH.narrow;
}

/** The width of one line in thousandths of an em. */
export function slideTextEms(text: string, font: SlideFontId): number {
  return clustersOf(text).reduce((sum, cluster) => sum + clusterWidth(cluster, font), 0);
}

/** The width of one line in units, at a type size in units. */
export function measureSlideText(text: string, font: SlideFontId, size: number): number {
  return (slideTextEms(text, font) * size) / 1000;
}

/** A face's cap height in em; the interface's own face is measured in the cards' table. */
export function slideCapHeight(font: SlideFontId): number {
  const own = METRICS[SLIDE_FONTS[font].file];
  return own === undefined ? CAP_HEIGHT : own.capHeight / own.unitsPerEm;
}

/** The height a system gives a line of a face when it is asked for none, in em. */
export function slideFaceHeight(font: SlideFontId): number {
  const { ascent, descent, unitsPerEm } = METRICS[SLIDE_FONTS[font].file] ?? faceMetrics('bold');
  return (ascent - descent) / unitsPerEm;
}

/**
 * How far below its place in a text field a line of the drawing stands, in em. A field stands a line
 * by the face's ascent and descent; the drawing stands its capitals in the middle of the step.
 */
export function slideFieldDrop(font: SlideFontId): number {
  const { ascent, descent, unitsPerEm } = METRICS[SLIDE_FONTS[font].file] ?? faceMetrics('bold');
  return (slideCapHeight(font) - (ascent + descent) / unitsPerEm) / 2;
}
