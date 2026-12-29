import type { ColorToken } from '@/ui/tokens';

import type { ChecklistStepProps } from './checklist-step';
import type { InteractionPreviewState } from './pressable';

const DECLARATION = 'Prepare your declaration of candidacy';
const PETITION = 'Collect petition signatures';
const CLOSES = { text: 'Closes Fri, Nov 27', flagLabel: null };
const CLOSES_SOON = { text: 'Closes Fri, Nov 20', flagLabel: '5 days to file' };

const toggle = (): void => undefined;
const open = (): void => undefined;

export const STATES = {
  // A step still to do: the outlined disc with its number.
  pending: {
    title: DECLARATION,
    number: 3,
    done: false,
    current: false,
    onToggle: toggle,
    deadline: CLOSES,
    href: null,
    onOpen: open,
    testID: 'gallery.checklist-step-pending',
  },
  // The first step: no line comes down to its disc.
  done: {
    title: DECLARATION,
    number: 1,
    done: true,
    current: false,
    onToggle: toggle,
    deadline: CLOSES,
    href: null,
    onOpen: open,
    testID: 'gallery.checklist-step-done',
  },
  // The first step not done: the one disc in the accent, inside its halo.
  current: {
    title: DECLARATION,
    number: 2,
    done: false,
    current: true,
    onToggle: toggle,
    deadline: CLOSES,
    href: null,
    onOpen: open,
    testID: 'gallery.checklist-step-current',
  },
  currentAmount: {
    title: PETITION,
    number: 2,
    done: false,
    current: true,
    onToggle: toggle,
    deadline: CLOSES,
    amount: { value: 18, max: 50, label: '18 of 50 collected' },
    href: null,
    onOpen: open,
    testID: 'gallery.checklist-step-current-amount',
  },
  // Seven days left or fewer: the flag, then the date.
  dueSoon: {
    title: DECLARATION,
    number: 3,
    done: false,
    current: false,
    onToggle: toggle,
    deadline: CLOSES_SOON,
    href: null,
    onOpen: open,
    testID: 'gallery.checklist-step-due-soon',
  },
  currentDueSoon: {
    title: DECLARATION,
    number: 2,
    done: false,
    current: true,
    onToggle: toggle,
    deadline: CLOSES_SOON,
    href: null,
    onOpen: open,
    testID: 'gallery.checklist-step-current-due-soon',
  },
  doneDueSoon: {
    title: DECLARATION,
    number: 2,
    done: true,
    current: false,
    onToggle: toggle,
    deadline: CLOSES_SOON,
    href: null,
    onOpen: open,
    testID: 'gallery.checklist-step-done-due-soon',
  },
  noDeadline: {
    title: 'Open a campaign bank account',
    number: 4,
    done: false,
    current: false,
    onToggle: toggle,
    deadline: null,
    href: null,
    onOpen: open,
    testID: 'gallery.checklist-step-no-deadline',
  },
  deadlineUnknown: {
    title: DECLARATION,
    number: 3,
    done: false,
    current: false,
    onToggle: toggle,
    deadline: { text: 'Filing closes: date unavailable', flagLabel: null },
    href: null,
    onOpen: open,
    testID: 'gallery.checklist-step-deadline-unknown',
  },
  // A step that leads to a route: the row is a link.
  routeStep: {
    title: 'Turn on deadline reminders',
    number: 5,
    done: false,
    current: false,
    onToggle: toggle,
    deadline: null,
    href: '/settings/notifications',
    testID: 'gallery.checklist-step-route-step',
  },
  // Nothing to open: the check zone is the row's one target.
  notOpenable: {
    title: DECLARATION,
    number: 3,
    done: false,
    current: false,
    onToggle: toggle,
    deadline: CLOSES,
    href: null,
    testID: 'gallery.checklist-step-not-openable',
  },
  longTitle: {
    title:
      'Prepare your declaration of candidacy, have it notarized, and bring both signed copies to the Wren County Clerk in Alder',
    number: 12,
    done: false,
    current: false,
    onToggle: toggle,
    deadline: CLOSES,
    href: null,
    onOpen: open,
    testID: 'gallery.checklist-step-long-title',
  },
  // The deadline line under the id a screen's test names.
  registryDeadlineId: {
    title: DECLARATION,
    number: 3,
    done: false,
    current: false,
    onToggle: toggle,
    deadline: CLOSES,
    href: null,
    onOpen: open,
    partTestIDs: { deadline: 'gallery.checklist-step-deadline' },
    testID: 'gallery.checklist-step-registry-deadline-id',
  },
  // The final step: the line ends at its disc and no rule follows it.
  last: {
    title: 'File before the deadline',
    number: 6,
    done: false,
    current: false,
    onToggle: toggle,
    deadline: CLOSES,
    href: null,
    onOpen: open,
    last: true,
    testID: 'gallery.checklist-step-last',
  },
  hovered: {
    title: DECLARATION,
    number: 3,
    done: false,
    current: false,
    onToggle: toggle,
    deadline: CLOSES,
    href: null,
    onOpen: open,
    testID: 'gallery.checklist-step-hovered',
  },
  pressed: {
    title: DECLARATION,
    number: 3,
    done: false,
    current: false,
    onToggle: toggle,
    deadline: CLOSES,
    href: null,
    onOpen: open,
    testID: 'gallery.checklist-step-pressed',
  },
  focused: {
    title: DECLARATION,
    number: 3,
    done: false,
    current: false,
    onToggle: toggle,
    deadline: CLOSES,
    href: null,
    onOpen: open,
    testID: 'gallery.checklist-step-focused',
  },
} as const satisfies Readonly<Record<string, ChecklistStepProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {
  hovered: { hovered: true },
  pressed: { pressed: true },
  focused: { focused: true },
};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
