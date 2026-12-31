import type { ColorToken } from '@/ui/tokens';

import type { InteractionPreviewState } from './pressable';
import type { SignUpPromptProps } from './sign-up-prompt';

const press = (): void => undefined;

const PROMPT = {
  open: true,
  onClose: press,
  onMethod: press,
  onLogIn: press,
  providers: { passkey: true, apple: false, google: true },
  joinsOpen: false,
} as const;

const OFFICE = {
  kind: 'office',
  title: 'County Treasurer',
  detail: 'Fixture Wren County, ZZ · closes Fri, Nov 27',
  illustration: 'county-treasurer',
} as const;

const PERSON = {
  kind: 'person',
  title: 'Dana Okafor',
  detail: '@dana_okafor',
  image: null,
} as const;

export const STATES = {
  run: { ...PROMPT, action: 'run', subject: OFFICE, testID: 'gallery.sign-up-prompt-run' },
  followOffice: {
    ...PROMPT,
    action: 'follow_office',
    subject: OFFICE,
    testID: 'gallery.sign-up-prompt-follow-office',
  },
  // Discussions can be joined: the follow brings the office's own.
  followOfficeChat: {
    ...PROMPT,
    action: 'follow_office',
    subject: OFFICE,
    joinsOpen: true,
    testID: 'gallery.sign-up-prompt-follow-office-chat',
  },
  followPerson: {
    ...PROMPT,
    action: 'follow_user',
    subject: PERSON,
    testID: 'gallery.sign-up-prompt-follow-person',
  },
  message: {
    ...PROMPT,
    action: 'message',
    subject: PERSON,
    testID: 'gallery.sign-up-prompt-message',
  },
  help: { ...PROMPT, action: 'help', subject: PERSON, testID: 'gallery.sign-up-prompt-help' },
  // The caller has nothing to show of it: the prompt starts at its heading.
  noSubject: {
    ...PROMPT,
    action: 'run',
    subject: null,
    testID: 'gallery.sign-up-prompt-no-subject',
  },
  // A build with no provider key set.
  emailOnly: {
    ...PROMPT,
    action: 'run',
    subject: OFFICE,
    providers: { passkey: false, apple: false, google: false },
    testID: 'gallery.sign-up-prompt-email-only',
  },
  longText: {
    ...PROMPT,
    action: 'bookmark_office',
    subject: {
      ...OFFICE,
      title: 'Board of Equalization and Assessment Appeals, District 4',
      detail: 'Fixture Charlotte and Mecklenburg County Consolidated Area, ZZ · closes Fri, Nov 27',
    },
    testID: 'gallery.sign-up-prompt-long-text',
  },
} as const satisfies Readonly<Record<string, SignUpPromptProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
