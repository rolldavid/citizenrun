import type { FeedItem } from '@citizenrun/shared';

import type { ColorToken } from '@/ui/tokens';

import {
  FIXTURE_LONG_REASON,
  confirmDistricts,
  fixtureReasonLine,
  setLocation,
} from './__fixtures__/feed-items';
import { FixtureCanvas, fixtureAltText } from './__fixtures__/fixture-canvas';
import { STATES as ACTION_ROW_STATES } from './action-row.fixtures';
import type { InteractionPreviewState } from './pressable';
import type { PromptCardProps } from './prompt-card';

/** The card of one prompt, as the feed builds it, over the two buttons that take a place. */
function card(item: FeedItem, name: string): PromptCardProps {
  const testID = `gallery.prompt-card-${name}`;
  return {
    reason: fixtureReasonLine(item),
    canvas: <FixtureCanvas item={item} pageIndex={0} />,
    altText: fixtureAltText(item, 0),
    actions: { ...ACTION_ROW_STATES.location, testID: `${testID}-actions` },
    testID,
  };
}

export const STATES = {
  // The first item of a feed that has no place.
  setLocation: card(setLocation, 'set-location'),
  // District lines changed near the viewer.
  confirmDistricts: card(confirmDistricts, 'confirm-districts'),
  // A reason too long for its line: the header cuts it with an ellipsis, at large text sooner.
  longReason: { ...card(setLocation, 'long-reason'), reason: FIXTURE_LONG_REASON },
} as const satisfies Readonly<Record<string, PromptCardProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
