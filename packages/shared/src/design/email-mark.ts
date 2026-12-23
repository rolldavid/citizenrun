import { fixed, radius, size } from './tokens.ts';

// The mark in an email. An email holds no image, and mail programs drop inline SVG, so the mark is
// drawn as circles inside each other, each a box with round corners. The circles are those of the
// small drawing of CARD-mark; a test in the cards package compares them with that outline.

/** The side of the small drawing's box. */
const BOX = 64;

/** The circles of the small drawing, outermost first: the middle's height and the radius. */
export const EMAIL_MARK_CIRCLES = [
  { cy: 32, r: 32 },
  { cy: 37, r: 25 },
  { cy: 37, r: 21 },
  { cy: 42, r: 14 },
  { cy: 42, r: 10 },
] as const;

/** The tile in points, and the mark on it: three eighths of the drawing, so 4 clear on each side. */
const TILE_SIDE = size.chipSmall;
const MARK_SIDE = 24;

function px(value: number): string {
  return `${String(value)}px`;
}

/** One circle: its box, with room above for where the next one starts. */
function circle(index: number): string {
  const { cy, r } = EMAIL_MARK_CIRCLES[index] ?? { cy: 0, r: 0 };
  const next = EMAIL_MARK_CIRCLES[index + 1];
  const scale = MARK_SIDE / BOX;
  const diameter = 2 * r * scale;
  const above = next === undefined ? 0 : (next.cy - next.r - (cy - r)) * scale;
  const fill = index % 2 === 0 ? fixed.white : fixed.cobalt;
  return `width:${px(diameter)};height:${px(diameter - above)};padding-top:${px(above)};margin:0 auto;border-radius:50%;background:${fill}`;
}

/** The inline style values of the lockup at the top of an email. */
export const EMAIL_MARK_STYLES = {
  lockup: 'margin:0 0 24px;border-collapse:collapse',
  markTile: `width:${px(TILE_SIDE)};height:${px(TILE_SIDE - (TILE_SIDE - MARK_SIDE) / 2)};padding-top:${px((TILE_SIDE - MARK_SIDE) / 2)};border-radius:${px(radius.small)};background:${fixed.cobalt};font-size:0;line-height:0`,
  markDisc: circle(0),
  markRing: circle(1),
  markInnerDisc: circle(2),
  markInnerRing: circle(3),
  markDot: circle(4),
  name: 'padding:0 0 0 8px;font-size:17px;line-height:24px;font-weight:700',
} as const;

const CIRCLES = ['markDisc', 'markRing', 'markInnerDisc', 'markInnerRing', 'markDot'] as const;

/**
 * The lockup at the top of an email: the mark on its tile, then the name as text. The caller has
 * escaped the name. The old desktop Outlook draws no round corners, so it is given the name alone.
 */
export function emailLockup(escapedName: string): string {
  const mark = CIRCLES.reduceRight(
    (inner, name) => `<div style="${EMAIL_MARK_STYLES[name]}">${inner}</div>`,
    '',
  );
  return (
    `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="${EMAIL_MARK_STYLES.lockup}"><tr>` +
    `<!--[if !mso]><!--><td><div style="${EMAIL_MARK_STYLES.markTile}">${mark}</div></td><!--<![endif]-->` +
    `<td style="${EMAIL_MARK_STYLES.name}">${escapedName}</td></tr></table>`
  );
}
