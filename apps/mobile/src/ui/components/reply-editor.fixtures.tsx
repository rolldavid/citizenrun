import type { ColorToken } from '@/ui/tokens';

import type { InteractionPreviewState } from './pressable';
import type { ReplyEditorProps } from './reply-editor';

const press = (): void => undefined;

// The topic and the reply are invented.
const SAVED = 'The fixture reply, first line.\nIts second line.\nIts third line.';

const NEW = {
  open: true,
  onClose: press,
  title: 'Reply on Fixture topic A',
  value: '',
  onChange: press,
  helper: 'Plain text, up to 500 characters. It appears under this topic for every reader.',
  max: 500,
  maxLineBreaks: 5,
  error: null,
  fieldError: null,
  saveLabel: 'Save',
  onSave: press,
  remove: null,
  busy: false,
} as const satisfies Omit<ReplyEditorProps, 'testID'>;

const REMOVE = { label: 'Remove reply', onPress: press };

export const STATES = {
  new: { ...NEW, testID: 'gallery.reply-editor-new' },
  editing: { ...NEW, value: SAVED, remove: REMOVE, testID: 'gallery.reply-editor-editing' },
  // Six line breaks: the field says what a reply may hold, and Save is off.
  tooLong: {
    ...NEW,
    value: 'One.\nTwo.\nThree.\nFour.\nFive.\nSix.\nSeven.',
    remove: REMOVE,
    testID: 'gallery.reply-editor-too-long',
  },
  refused: {
    ...NEW,
    value: SAVED,
    fieldError: "That text can't be used. Change it and try again.",
    remove: REMOVE,
    testID: 'gallery.reply-editor-refused',
  },
  saving: {
    ...NEW,
    value: SAVED,
    remove: REMOVE,
    busy: true,
    testID: 'gallery.reply-editor-saving',
  },
} as const satisfies Readonly<Record<string, ReplyEditorProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
