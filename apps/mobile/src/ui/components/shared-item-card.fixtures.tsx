import type { ColorToken } from '@/ui/tokens';

import { OfficeTile } from './office-tile';
import type { InteractionPreviewState } from './pressable';
import type { SharedItemCardProps } from './shared-item-card';

// Every place here is invented: place names start with "Fixture", and ZZ is no state.

/** The tile a row card of an office leads with: the title is printed beside it. */
const TILE = <OfficeTile illustration="county-treasurer" size="lg" decorative={true} />;

export const STATES = {
  office: {
    kind: 'office',
    leading: TILE,
    title: 'County Treasurer',
    lines: ['Fixture Wren County, ZZ · pays $52,900 a year', 'closes Fri, Nov 27'],
    href: '/office/fixture-county-treasurer',
    testID: 'gallery.shared-item-card-office',
  },
  // A title over two lines and lines that wrap: nothing is cut.
  longText: {
    kind: 'office',
    leading: <OfficeTile illustration="water-district-board" size="lg" decorative={true} />,
    title: 'Fixture Pike Landing Irrigation and Water Conservation District, Seat 4',
    lines: [
      'Fixture Pike Landing Irrigation and Water Conservation District, ZZ · pays about $1,250 a meeting',
      'closes Fri, Nov 20 at 5:00 pm Pacific',
    ],
    href: '/office/fixture-irrigation-district-seat-4',
    testID: 'gallery.shared-item-card-long-text',
  },
  // A shared item that is gone: one sentence on the well.
  unavailable: {
    kind: 'office',
    leading: TILE,
    title: 'County Treasurer',
    lines: [],
    href: null,
    unavailableText: 'No longer available.',
    testID: 'gallery.shared-item-card-unavailable',
  },
  // The card without a target.
  notALink: {
    kind: 'office',
    leading: TILE,
    title: 'County Treasurer',
    lines: ['Fixture Wren County, ZZ · pays $52,900 a year', 'closes Fri, Nov 27'],
    href: null,
    testID: 'gallery.shared-item-card-not-a-link',
  },
} as const satisfies Readonly<Record<string, SharedItemCardProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
