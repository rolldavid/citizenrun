import type { ColorToken } from '@/ui/tokens';

import type { EligibilityRowProps } from './eligibility-row';
import type { InteractionPreviewState } from './pressable';

const AGE = 'At least 18 years old on election day';
const SAID = 'You said you meet this';

const press = (): void => undefined;

export const STATES = {
  meets: {
    requirement: AGE,
    status: 'meets',
    statusLabel: SAID,
    onPress: press,
    testID: 'gallery.eligibility-row-meets',
  },
  check: {
    requirement: 'Lived in Wren County for one year before filing',
    status: 'check',
    statusLabel: 'Check this before you file',
    onPress: press,
    testID: 'gallery.eligibility-row-check',
  },
  // Nobody found the rule: the tag says so, and the mark's column stays empty.
  unknown: {
    requirement: 'Registered voter in the district',
    status: 'unknown',
    statusLabel: 'We could not find the rule. Ask your election office.',
    onPress: press,
    testID: 'gallery.eligibility-row-unknown',
  },
  longRequirement: {
    requirement:
      'Lived in Wren County for at least one full year before the first day of the filing period, and stayed registered to vote at one home address inside the district for that whole year',
    status: 'check',
    statusLabel: 'Check this before you file',
    onPress: press,
    testID: 'gallery.eligibility-row-long-requirement',
  },
  hovered: {
    requirement: AGE,
    status: 'meets',
    statusLabel: SAID,
    onPress: press,
    testID: 'gallery.eligibility-row-hovered',
  },
  pressed: {
    requirement: AGE,
    status: 'meets',
    statusLabel: SAID,
    onPress: press,
    testID: 'gallery.eligibility-row-pressed',
  },
  focused: {
    requirement: AGE,
    status: 'meets',
    statusLabel: SAID,
    onPress: press,
    testID: 'gallery.eligibility-row-focused',
  },
} as const satisfies Readonly<Record<string, EligibilityRowProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {
  hovered: { hovered: true },
  pressed: { pressed: true },
  focused: { focused: true },
};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
