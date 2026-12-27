import {
  buildCandidateThumb,
  buildOfficeThumb,
  buildRunAgainstModel,
  newFilingAltText,
  runAgainstAltText,
} from '@citizenrun/cards';
import type { CanvasPage, CardContext } from '@citizenrun/cards';
import { RESOURCES, filingWindowState, landingPromise } from '@citizenrun/shared';
import type { LandingPromise, OfficeSummary, TFunction } from '@citizenrun/shared';

import { issueShortName } from '@/ui/present/issue-short-name';
import { officeRowClosing } from '@/ui/present/office-row-parts';

import type { LandingCandidate } from '../view-models/landing.types';

const LEVEL_LABEL_KEY: Readonly<Record<OfficeSummary['level'], string>> = {
  local: 'cards:kicker.levelLocal',
  county: 'cards:kicker.levelCounty',
  state: 'cards:kicker.levelState',
  federal: 'cards:kicker.levelFederal',
  special: 'cards:kicker.levelSpecial',
};

/** A text with its last two words kept on one line, so the last never stands alone on its own. */
function endTogether(text: string): string {
  return text.replace(/ (?=\S+$)/, '\u00a0');
}

/** The hero's sentence about the office on its card, and the line that names it. */
export function presentPromise(
  office: OfficeSummary | null,
  t: TFunction,
  locale: string,
): LandingPromise {
  const promise = landingPromise(office, t, locale, issueShortName);
  return {
    ...promise,
    source:
      promise.source?.map((run) =>
        run.tag === null ? run : { ...run, text: endTogether(run.text) },
      ) ?? null,
  };
}

/** The card's own first line: the days left to file, or where filing stands. */
function filingLine(office: OfficeSummary, t: TFunction, ctx: CardContext): string {
  const { filingDeadline, filingStatus } = office;
  if (filingDeadline !== null && filingStatus !== 'closed' && filingStatus !== 'no_election') {
    const window = filingWindowState(
      {
        opensOn: null,
        closesOn: filingDeadline.date,
        closesTime: filingDeadline.time,
        zone: filingDeadline.timezone,
      },
      ctx.now,
    );
    if (window.state === 'open') {
      return window.daysLeft === 0
        ? t('cards:deadline.closesToday')
        : t('cards:deadline.closesIn', { count: window.daysLeft });
    }
  }
  return officeRowClosing(office, t, ctx).text;
}

/** A visitor's card names no person, so it draws no photo. */
function noPhoto(): null {
  return null;
}

/** A state's name; its two letters where the catalog does not name it. */
function stateName(code: string, t: TFunction): string {
  const segment = code.toLowerCase();
  return Object.hasOwn(RESOURCES.en.common.state, segment) ? t(`common:state.${segment}`) : code;
}

/**
 * The featured office as the feed draws it: its two header lines and its canvas, with no sticker.
 * The state is said over the canvas, so the place on it is its own name alone and no two letters
 * wrap to a line of their own.
 */
export function presentLandingCard(
  office: OfficeSummary,
  t: TFunction,
  ctx: CardContext,
): { page: CanvasPage; line: string; place: string } {
  const data = { office, featuredPerson: null, lastResult: null };
  const model = buildRunAgainstModel(data, t, ctx, {
    stickerAllowed: false,
    photoHrefFor: noPhoto,
  });
  const level = t(LEVEL_LABEL_KEY[office.level]);
  const { jurisdiction } = office;
  const ofState = jurisdiction.kind === 'state';
  const { place } = model.top;
  const ending = `, ${office.state}`;
  return {
    page: {
      key: office.id,
      officeId: office.id,
      template: 'run_against',
      model:
        ofState || !place.endsWith(ending)
          ? model
          : { ...model, top: { ...model.top, place: place.slice(0, -ending.length) } },
      alt: runAgainstAltText(data, t, ctx),
    },
    line: filingLine(office, t, ctx),
    place: ofState
      ? level
      : [level, stateName(office.state, t)].join(t('office:winPath.line.separator')),
  };
}

/** An office as a 4:5 tile: its thumbnail and the words that name the link. */
export function presentOfficeTile(
  office: OfficeSummary,
  t: TFunction,
  ctx: CardContext,
): { model: ReturnType<typeof buildOfficeThumb>; alt: string } {
  const data = { office, featuredPerson: null, lastResult: null };
  return { model: buildOfficeThumb(data, t, ctx), alt: runAgainstAltText(data, t, ctx) };
}

/** A filing as a 4:5 tile: who filed, for which office, and the words that name the link. */
export function presentFilingTile(
  item: Pick<LandingCandidate, 'candidacy' | 'office'>,
  t: TFunction,
  ctx: CardContext,
): { model: ReturnType<typeof buildCandidateThumb>; alt: string } {
  const { candidacy, office } = item;
  return {
    model: buildCandidateThumb({ office, candidacy }, t),
    // The alt text reads no count of filings.
    alt: newFilingAltText({ office, candidacy, filedCount: null }, t, ctx),
  };
}
