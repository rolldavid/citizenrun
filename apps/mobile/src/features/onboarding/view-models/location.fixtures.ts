import type { StateUnavailableViewModel } from '@/features/system';
import { noop } from '@/lib/view-models/__fixtures__/common';

import type { OnboardingLocationViewModel } from './location.types';
import { revealZip } from './reveal.fixtures';

export const locationIdle = {
  submit: { status: 'idle', errorCode: null, retryAfterSeconds: null },
  result: null,
  skipStatus: 'idle',
  skipErrorCode: null,
  offline: false,
  onZipChange: noop,
  onSubmitZip: () => false,
  onSkip: noop,
  onContinueWithoutDistricts: noop,
  onBack: noop,
} satisfies OnboardingLocationViewModel;

type Submit = OnboardingLocationViewModel['submit'];

function withSubmit(submit: Partial<Submit>): OnboardingLocationViewModel {
  return { ...locationIdle, submit: { ...locationIdle.submit, ...submit } };
}

export const locationSending = withSubmit({
  status: 'sending',
}) satisfies OnboardingLocationViewModel;

/** A ZIP code we do not know. */
export const locationNotFound = withSubmit({
  errorCode: 'address_not_found',
}) satisfies OnboardingLocationViewModel;

export const locationNotCovered = {
  ...locationIdle,
  result: { kind: 'notCoveredYet', territory: 'GU' },
} satisfies OnboardingLocationViewModel;

export const locationSkipping = {
  ...locationIdle,
  skipStatus: 'sending',
} satisfies OnboardingLocationViewModel;

export const locationAgeSignal = withSubmit({
  errorCode: 'age_signal_required',
}) satisfies OnboardingLocationViewModel;

export const locationRateLimited = withSubmit({
  errorCode: 'rate_limited',
  retryAfterSeconds: 3600,
}) satisfies OnboardingLocationViewModel;

export const locationStateUnavailable = {
  ...locationIdle,
  result: {
    kind: 'stateUnavailable',
    view: {
      stateCode: null,
      signedIn: true,
      browseHref: '/',
      deleteHref: '/settings/delete-account',
      onBack: noop,
    } satisfies StateUnavailableViewModel,
  },
} satisfies OnboardingLocationViewModel;

export const locationOffline = {
  ...locationIdle,
  offline: true,
} satisfies OnboardingLocationViewModel;

export const locationSkipError = {
  ...locationIdle,
  skipErrorCode: 'rate_limited',
} satisfies OnboardingLocationViewModel;

/** SCR-onboarding-reveal in place of the step's content: the districts at the centre of a ZIP code. */
export const locationReveal = {
  ...locationIdle,
  result: { kind: 'reveal', reveal: revealZip },
} satisfies OnboardingLocationViewModel;
