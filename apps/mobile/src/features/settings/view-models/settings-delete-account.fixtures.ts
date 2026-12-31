import type { Me } from '@citizenrun/shared';

import type { ReauthViewModel } from '@/features/auth';
import { fixtureMe, noop } from '@/lib/view-models/__fixtures__/common';
import { LONG_TEXT } from '@/lib/view-models/__fixtures__/long-text';

import type { SettingsDeleteViewModel } from './settings-delete-account.types';

type Ready = Extract<SettingsDeleteViewModel, { status: 'ready' }>;
type Data = Ready['data'];

const REAUTH_CLOSED = {
  open: false,
  methods: ['email'],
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

function readyWith(data: Partial<Data> = {}, stale = false): Ready {
  return {
    status: 'ready',
    data: {
      me: fixtureMe(),
      status: 'idle',
      error: null,
      reauth: REAUTH_CLOSED,
      exportHref: '/settings/export',
      onAskDelete: noop,
      onConfirm: noop,
      onCancel: noop,
      ...data,
    },
    refreshing: false,
    stale,
  };
}

const SUSPENDED: Me = fixtureMe({
  status: 'suspended',
  suspension: { reason: 'spam', since: '2027-01-20T09:00:00.000Z' },
});

export const deleteInfo = readyWith() satisfies SettingsDeleteViewModel;

export const deleteConfirm = readyWith({ status: 'confirming' }) satisfies SettingsDeleteViewModel;

/** The question that names the account, asked of the longest handle there can be. */
export const deleteLongText = readyWith({
  me: fixtureMe({ handle: LONG_TEXT.handle }),
  status: 'confirming',
}) satisfies SettingsDeleteViewModel;

export const deleteReauth = readyWith({
  status: 'confirming',
  reauth: { ...REAUTH_CLOSED, open: true },
}) satisfies SettingsDeleteViewModel;

export const deleteDeleting = readyWith({ status: 'deleting' }) satisfies SettingsDeleteViewModel;

export const deleteError = readyWith({
  error: { code: 'unavailable', retryAfterSeconds: null },
}) satisfies SettingsDeleteViewModel;

/** The way in that was used is younger than seven days. */
export const deleteTooNew = readyWith({
  error: { code: 'way_in_too_new', retryAfterSeconds: 3 * 86_400 },
}) satisfies SettingsDeleteViewModel;

export const deleteSuspended = readyWith({ me: SUSPENDED }) satisfies SettingsDeleteViewModel;

export const deleteDeleted = readyWith({ status: 'deleted' }) satisfies SettingsDeleteViewModel;

export const deleteLoading = { status: 'loading' } satisfies SettingsDeleteViewModel;

export const deleteLoadError = {
  status: 'error',
  code: 'unavailable',
  onRetry: noop,
} satisfies SettingsDeleteViewModel;

export const deleteOffline = {
  status: 'offline',
  onRetry: noop,
} satisfies SettingsDeleteViewModel;

export const deleteStale = readyWith({}, true) satisfies SettingsDeleteViewModel;
