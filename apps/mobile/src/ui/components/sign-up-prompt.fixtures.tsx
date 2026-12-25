import { Image } from 'react-native';
import type { ImageStyle } from 'react-native';

import type { ColorToken } from '@/ui/tokens';

import { FIXTURE_PHOTO_1X1 } from './__fixtures__/media';
import type { InteractionPreviewState } from './pressable';
import type { SignUpPromptProps } from './sign-up-prompt';

const press = (): void => undefined;

const FILL: ImageStyle = { width: '100%', height: '100%' };

const PROMPT = {
  open: true,
  onClose: press,
  onMethod: press,
  onLogIn: press,
  providers: { apple: true, google: true },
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
  comment: {
    ...PROMPT,
    action: 'comment',
    subject: {
      kind: 'post',
      title: 'Dana Okafor',
      detail: 'Knocked on forty doors in Ward 3 today.',
      thumbnail: <Image source={{ uri: FIXTURE_PHOTO_1X1.url }} style={FILL} alt="" />,
    },
    testID: 'gallery.sign-up-prompt-comment',
  },
  // The caller has nothing to show of it: the prompt starts at its heading.
  like: { ...PROMPT, action: 'like_post', subject: null, testID: 'gallery.sign-up-prompt-like' },
  // A build with no provider key set.
  emailOnly: {
    ...PROMPT,
    action: 'run',
    subject: OFFICE,
    providers: { apple: false, google: false },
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
