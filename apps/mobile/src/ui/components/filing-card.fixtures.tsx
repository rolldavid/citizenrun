import type { FeedItem } from '@citizenrun/shared';

import type { ColorToken } from '@/ui/tokens';

import { newFiling, newFilingUnknown } from './__fixtures__/feed-items';
import { FixtureCanvas, fixtureAltText } from './__fixtures__/fixture-canvas';
import { fixtureOfficeHeader, fixtureOfficeRows } from './__fixtures__/office-rows';
import type { FilingCardProps } from './filing-card';
import type { InteractionPreviewState } from './pressable';
import { Skeleton } from './skeleton';

const press = (): void => undefined;

/** The card of one filing, as the feed builds it: the box opens the candidate, the header the office. */
function card(item: Extract<FeedItem, { type: 'new_filing' }>, name: string): FilingCardProps {
  const testID = `gallery.filing-card-${name}`;
  return {
    header: fixtureOfficeHeader(item, item.office),
    canvas: <FixtureCanvas item={item} pageIndex={0} />,
    altText: fixtureAltText(item, 0),
    href: `/c/${item.candidacy.person.slug}`,
    officeHref: `/office/${item.office.slug}`,
    ...fixtureOfficeRows(item.office, testID),
    resultLine: null,
    onOpenMenu: press,
    itemKey: item.key,
    testID,
  };
}

const DONE = card(newFiling, 'done');

export const STATES = {
  // Someone filed: the canvas names them, the status and the day, over the office's own rows.
  filed: card(newFiling, 'filed'),
  // Running, following and bookmarked.
  done: {
    ...DONE,
    actions: { ...DONE.actions, run: { state: 'running' }, following: true, bookmarked: true },
  },
  // No count of filers and no deadline on record: unlit meters, no cost line.
  unknown: card(newFilingUnknown, 'unknown'),
  // The canvas is not drawn yet: its skeleton stands in the box.
  loading: { ...card(newFiling, 'loading'), canvas: <Skeleton shape="canvas" /> },
} as const satisfies Readonly<Record<string, FilingCardProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
