import type { ColorToken } from '@/ui/tokens';

import type { InteractionPreviewState } from './pressable';
import type { RunQuestionProps } from './run-question';

const press = (): void => undefined;

const QUESTION = {
  open: true,
  onClose: press,
  onYes: press,
  office: {
    title: 'County Treasurer',
    place: 'Fixture Wren County, ZZ',
    closes: 'Fri, Nov 27',
    illustration: 'county-treasurer',
  },
  busy: false,
  failure: null,
} as const;

export const STATES = {
  asking: { ...QUESTION, testID: 'gallery.run-question-asking' },
  noDeadline: {
    ...QUESTION,
    office: { ...QUESTION.office, closes: null },
    testID: 'gallery.run-question-no-deadline',
  },
  longOffice: {
    ...QUESTION,
    office: {
      ...QUESTION.office,
      title: 'Soil and Water Conservation District Supervisor, Subdistrict 4',
      place: 'Fixture Upper Marlow and Lower Marlow Joint Conservation District, ZZ',
    },
    testID: 'gallery.run-question-long-office',
  },
  waiting: { ...QUESTION, busy: true, testID: 'gallery.run-question-waiting' },
  failed: {
    ...QUESTION,
    failure: { text: 'Something went wrong on our side. Try again.', again: true },
    testID: 'gallery.run-question-failed',
  },
  refused: {
    ...QUESTION,
    failure: { text: 'This office is no longer listed.', again: false },
    testID: 'gallery.run-question-refused',
  },
} as const satisfies Readonly<Record<string, RunQuestionProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
