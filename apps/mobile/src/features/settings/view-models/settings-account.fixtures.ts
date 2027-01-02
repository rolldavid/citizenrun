import type { Me } from '@citizenrun/shared';

import type { ReauthViewModel } from '@/features/auth';
import { fixtureMe, noop } from '@/lib/view-models/__fixtures__/common';
import { LONG_TEXT } from '@/lib/view-models/__fixtures__/long-text';

import type { SettingsAccountViewModel } from './settings-account.types';

type Ready = Extract<SettingsAccountViewModel, { status: 'ready' }>;
type AccountData = Extract<SettingsAccountViewModel, { status: 'ready' }>['data'];
type AddEmail = AccountData['addEmail'];
type Ways = AccountData['ways'];
type LogoutAll = AccountData['logoutAll'];

const EMAIL_IDLE: AddEmail['email'] = {
  status: 'idle',
  errorCode: null,
  retryAfterSeconds: null,
  onSubmit: noop,
};

const CLOSED: AddEmail = { stage: 'closed', email: EMAIL_IDLE, code: null };

const REAUTH_CLOSED = {
  open: false,
  methods: ['apple'],
  emailStatus: 'idle',
  onPasskey: null,
  onSendCode: noop,
  onClose: noop,
  confirms: null,
  onLost: null,
  lost: null,
  providersBusy: false,
  appleButton: null,
  googleButton: null,
  notice: null,
  code: null,
} satisfies ReauthViewModel;

const WAYS: Ways = {
  passkeys: [],
  onAddPasskey: noop,
  onRemoveEmail: null,
  onRemoveGoogle: null,
  change: null,
  error: null,
  removed: null,
  notKept: null,
  waiting: null,
};

const PASSKEYS: Ways['passkeys'] = [
  {
    id: 'Zmlyc3Q',
    manager: 'Fixture Passwords',
    createdAt: '2027-01-04T18:00:00.000Z',
    onRemove: noop,
  },
  { id: 'c2Vjb25k', manager: null, createdAt: '2027-01-12T18:00:00.000Z', onRemove: noop },
];

const LOGOUT_ALL_IDLE: LogoutAll = {
  status: 'idle',
  errorCode: null,
  othersOut: false,
  stays: null,
};

function noEmail(): Me {
  return fixtureMe({ email: null, signInMethods: ['apple'] });
}

function readyWith(
  me: Me,
  addEmail: AddEmail = CLOSED,
  logoutAll: LogoutAll = LOGOUT_ALL_IDLE,
  ways: Ways = WAYS,
): Ready {
  return {
    status: 'ready',
    data: {
      me,
      ways,
      addEmail,
      reauth: REAUTH_CLOSED,
      logoutAll,
      chatsElsewhere: null,
      keepFirst: null,
      onOpenAddEmail: noop,
      onCloseAddEmail: noop,
      onLogoutAll: noop,
    },
    refreshing: false,
    stale: false,
  };
}

export const accountWithEmail = readyWith(fixtureMe()) satisfies SettingsAccountViewModel;

const withEmail = readyWith(fixtureMe());

export const accountWithChats = {
  ...withEmail,
  data: { ...withEmail.data, chatsElsewhere: 'removed' },
} satisfies SettingsAccountViewModel;

export const accountWithPasskey = {
  ...withEmail,
  data: { ...withEmail.data, chatsElsewhere: 'needPasskey' },
} satisfies SettingsAccountViewModel;

export const accountKeepFirst = {
  ...withEmail,
  data: {
    ...withEmail.data,
    chatsElsewhere: 'removed',
    keepFirst: {
      onAsk: noop,
      vm: {
        ...{ open: true, busy: null, isFailed: false },
        ...{ onClose: noop, onKeep: noop, onLeave: noop },
      },
    },
  },
} satisfies SettingsAccountViewModel;

export const accountLongText = readyWith(
  fixtureMe({ email: LONG_TEXT.email }),
) satisfies SettingsAccountViewModel;

/** Two passkeys and an address: each can be taken off. */
export const accountPasskeys = readyWith(
  fixtureMe({ signInMethods: ['email'], passkeyCount: 2 }),
  CLOSED,
  LOGOUT_ALL_IDLE,
  { ...WAYS, passkeys: PASSKEYS, onRemoveEmail: noop },
) satisfies SettingsAccountViewModel;

/** The one that was just added signs in, and keeps no private chats yet. */
export const accountPasskeyNotKept = readyWith(
  fixtureMe({ signInMethods: ['email'], passkeyCount: 1 }),
  CLOSED,
  LOGOUT_ALL_IDLE,
  { ...WAYS, passkeys: PASSKEYS.slice(0, 1), notKept: { onAgain: noop } },
) satisfies SettingsAccountViewModel;

