import { size } from '@citizenrun/shared';
import type { OfficeSummary, TFunction } from '@citizenrun/shared';
import { CANVAS, round1 } from '../canvas.ts';
import type { CardContext } from '../feed.ts';
import { layoutBigNumber } from '../regions/big-number.tsx';
import { FACT_GAP } from '../regions/facts.tsx';
import { layoutOfficeTop } from '../regions/office-top.tsx';
import { winLinePlace } from '../templates/run-against.tsx';
import { buildRunAgainstModel } from './run-against.ts';
import type { RunAgainstModel } from './run-against.ts';

// The office card of the landing page: the run-against canvas with the room closed that a card of
// the feed keeps for its holder block, so the figure tile follows the drawing or the last line of
// the words. The room is closed in whole steps: the server writes the card's place before the app
// draws it, and has one rule of its stylesheet for each step.

const { closeStep: STEP, closeMost: MOST } = size.landing.card;
/** Under the last baseline: what a letter reaches below it. */
const DESCENT = 12;

/** Names no person, so it draws no photo. */
function noPhoto(): null {
  return null;
}

/**
 * The model of the landing's canvas. The card says the state over the canvas, so the place on it is
 * its own name alone and no two letters wrap to a line of their own.
 */
export function buildLandingCardModel(
  office: OfficeSummary,
  t: TFunction,
  ctx: CardContext,
): RunAgainstModel {
  const model = buildRunAgainstModel({ office, featuredPerson: null, lastResult: null }, t, ctx, {
    stickerAllowed: false,
    photoHrefFor: noPhoto,
  });
  const { place } = model.top;
  const ending = `, ${office.state}`;
  return office.jurisdiction.kind === 'state' || !place.endsWith(ending)
    ? model
    : { ...model, top: { ...model.top, place: place.slice(0, -ending.length) } };
}

/** How many steps the figure tile and all under it move up; the most for a card not yet known. */
export function landingCardSteps(model: RunAgainstModel | null): number {
  if (model === null) {
    return MOST;
  }
  const { capTop } = layoutBigNumber(model.big);
  const { art, bottom } = layoutOfficeTop(model.top, capTop);
  const words = Math.max(bottom, winLinePlace(model)?.baseline ?? 0) + DESCENT;
  const end = art === null ? words : Math.max(words, art.y + art.size);
  return Math.min(MOST, Math.max(0, Math.floor((capTop - end - FACT_GAP) / STEP)));
}

/** How far that is, in canvas units. */
export function landingCardLift(steps: number): number {
  return steps * STEP;
}

/** The height of the landing's canvas drawn `width` wide. */
export function landingCanvasHeight(width: number, steps: number): number {
  return round1((width * (CANVAS.height - landingCardLift(steps))) / CANVAS.width);
}
