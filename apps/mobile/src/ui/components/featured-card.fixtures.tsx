import type { ColorToken } from '@/ui/tokens';

import type { FeaturedCardProps } from './featured-card';
import type { InteractionPreviewState } from './pressable';

export const STATES = {
  deadline: {
    pill: { label: '5 days left', icon: 'clock' },
    title: 'School Board, Seat 4',
    line: 'Wren County. Filing closes Fri, Nov 20.',
    action: {
      label: 'See this seat',
      href: '/dev/gallery',
      testID: 'gallery.featured-card-action',
    },
    testID: 'gallery.featured-card-deadline',
  },
  featured: {
    pill: { label: 'Featured' },
    title: 'County Treasurer',
    line: 'Nobody has filed. Filing closes Fri, Nov 27.',
    action: {
      label: 'See this seat',
      onPress: () => undefined,
      testID: 'gallery.featured-card-featured-action',
    },
    testID: 'gallery.featured-card-featured',
  },
  issue: {
    pill: { label: 'Water and land', issueId: 'water-land' },
    title: 'Water District Board, Division 2',
    line: 'Sets what a new connection costs. Filing closes Mon, Dec 7.',
    action: {
      label: 'See this seat',
      href: '/dev/gallery',
      testID: 'gallery.featured-card-issue-action',
    },
    testID: 'gallery.featured-card-issue',
  },
  long: {
    pill: { label: '12 days left', icon: 'clock' },
    title: 'Wren County Board of Equalization and Assessment Appeals, District 4',
    line: 'Hears every appeal of a property assessment in the district. Filing closes Fri, Nov 20, 2026 at 5:00 pm Pacific.',
    action: {
      label: 'See this seat',
      href: '/dev/gallery',
      testID: 'gallery.featured-card-long-action',
    },
    testID: 'gallery.featured-card-long',
  },
} as const satisfies Readonly<Record<string, FeaturedCardProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
