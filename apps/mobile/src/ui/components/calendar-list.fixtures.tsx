import type { ColorToken } from '@/ui/tokens';

import { Button } from './button';
import type { CalendarListProps } from './calendar-list';
import type { InteractionPreviewState } from './pressable';

type Months = CalendarListProps['months'];

const ELECTIONS = 'https://example.test/elections';

/** The two months of the reference calendar, each row a link to `href` or no link at all. */
function monthsOf(href: string | null): Months {
  return [
    {
      id: '2026-11',
      label: 'November 2026',
      days: [
        { id: 'nov-2', day: '2', weekday: 'Mon', event: 'Filing opens', note: null, href },
        { id: 'nov-20', day: '20', weekday: 'Fri', event: 'Petitions due', note: null, href },
        {
          id: 'nov-27',
          day: '27',
          weekday: 'Fri',
          event: 'Filing deadline',
          note: 'Closes at 12:00 noon Eastern',
          href,
        },
      ],
    },
    {
      id: '2027-03',
      label: 'March 2027',
      days: [{ id: 'mar-2', day: '2', weekday: 'Tue', event: 'Election day', note: null, href }],
    },
  ];
}

const add = (): void => undefined;

export const STATES = {
  twoMonths: { months: monthsOf(null), testID: 'gallery.calendar-list-two-months' },
  // Each row opens the election office's page.
  withLinks: { months: monthsOf(ELECTIONS), testID: 'gallery.calendar-list-with-links' },
  withFooter: {
    months: monthsOf(null),
    footer: (
      <Button
        variant="secondary"
        label="Add to calendar"
        testID="gallery.calendar-list-add"
        onPress={add}
      />
    ),
    testID: 'gallery.calendar-list-with-footer',
  },
  oneEvent: {
    months: [
      {
        id: '2026-11',
        label: 'November 2026',
        days: [
          {
            id: 'nov-27',
            day: '27',
            weekday: 'Fri',
            event: 'Filing deadline',
            note: null,
            href: null,
          },
        ],
      },
    ],
    testID: 'gallery.calendar-list-one-event',
  },
  longEvent: {
    months: [
      {
        id: '2026-11',
        label: 'November 2026',
        days: [
          {
            id: 'nov-30',
            day: '30',
            weekday: 'Mon',
            event:
              'Last day to hand corrected petition pages to the Wren County Clerk in east Alder',
            note: 'Closes at 5:00 pm Eastern',
            href: null,
          },
        ],
      },
    ],
    testID: 'gallery.calendar-list-long-event',
  },
  // Nothing dated yet: the footer alone.
  noEvents: {
    months: [],
    footer: (
      <Button
        variant="secondary"
        label="Add to calendar"
        testID="gallery.calendar-list-no-events-add"
        onPress={add}
      />
    ),
    testID: 'gallery.calendar-list-no-events',
  },
} as const satisfies Readonly<Record<string, CalendarListProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
