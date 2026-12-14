import type { ColorToken } from '@/ui/tokens';

import type { InteractionPreviewState } from './pressable';
import type { ReplyBlockProps } from './reply-block';

const press = (): void => undefined;

// Every person, body and program here is invented.
// The longest reply there can be: 500 characters, with the most line breaks one may hold.
const LONG_REPLY = [
  'Fixture program A began in 2023 and now runs in every county of State ZZ. I voted to keep it open each time it came to the floor of the Fixture Senate.',
  'The measures listed here are the ones that reached a recorded vote. Many more were settled by voice vote.',
  'Others were settled in committee, where I argued for the same thing and said so in public.',
  'I will keep reporting on the program at town meetings.',
  'My office publishes the schedule on its page.',
  'Write to the office with questions about any vote.',
].join('\n');

export const STATES = {
  oneLine: {
    label: 'Reply from Dana Fixture',
    text: 'I voted to keep fixture program A open, and I would again.',
    updated: 'Updated Friday, November 27, 2026',
    edit: null,
    testID: 'gallery.reply-block-one-line',
  },
  // The same type at any length: a long reply is no larger and no heavier than a short one.
  fiveBreaks: {
    label: 'Reply from Dana Fixture',
    text: LONG_REPLY,
    updated: 'Updated Friday, November 27, 2026',
    edit: null,
    testID: 'gallery.reply-block-five-breaks',
  },
  // As the person who owns the profile sees it: the control that opens the editor.
  owner: {
    label: 'Reply from Dana Fixture',
    text: 'I voted to keep fixture program A open, and I would again.',
    updated: 'Updated Friday, November 27, 2026',
    edit: { label: 'Edit reply', onPress: press },
    testID: 'gallery.reply-block-owner',
  },
} as const satisfies Readonly<Record<string, ReplyBlockProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
