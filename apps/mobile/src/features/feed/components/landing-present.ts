import { buildRunAgainstModel, runAgainstAltText } from '@citizenrun/cards';
import type { CanvasPage, CardContext } from '@citizenrun/cards';
import type { OfficeSummary, TFunction } from '@citizenrun/shared';
import { Fragment, createElement } from 'react';

import type { OfficeEntry } from '@/lib/view-models/common.types';
import type { OfficeCardProps } from '@/ui/components/office-card';
import { presentOfficeCard } from '@/ui/present/present-office-card';

/** The label of an office's level, the second header line of a card shown to a visitor. */
const LEVEL_LABEL_KEY: Readonly<Record<OfficeSummary['level'], string>> = {
  local: 'cards:kicker.levelLocal',
  county: 'cards:kicker.levelCounty',
  state: 'cards:kicker.levelState',
  federal: 'cards:kicker.levelFederal',
  special: 'cards:kicker.levelSpecial',
};

/** A sample card names no person, so it draws no photo. */
function noPhoto(): null {
  return null;
}

/** What the landing page draws for one office of its sample: the canvas page and the card round it. */
export type LandingCard = {
  page: CanvasPage;
  /** C-OfficeCard's props but the canvas, which the component draws from `page`. */
  card: Omit<OfficeCardProps, 'canvas'>;
};

/**
 * One office of the landing sample as the feed draws an office card: the run-against canvas with no
 * person and no sticker, the landing sentence as the reason, and the office's level under it. A
 * visitor has no districts and no issues, so the second line is never a match. The source row and
 * both meters open the office's public page.
 */
export function presentLandingCard(
  entry: OfficeEntry,
  t: TFunction,
  ctx: CardContext,
  onOpenOffice: () => void,
): LandingCard {
  const { office } = entry;
  const data = { office, featuredPerson: null, lastResult: null };
  const page: CanvasPage = {
    key: office.id,
    officeId: office.id,
    template: 'run_against',
    model: buildRunAgainstModel(data, t, ctx, { stickerAllowed: false, photoHrefFor: noPhoto }),
    alt: runAgainstAltText(data, t, ctx),
  };
  // The component draws the canvas; the presenter's slot for it is left out of what this returns.
  const { canvas: _drawnByTheCard, ...base } = presentOfficeCard(
    entry,
    { element: createElement(Fragment), altText: page.alt },
    t,
    ctx,
    {
      reason: t('feed:landing.cardReason'),
      viewerIssueIds: [],
      onOpenSources: onOpenOffice,
      onOpenEffort: onOpenOffice,
      testID: 'landing.sample-card',
    },
  );
  return {
    page,
    card: {
      ...base,
      header: { ...base.header, match: t(LEVEL_LABEL_KEY[office.level]) },
      onOpenMenu: null,
    },
  };
}