/** One that never can. */
export const accountPasskeyNoChats = readyWith(
  fixtureMe({ signInMethods: ['email'], passkeyCount: 1 }),
  CLOSED,
  LOGOUT_ALL_IDLE,
  { ...WAYS, passkeys: PASSKEYS.slice(0, 1), notKept: { onAgain: null } },
) satisfies SettingsAccountViewModel;

/** One passkey and nothing else: it stays. */
export const accountPasskeyOnly = readyWith(
  fixtureMe({ email: null, signInMethods: [], passkeyCount: 1 }),
  CLOSED,
  LOGOUT_ALL_IDLE,
  { ...WAYS, passkeys: PASSKEYS.slice(0, 1).map((row) => ({ ...row, onRemove: null })) },
) satisfies SettingsAccountViewModel;

/** "Remove" was pressed at Google's row: the sign-in is made for it. */
export const accountRemoveSignIn = {
  ...accountWithEmail,
  data: {
    ...accountWithEmail.data,
    me: fixtureMe({ signInMethods: ['email', 'google'], passkeyCount: 1 }),
    ways: { ...WAYS, passkeys: PASSKEYS.slice(0, 1), onRemoveGoogle: noop },
    reauth: {
      ...REAUTH_CLOSED,
      open: true,
      methods: ['email'],
      onPasskey: noop,
      confirms: 'google',
    },
  },
} satisfies SettingsAccountViewModel;

/** The passkey is lost, and a new way in was asked for. */
export const accountWaiting = readyWith(
  fixtureMe({
    email: null,
    signInMethods: [],
    passkeyCount: 1,
    waitingWayIn: { kind: 'email', startsAt: '2027-01-22T12:00:00.000Z', askedHere: true },
  }),
  CLOSED,
  LOGOUT_ALL_IDLE,
  {
    ...WAYS,
    passkeys: PASSKEYS.slice(0, 1).map((row) => ({ ...row, onRemove: null })),
    waiting: { kind: 'email', startsAt: '2027-01-22T12:00:00.000Z', onCancel: noop },
  },
) satisfies SettingsAccountViewModel;

export const accountNoEmail = readyWith(noEmail()) satisfies SettingsAccountViewModel;

export const accountEmailBounced = readyWith(
  fixtureMe({ emailStatus: 'bounced' }),
) satisfies SettingsAccountViewModel;

export const accountAddEmailCode = readyWith(noEmail(), {
  stage: 'code',
  email: EMAIL_IDLE,
  code: {
    sentTo: 'fixture.new@example.test',
    status: 'idle',
    resendAvailableAt: '2027-01-15T12:01:00.000Z',
    resendStatus: 'idle',
    resendRetryAfterSeconds: null,
    onSubmit: noop,
    onResend: noop,
    onChangeEmail: noop,
  },
}) satisfies SettingsAccountViewModel;

export const accountAddEmailInUse = readyWith(noEmail(), {
  stage: 'email',
  email: { ...EMAIL_IDLE, errorCode: 'email_in_use' },
  code: null,
}) satisfies SettingsAccountViewModel;

export const accountLoggingOutAll = readyWith(fixtureMe(), CLOSED, {
  status: 'sending',
  errorCode: null,
  othersOut: false,
  stays: null,
}) satisfies SettingsAccountViewModel;

export const accountLogoutAllFailed = readyWith(fixtureMe(), CLOSED, {
  status: 'idle',
  errorCode: 'unavailable',
  othersOut: false,
  stays: null,
}) satisfies SettingsAccountViewModel;

/** The other devices are logged out, but for one that had just come back into its private chats. */
export const accountOneStays = readyWith(
  fixtureMe({ signInMethods: ['email'], passkeyCount: 1 }),
  CLOSED,
  { ...LOGOUT_ALL_IDLE, stays: { until: '2027-01-15T19:04:20.000Z', onTouch: noop } },
  { ...WAYS, passkeys: PASSKEYS.slice(0, 1) },
) satisfies SettingsAccountViewModel;

/** The same where no passkey can be used. */
export const accountOneStaysNoPasskey = readyWith(fixtureMe(), CLOSED, {
  ...LOGOUT_ALL_IDLE,
  stays: { until: '2027-01-15T19:04:20.000Z', onTouch: null },
}) satisfies SettingsAccountViewModel;

export const accountLoading = { status: 'loading' } satisfies SettingsAccountViewModel;

export const accountError = {
  status: 'error',
  code: 'internal',
  onRetry: noop,
} satisfies SettingsAccountViewModel;

export const accountOffline = {
  status: 'offline',
  onRetry: noop,
} satisfies SettingsAccountViewModel;

export const accountStale = {
  ...readyWith(fixtureMe()),
  stale: true,
} satisfies SettingsAccountViewModel;
