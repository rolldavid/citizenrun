import {
  carouselHeaderLine,
  carouselScopeLine,
  illustrationFor,
  titlePageActionLabel,
} from '@citizenrun/cards';
import type { FeedItem } from '@citizenrun/shared';

import type { ColorToken } from '@/ui/tokens';

import {
  fixtureReasonLine,
  issueSpotlight,
  issueSpotlightUnknown,
  nationwideStory,
  paidOffices,
} from './__fixtures__/feed-items';
import { FixtureCanvas, fixtureAltText, fixtureT } from './__fixtures__/fixture-canvas';
import {
  FIXTURE_SOURCE,
  FIXTURE_VIEWER_ISSUES,
  fixtureOfficeRows,
} from './__fixtures__/office-rows';
import type { InteractionPreviewState } from './pressable';
import { Skeleton } from './skeleton';
import type { SpotlightCarouselProps, SpotlightPage } from './spotlight-carousel';

const press = (): void => undefined;

type SetItem = Extract<FeedItem, { type: 'issue_spotlight' | 'paid_offices' | 'nationwide_story' }>;

/**
 * The card of one set, as the feed builds it: the title page, then a page for each office. Every
 * page's header says why the set is shown and where the page stands; the title page borrows the
 * first office's drawing.
 */
function carousel(item: SetItem, name: string): SpotlightCarouselProps {
  const testID = `gallery.spotlight-carousel-${name}`;
  const t = fixtureT();
  const total = item.offices.length + 1;
  const reason = fixtureReasonLine(item);
  const first = item.offices[0];
  const title: SpotlightPage = {
    id: 'title',
    header: {
      illustration: first === undefined ? null : illustrationFor(first.officeTypeId),
      reason,
      line: carouselHeaderLine(null, FIXTURE_VIEWER_ISSUES, 1, total, t),
    },
    canvas: <FixtureCanvas item={item} pageIndex={0} />,
    altText: fixtureAltText(item, 0),
    href: null,
    office: null,
  };
  const offices = item.offices.map((office, at): SpotlightPage => ({
    id: office.id,
    header: {
      illustration: illustrationFor(office.officeTypeId),
      reason,
      line: carouselHeaderLine(office, FIXTURE_VIEWER_ISSUES, at + 2, total, t),
    },
    canvas: <FixtureCanvas item={item} pageIndex={at + 1} />,
    altText: fixtureAltText(item, at + 1),
    href: `/office/${office.slug}`,
    office: fixtureOfficeRows(office, testID),
  }));
  return {
    pages: [title, ...offices],
    titleAction: {
      label: titlePageActionLabel({ type: item.type, officeCount: item.offices.length }, t),
    },
    scopeLine: carouselScopeLine(item.type === 'nationwide_story' ? 'nation' : item.scope, t),
    source: FIXTURE_SOURCE,
    onOpenMenu: press,
    // Each state is an item of its own, so no two share the page they stand on.
    itemKey: `${item.key}:${name}`,
    testID,
  };
}

const LOADING = carousel(issueSpotlight, 'loading');

export const STATES = {
  // The title page of six: the count on its canvas, the one button, the scope line and the source row.
  spotlightTitle: carousel(issueSpotlight, 'spotlight-title'),
  // The same set as an item of its own, for paging to its five offices.
  spotlightOffice: carousel(issueSpotlight, 'spotlight-office'),
  // Three offices of the viewer's state that pay a salary.
  paidOffices: carousel(paidOffices, 'paid-offices'),
  // An office type on the ballot across the country: the button names the states.
  nationwideStory: carousel(nationwideStory, 'nationwide-story'),
  // A set whose first office has nothing on record: unlit meters and no deadline on its page.
  officeUnknown: carousel(issueSpotlightUnknown, 'office-unknown'),
  // No canvas is drawn yet: a skeleton stands on each page.
  loading: {
    ...LOADING,
    pages: LOADING.pages.map((page) => ({ ...page, canvas: <Skeleton shape="canvas" /> })),
  },
} as const satisfies Readonly<Record<string, SpotlightCarouselProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
