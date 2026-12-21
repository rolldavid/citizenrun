import type { FeedItem } from '@citizenrun/shared';

import type { ColorToken } from '@/ui/tokens';

import {
  deadlineAbout,
  deadlineClosing,
  deadlineLongName,
  deadlineOpened,
  deadlineSoon,
  deadlineUnknown,
} from './__fixtures__/feed-items';
import { FixtureCanvas, fixtureAltText } from './__fixtures__/fixture-canvas';
import {
  FIXTURE_ABOUT_EASE,
  FIXTURE_LOW_SOURCE,
  fixtureOfficeHeader,
  fixtureOfficeRows,
} from './__fixtures__/office-rows';
import type { DeadlineCardProps } from './deadline-card';
import type { InteractionPreviewState } from './pressable';
import { Skeleton } from './skeleton';

const press = (): void => undefined;

/** The card of one deadline item, as the feed builds it: the box opens the office's filing section. */
function card(item: Extract<FeedItem, { type: 'deadline' }>, name: string): DeadlineCardProps {
  const testID = `gallery.deadline-card-${name}`;
  return {
    header: fixtureOfficeHeader(item, item.office),
    canvas: <FixtureCanvas item={item} pageIndex={0} />,
    altText: fixtureAltText(item, 0),
    href: `/office/${item.office.slug}#filing`,
    ...fixtureOfficeRows(item.office, testID),
    resultLine: null,
    onOpenMenu: press,
    itemKey: item.key,
    testID,
  };
}

const DONE = card(deadlineClosing, 'done');
const ABOUT = card(deadlineAbout, 'about');
const CLOSED = card(deadlineClosing, 'run-unavailable');

export const STATES = {
  // Twelve days left: the count in its ring, and the closing line under the row.
  closing: card(deadlineClosing, 'closing'),
  // Five days left: the canvas flags the count.
  soon: card(deadlineSoon, 'soon'),
  // Shown because filing opened, a hundred days before it closes.
  opened: card(deadlineOpened, 'opened'),
  // Running, following and bookmarked.
  done: {
    ...DONE,
    actions: { ...DONE.actions, run: { state: 'running' }, following: true, bookmarked: true },
  },
  // No deadline on record: the office's own canvas, unlit meters, no cost line.
  unknown: card(deadlineUnknown, 'unknown'),
  // Low confidence: "about" on the canvas's count of signatures and at the head of a meter's phrase.
  about: { ...ABOUT, ease: FIXTURE_ABOUT_EASE, source: FIXTURE_LOW_SOURCE },
  // Run cannot be taken: the button says why.
  runUnavailable: {
    ...CLOSED,
    actions: { ...CLOSED.actions, run: { state: 'unavailable', label: 'Filing closed' } },
  },
  // An office title that takes every line the canvas gives it.
  longName: card(deadlineLongName, 'long-name'),
  // The canvas is not drawn yet: its skeleton stands in the box.
  loading: { ...card(deadlineClosing, 'loading'), canvas: <Skeleton shape="canvas" /> },
} as const satisfies Readonly<Record<string, DeadlineCardProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
