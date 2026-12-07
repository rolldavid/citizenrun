import type { ColorToken } from '@/ui/tokens';

import { Avatar } from './avatar';
import { OfficeTile } from './office-tile';
import type { InteractionPreviewState } from './pressable';
import type { TagPickerProps } from './tag-picker';

type Result = TagPickerProps['results'][number];

const press = (): void => undefined;

// Invented offices and people, the ones the reference mockups name.
const WARD_3: Result = {
  id: 'office-ward-3',
  kind: 'office',
  leading: <OfficeTile illustration="city-council" size="sm" />,
  title: 'City Council, Ward 3',
  subtitle: 'City of Alder',
};
const CAROL: Result = {
  id: 'person-carol-wynn',
  kind: 'person',
  leading: <Avatar size="sm" image={null} name="Carol Wynn" handle={null} decorative={true} />,
  title: 'Carol Wynn',
  subtitle: 'Candidate for City Council, Ward 3',
};
const RENEE: Result = {
  id: 'user-renee-castillo',
  kind: 'user',
  leading: (
    <Avatar
      size="sm"
      image={null}
      name="Renee Castillo"
      handle="renee.castillo"
      decorative={true}
    />
  ),
  title: 'Renee Castillo',
  subtitle: '@renee.castillo',
};
const RESULTS: readonly Result[] = [WARD_3, CAROL, RENEE];

const IDLE = {
  query: '',
  onQueryChange: press,
  results: [],
  status: 'idle',
  chosen: [],
  max: 5,
  onToggle: press,
  onLimit: press,
  emptyText: 'No matches.',
  searchLabel: 'Search offices and people',
} as const;

const FOUND = { ...IDLE, query: 'ward', results: RESULTS, status: 'ready' } as const;

const CHOSEN_TWO = [
  { id: WARD_3.id, label: 'City Council, Ward 3' },
  { id: CAROL.id, label: 'Carol Wynn' },
] as const;

export const STATES = {
  idle: { ...IDLE, testID: 'gallery.tag-picker-idle' },
  loading: { ...IDLE, query: 'ward', status: 'loading', testID: 'gallery.tag-picker-loading' },
  results: { ...FOUND, testID: 'gallery.tag-picker-results' },
  chosenTwo: { ...FOUND, chosen: CHOSEN_TWO, testID: 'gallery.tag-picker-chosen-two' },
  // As many as a post holds: a press on another row chooses nothing.
  full: {
    ...FOUND,
    chosen: [
      ...CHOSEN_TWO,
      { id: 'office-wren-county-treasurer', label: 'Wren County Treasurer' },
      { id: 'person-dana-okafor', label: 'Dana Okafor' },
      { id: 'office-alder-school-board', label: 'Alder School Board, Seat 2' },
    ],
    testID: 'gallery.tag-picker-full',
  },
  empty: { ...IDLE, query: 'zzz', status: 'empty', testID: 'gallery.tag-picker-empty' },
  // 90 characters: the title wraps beside its checkbox, and its chip wraps too.
  longTitles: {
    ...FOUND,
    results: [
      {
        ...WARD_3,
        id: 'office-long',
        title:
          'Wren County Soil and Water Conservation District Board of Supervisors, At-Large Seat No. 2',
        subtitle: 'Wren County Soil and Water Conservation District, serving Alder and Mill Road',
      },
      CAROL,
    ],
    chosen: [
      {
        id: 'office-long',
        label:
          'Wren County Soil and Water Conservation District Board of Supervisors, At-Large Seat No. 2',
      },
    ],
    testID: 'gallery.tag-picker-long-titles',
  },
} as const satisfies Readonly<Record<string, TagPickerProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
