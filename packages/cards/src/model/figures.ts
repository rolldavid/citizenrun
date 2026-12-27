import { formatCompact, formatNumber, formatWholeMoney, roundDiv } from '@citizenrun/shared';
import type { OfficeSummary, TFunction } from '@citizenrun/shared';
import { CANVAS } from '../canvas.ts';
import type { CardContext } from '../feed.ts';
import { measureText } from '../layout-text.ts';
import { FACT_COLUMNS } from '../regions/facts.tsx';

// Figures on a canvas (CARD-region-big-number): every builder writes a number through these.

/** Money in full, without cents from $1,000 up: "$52,900", "$37.50", "$0". */
export function moneyText(cents: number, ctx: CardContext): string {
  return formatWholeMoney(cents, ctx.locale);
}

/** A count in full: "2,100". */
export function countText(n: number, ctx: CardContext): string {
  return formatNumber(n, ctx.locale);
}

/** A count, compact from 10,000: "12.3K", "210K", "1.2M". */
export function compactCountText(n: number, t: TFunction, ctx: CardContext): string {
  return formatCompact(n, ctx.locale, t);
}

/** Whole dollars, compact from $10,000: "$52.9K", "$1.2M". */
export function compactMoneyText(cents: number, t: TFunction, ctx: CardContext): string {
  return t('cards:figure.moneyCompact', {
    value: formatCompact(roundDiv(cents, 100), ctx.locale, t),
  });
}

/** A whole percentage: "41%". */
export function percentText(value: number, t: TFunction, ctx: CardContext): string {
  return t('cards:figure.percent', { value: formatNumber(value, ctx.locale) });
}

/** The units between the estimate word and the figure after it, in the figure tile. */
const HERO_ABOUT_GAP = 20;
/** The room inside the figure tile's left and right edges. */
export const HERO_PADDING = 44;
/** The figure tile's width inside its padding. */
export const HERO_INNER_WIDTH = CANVAS.measure - 2 * HERO_PADDING;

/** The width the estimate word takes before the figure in its tile, with its gap; 0 without a word. */
export function bigNumberPrefix(aboutWord: string | null): number {
  return aboutWord === null
    ? 0
    : measureText(aboutWord, { face: 'medium', size: CANVAS.type.heroAbout }) + HERO_ABOUT_GAP;
}

/** True when a figure after its estimate word is wider than the figure tile's inner width at the figure's smallest size. */
export function overflowsBigSlot(value: string, aboutWord: string | null): boolean {
  const width = measureText(value, { face: 'bold', size: CANVAS.type.hero.min });
  return bigNumberPrefix(aboutWord) + width > HERO_INNER_WIDTH;
}

/** The most the law lets an office pay, and what that is paid per. */
export type PayMaximum = { cents: number; period: 'year' | 'month' | 'meeting' | 'day' };

/**
 * The maximum a canvas says "up to" (D-317): the most the law allows, only where the pay itself is
 * not known. `pay` is the office's pay as the canvas reads it; a pay that is known, an unpaid
 * office included, beats its maximum, and a maximum with no period is not said.
 */
export function payUpTo(office: OfficeSummary, pay: object | null): PayMaximum | null {
  if (pay !== null || office.payMaxCents === null || office.payMaxPeriod === null) {
    return null;
  }
  return { cents: office.payMaxCents, period: office.payMaxPeriod };
}

/** The word before a pay maximum, set where the estimate word is set. */
export function upToWord(t: TFunction): string {
  return t('cards:figure.payUpTo');
}

/** The words that go with an electoral count: the figure tile's caption, or a fact's label. */
export function electoralVotesWords(t: TFunction): string {
  return t('cards:figure.electoralVotes');
}

/** True when a fact tile can draw `label` whole: within the label's budget and its column. */
export function factLabelFits(label: string): boolean {
  return (
    Array.from(label).length <= CANVAS.budget.factLabel &&
    measureText(label, { face: 'medium', size: CANVAS.type.small }) <= FACT_COLUMNS[0].width
  );
}

/**
 * The electoral votes that win an office, as a canvas draws them in `slot` in place of the votes
 * to win; null for an office not won by electoral votes or with no count, and in a fact tile whose
 * label has no room for the catalog's words: a canvas never draws a line cut.
 */
export function electoralVotesIn(
  slot: 'big' | 'fact',
  office: OfficeSummary,
  t: TFunction,
): number | null {
  const votes = office.electoral?.electoralVotesToWin ?? null;
  if (votes === null) {
    return null;
  }
  return slot === 'big' || factLabelFits(electoralVotesWords(t)) ? votes : null;
}
