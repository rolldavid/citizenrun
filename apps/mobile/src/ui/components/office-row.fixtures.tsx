import type { ColorToken } from '@/ui/tokens';

import { FollowButton } from './follow-button';
import type { OfficeRowProps } from './office-row';
import type { InteractionPreviewState } from './pressable';

// Every place here is invented: place names start with "Fixture", and ZZ is no state.

/** The County Treasurer of Fixture Wren County, ZZ: pay and deadline known, nothing at the right but the chevron. */
const KNOWN = {
  illustration: 'county-treasurer',
  title: 'County Treasurer',
  line: 'Fixture Wren County, ZZ · pays $52,900 a year',
  deadline: 'closes Fri, Nov 27',
  flag: null,
  tag: null,
  action: null,
  href: '/office/fixture-county-treasurer',
} as const;

export const STATES = {
  known: { ...KNOWN, testID: 'gallery.office-row-known' },
  // Seven days or fewer left: the flag before the date.
  flagged: {
    ...KNOWN,
    deadline: 'closes Fri, Nov 20',
    flag: '5 days to file',
    testID: 'gallery.office-row-flagged',
  },
  // Nothing known is said in words, never a blank.
  unknown: {
    ...KNOWN,
    illustration: 'school-board',
    title: 'School Board',
    line: 'Fixture Alder, ZZ · pay not known yet',
    deadline: 'filing deadline not known yet',
    href: '/office/fixture-school-board',
    testID: 'gallery.office-row-unknown',
  },
  // A title of 70 characters: two lines at most.
  long: {
    ...KNOWN,
    illustration: 'water-district-board',
    title: 'Fixture Pike Landing Irrigation and Water Conservation District Seat 4',
    href: '/office/fixture-irrigation-district-seat-4',
    testID: 'gallery.office-row-long',
  },
  withTag: { ...KNOWN, tag: 'Running', testID: 'gallery.office-row-with-tag' },
  // The action is a target of its own beside the row's link.
  withAction: {
    ...KNOWN,
    action: (
      <FollowButton
        following={false}
        onToggle={() => undefined}
        size="sm"
        subject="County Treasurer"
        itemKey="fixture-office-1"
        testID="gallery.office-row-with-action-follow"
      />
    ),
    testID: 'gallery.office-row-with-action',
  },
  noDeadline: { ...KNOWN, deadline: null, testID: 'gallery.office-row-no-deadline' },
} as const satisfies Readonly<Record<string, OfficeRowProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
