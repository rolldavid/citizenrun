import { noop } from '@/lib/view-models/__fixtures__/common';
import { LONG_TEXT } from '@/lib/view-models/__fixtures__/long-text';

import { FIXTURE_APPLE_BUTTON } from './__fixtures__/provider-buttons';
import type { ReauthViewModel } from './reauth.types';

const CODE = {
  sentTo: 'fixture@example.test',
  status: 'idle',
  resendAvailableAt: '2027-01-15T12:00:30.000Z',
  resendStatus: 'idle',
  resendRetryAfterSeconds: null,
  onSubmit: noop,
  onResend: noop,
  onChangeEmail: noop,
} satisfies ReauthViewModel['code'];

export const reauthMethods = {
  open: true,
  methods: ['email', 'apple'],
  emailStatus: 'idle',
  onPasskey: null,
  onSendCode: noop,
  onClose: noop,
  confirms: null,
  onLost: null,
  lost: null,
  providersBusy: false,
  appleButton: FIXTURE_APPLE_BUTTON,
  googleButton: null,
  notice: null,
  code: null,
} satisfies ReauthViewModel;

/** A person with a passkey and nothing else, on the web. */
export const reauthPasskeyOnly = {
  ...reauthMethods,
  methods: [],
  onPasskey: noop,
  onLost: noop,
  appleButton: null,
} satisfies ReauthViewModel;

/** The passkey is asked for before every device is logged out (D-1251). */
export const reauthLogoutAll = {
  ...reauthPasskeyOnly,
  confirms: 'sessions',
  onLogoutOthers: noop,
} satisfies ReauthViewModel;

/** A passkey is taken off: a device may be lost with it (D-1265). */
export const reauthRemovePasskey = {
  ...reauthMethods,
  onPasskey: noop,
  confirms: 'passkey:fixture',
  onLogoutOthers: noop,
  lostDevice: 'plain',
} satisfies ReauthViewModel;

/** The same of a person with private chats on other devices. */
export const reauthRemovePasskeyChats = {
  ...reauthRemovePasskey,
  lostDevice: 'removed',
} satisfies ReauthViewModel;

/** The way that signed in was too new; the day is some days after the picture. */
export const reauthOlderWay = {
  ...reauthMethods,
  notice: { code: 'older_way_in_required', retryAfterSeconds: 3 * 86_400 },
} satisfies ReauthViewModel;

const LOST = {
  stage: 'choose',
  onPasskey: noop,
  onEmail: noop,
  email: { status: 'idle', errorCode: null, retryAfterSeconds: null, onSubmit: noop },
  code: null,
  busy: false,
  notice: null,
} satisfies ReauthViewModel['lost'];

/** "I lost my passkey" was pressed. */
export const reauthLost = { ...reauthPasskeyOnly, lost: LOST } satisfies ReauthViewModel;

export const reauthLostEmail = {
  ...reauthPasskeyOnly,
  lost: { ...LOST, stage: 'email' },
} satisfies ReauthViewModel;

export const reauthLostCode = {
  ...reauthPasskeyOnly,
  lost: { ...LOST, stage: 'code', code: CODE },
} satisfies ReauthViewModel;

export const reauthCode = {
  ...reauthMethods,
  code: CODE,
} satisfies ReauthViewModel;

/** The code stage: the one stage that draws an address, here a long one. */
export const reauthLongText = {
  ...reauthMethods,
  code: { ...CODE, sentTo: LONG_TEXT.email },
} satisfies ReauthViewModel;

export const reauthCodeWrong = {
  ...reauthMethods,
  code: { ...CODE, status: 'wrong' },
} satisfies ReauthViewModel;

export const reauthMismatch = {
  ...reauthMethods,
  notice: { code: 'reauth_mismatch', retryAfterSeconds: null },
} satisfies ReauthViewModel;

export const reauthBusy = {
  ...reauthMethods,
  providersBusy: true,
} satisfies ReauthViewModel;
