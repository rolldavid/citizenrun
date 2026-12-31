import type { Me } from '@citizenrun/shared';

import type { ReauthViewModel } from '@/features/auth';
import { fixtureMe, noop } from '@/lib/view-models/__fixtures__/common';
import { LONG_TEXT } from '@/lib/view-models/__fixtures__/long-text';

import type { SettingsAccountViewModel } from './settings-account.types';

type Ready = Extract<SettingsAccountViewModel, { status: 'ready' }>;
type AccountData = Extract<SettingsAccountViewModel, { status: 'ready' }>['data'];
type AddEmail = AccountData['addEmail'];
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
  onSendCode: noop,
  onClose: noop,
  providersBusy: false,
  appleButton: null,
  googleButton: null,
  notice: null,
  code: null,
} satisfies ReauthViewModel;

const LOGOUT_ALL_IDLE: LogoutAll = { status: 'idle', errorCode: null };

function noEmail(): Me {
  return fixtureMe({ email: null, signInMethods: ['apple'] });
}

function readyWith(
  me: Me,
  addEmail: AddEmail = CLOSED,
  logoutAll: LogoutAll = LOGOUT_ALL_IDLE,
): Ready {
  return {
    status: 'ready',
    data: {
      me,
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
}) satisfies SettingsAccountViewModel;

export const accountLogoutAllFailed = readyWith(fixtureMe(), CLOSED, {
  status: 'idle',
  errorCode: 'unavailable',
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
