import type { ColorToken } from '@/ui/tokens';

import type { ComposerProps } from './composer';
import type { InteractionPreviewState } from './pressable';

const press = (): void => undefined;

/** The most characters a comment holds. */
const COMMENT_CHARS = 1000;

const EMPTY = {
  value: '',
  onChangeText: press,
  onSend: press,
  placeholder: 'Add a comment',
  canSend: false,
  maxLength: COMMENT_CHARS,
} as const;

const TYPED = {
  ...EMPTY,
  value: 'I can bring the sign-up sheet.',
  canSend: true,
} as const;

/** A comment 985 characters long: 15 short of the most. */
const NEAR_LIMIT = 'Count me in for Mill Road. '.repeat(37).slice(0, 985);

/** A comment of 7 lines. */
const SEVEN_LINES = [
  'Mill Road, tomorrow:',
  '5:30 pm at the door',
  '6:00 pm sign-up closes',
  '6:15 pm the board sits',
  '7:00 pm public comment',
  '3 minutes each',
  'Bring photos of the water.',
].join('\n');

export const STATES = {
  empty: { ...EMPTY, testID: 'gallery.composer-empty' },
  typed: { ...TYPED, testID: 'gallery.composer-typed' },
  // The comment is on its way: nothing more is sent until it lands.
  sending: { ...TYPED, busy: true, testID: 'gallery.composer-sending' },
  replying: {
    ...EMPTY,
    replyingTo: { text: 'Replying to @dana.okafor', onCancel: press },
    testID: 'gallery.composer-replying',
  },
  // Within 20 characters of the most: the count shows.
  nearLimit: { ...TYPED, value: NEAR_LIMIT, testID: 'gallery.composer-near-limit' },
  closed: { ...EMPTY, closedText: 'Comments are closed.', testID: 'gallery.composer-closed' },
  // The field stops growing at 5 lines and scrolls the rest.
  fiveLines: { ...TYPED, value: SEVEN_LINES, testID: 'gallery.composer-five-lines' },
} as const satisfies Readonly<Record<string, ComposerProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
