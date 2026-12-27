import type { ColorToken } from '@/ui/tokens';

import type { InteractionPreviewState } from './pressable';
import type { RunQuestionProps } from './run-question';

const press = (): void => undefined;

const LIMIT = {
  title: "You're running for 3 offices",
  body: 'Three at a time is the most. Choose one to drop to run for County Treasurer.',
  rows: [
    {
      id: 'over',
      title: 'School Board Member, District\u00a02',
      place: 'Fixture Wren County, ZZ',
      illustration: 'school-board',
      date: 'The election was Tue, Nov 3',
      standing: '4 steps done · Only you see it',
    },
    {
      id: 'closes',
      title: 'City Council Member',
      place: 'Fixture Marlow, ZZ',
      illustration: 'city-council',
      date: 'Filing closes Jan 22, 2027',
      standing: '1 step done · Public',
    },
    {
      id: 'none',
      title: 'Soil and Water Conservation District Supervisor, Subdistrict\u00a04',
      place: 'Fixture Upper Marlow and Lower Marlow Joint Conservation District, ZZ',
      illustration: null,
      date: 'Election date not known yet',
      standing: 'No steps done yet · Only you see it',
    },
  ],
  chosen: null,
  onChoose: press,
  ends: 'The plan of the one you drop is closed and its reminders stop.',
  yes: '',
} as const;
const CHOSEN = {
  ...LIMIT,
  chosen: 'over',
  ends: 'Your plan for School Board Member, District\u00a02 is closed and its reminders stop.',
  yes: 'Drop School Board Member, District\u00a02 and run',
} as const;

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
  slow: false,
  failure: null,
  last: false,
  limit: null,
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
      title: 'Soil and Water Conservation District Supervisor, Subdistrict\u00a04',
      place: 'Fixture Upper Marlow and Lower Marlow Joint Conservation District, ZZ',
    },
    testID: 'gallery.run-question-long-office',
  },
  waiting: { ...QUESTION, busy: true, testID: 'gallery.run-question-waiting' },
  waitingLong: {
    ...QUESTION,
    busy: true,
    slow: true,
    testID: 'gallery.run-question-waiting-long',
  },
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
  longOfficeFailed: {
    ...QUESTION,
    office: {
      ...QUESTION.office,
      title: 'Soil and Water Conservation District Supervisor, Subdistrict\u00a04',
      place: 'Fixture Upper Marlow and Lower Marlow Joint Conservation District, ZZ',
    },
    last: true,
    failure: { text: 'Something went wrong on our side. Try again.', again: true },
    testID: 'gallery.run-question-long-office-failed',
  },
  third: { ...QUESTION, last: true, testID: 'gallery.run-question-third' },
  limit: { ...QUESTION, limit: LIMIT, testID: 'gallery.run-question-limit' },
  limitChosen: { ...QUESTION, limit: CHOSEN, testID: 'gallery.run-question-limit-chosen' },
  limitWaiting: {
    ...QUESTION,
    limit: CHOSEN,
    busy: true,
    testID: 'gallery.run-question-limit-waiting',
  },
  limitRefused: {
    ...QUESTION,
    limit: CHOSEN,
    failure: { text: "You've reached today's limit for this. Try again later.", again: false },
    testID: 'gallery.run-question-limit-refused',
  },
  limitFailed: {
    ...QUESTION,
    limit: CHOSEN,
    failure: { text: 'Something went wrong on our side. Try again.', again: true },
    testID: 'gallery.run-question-limit-failed',
  },
} as const satisfies Readonly<Record<string, RunQuestionProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
