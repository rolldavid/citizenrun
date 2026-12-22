import type { Me } from '@citizenrun/shared';

import { fixtureMe, noop } from '@/lib/view-models/__fixtures__/common';

import type { SettingsPrivacyViewModel } from './settings-privacy.types';

type Ready = Extract<SettingsPrivacyViewModel, { status: 'ready' }>;
type PrivacyData = Ready['data'];

function readyWith(
  overrides: Partial<Omit<PrivacyData, 'me'>> & { me?: Partial<Me> } = {},
  stale = false,
): Ready {
  const { me, ...rest } = overrides;
  return {
    status: 'ready',
    data: {
      me: fixtureMe(me),
      saving: null,
      errorCode: null,
      onSetTagPolicy: noop,
      onSetPersonalize: noop,
      onSetDmPolicy: noop,
      onSetAcceptsHelp: noop,
      showAcceptsHelp: false,
      ...rest,
    },
    refreshing: false,
    stale,
  };
}

export const privacyM1 = readyWith() satisfies SettingsPrivacyViewModel;

// "Who can tag me" set to the people the viewer follows
export const privacyTags = readyWith({
  me: { tagPolicy: 'following' },
}) satisfies SettingsPrivacyViewModel;

export const privacyTagsSaving = readyWith({
  me: { tagPolicy: 'following' },
  saving: 'tagPolicy',
}) satisfies SettingsPrivacyViewModel;

// A refused change: the radio keeps Me's value and the screen shows the error toast
export const privacySaveFailed = readyWith({
  me: { tagPolicy: 'following' },
  errorCode: 'unavailable',
}) satisfies SettingsPrivacyViewModel;

// Personalization off: the feed uses only the viewer's issues and location (INV-20)
export const privacyPersonalizeOff = readyWith({
  me: { personalize: false },
}) satisfies SettingsPrivacyViewModel;

export const privacyPersonalizeSaving = readyWith({
  me: { personalize: true },
  saving: 'personalize',
}) satisfies SettingsPrivacyViewModel;

// Every control, with anyone able to start a conversation and offers of help accepted
export const privacyAll = readyWith({
  me: { dmPolicy: 'everyone', acceptsHelp: true },
  showAcceptsHelp: true,
}) satisfies SettingsPrivacyViewModel;

// The help switch off
export const privacyHelpOff = readyWith({
  me: { dmPolicy: 'everyone', acceptsHelp: false },
  showAcceptsHelp: true,
}) satisfies SettingsPrivacyViewModel;

export const privacySavingHelp = readyWith({
  me: { dmPolicy: 'everyone', acceptsHelp: true },
  showAcceptsHelp: true,
  saving: 'acceptsHelp',
}) satisfies SettingsPrivacyViewModel;

// No claimed profile and no public declaration: no help switch
export const privacyNoHelpSwitch = readyWith({
  me: { dmPolicy: 'everyone', acceptsHelp: true },
  showAcceptsHelp: false,
}) satisfies SettingsPrivacyViewModel;

// "Who can message me" set to the people the viewer follows
export const privacyDmFollowing = readyWith({
  me: { dmPolicy: 'following' },
}) satisfies SettingsPrivacyViewModel;

export const privacyDmSaving = readyWith({
  me: { dmPolicy: 'everyone' },
  saving: 'dmPolicy',
}) satisfies SettingsPrivacyViewModel;

export const privacyLoading = { status: 'loading' } satisfies SettingsPrivacyViewModel;

export const privacyError = {
  status: 'error',
  code: 'unavailable',
  onRetry: noop,
} satisfies SettingsPrivacyViewModel;

export const privacyOffline = {
  status: 'offline',
  onRetry: noop,
} satisfies SettingsPrivacyViewModel;

export const privacyStale = readyWith({}, true) satisfies SettingsPrivacyViewModel;
