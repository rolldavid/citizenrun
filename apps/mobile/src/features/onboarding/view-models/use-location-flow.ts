import { GEO_QUERY_MAX } from '@citizenrun/shared';
import type { LocationResult } from '@citizenrun/shared';
import { useEffect, useReducer, useRef } from 'react';

import { writeMeToCache } from '@/features/system';
import { holdSession } from '@/lib/session-generation';
import { useIsOnline } from '@/lib/view-models/query';
import { ageAssurance } from '@/platform/age-assurance';
import type { AgeOutcome } from '@/platform/age-assurance';
import { links } from '@/platform/links';
import { location } from '@/platform/location';
import type { PermissionState } from '@/platform/location';
import { queryClient } from '@/platform/query-client';

import {
  useRecordAdultSignal,
  useSetLocation,
  useSuggestAddresses,
} from '../data/location-requests';
import type { SetLocationBody } from '../data/location-requests';

import {
  ADDRESS_MIN,
  canSuggest,
  deviceFailureOf,
  locationAnswerOf,
  suggestionItemsOf,
} from './location-flow';
import type { LocationAnswer, LocationPoint, Territory } from './location-flow';
import type { LocationSubmitError, OnboardingLocationViewModel } from './location.types';

export type LocationFlowOptions = {
  onMatched: (result: LocationResult) => void;
  onNotCoveredYet: (result: LocationResult, territory: Territory) => void;
  onStateUnavailable: () => void;
};

export type LocationFlow = Pick<
  OnboardingLocationViewModel,
  | 'device'
  | 'suggestions'
  | 'submit'
  | 'onUseDevice'
  | 'onQueryChange'
  | 'onSelectSuggestion'
  | 'onSubmitAddress'
  | 'onOpenSettings'
> & {
  busy: boolean; // a device request or a submission is running
  offline: boolean;
  /** Sets the submit error from outside the flow (a failed removal on SCR-settings-location). */
  setSubmitError: (code: 'rate_limited' | 'generic', retryAfterSeconds: number | null) => void;
};

type Device = Pick<OnboardingLocationViewModel['device'], 'status' | 'failure'>;
type Suggestions = OnboardingLocationViewModel['suggestions'];
type Submit = OnboardingLocationViewModel['submit'];
type FlowState = { device: Device; suggestions: Suggestions; submit: Submit };
type Patch = {
  device?: Partial<Device>;
  suggestions?: Suggestions;
  submit?: Submit;
  /** Drops a message the address field shows: the text it was about has changed. */
  clearFieldError?: true;
};

/** The codes C-AddressField shows as its message. */
const FIELD_CODES: ReadonlySet<LocationSubmitError> = new Set([
  'need_street_address',
  'address_not_found',
  'outside_us',
  'geocoder_unavailable',
]);
const NO_SUGGESTIONS: Suggestions = { status: 'idle', items: [], attribution: null };
const INITIAL: FlowState = {
  device: { status: 'idle', failure: null },
  suggestions: NO_SUGGESTIONS,
  submit: { status: 'idle', errorCode: null, retryAfterSeconds: null },
};
const AGE_SIGNAL_REQUIRED: LocationAnswer = {
  kind: 'refused',
  code: 'age_signal_required',
  retryAfterSeconds: null,
};
const NO_SIGNAL: AgeOutcome = { kind: 'unavailable' };

function reduce(state: FlowState, patch: Patch): FlowState {
  let submit = patch.submit ?? state.submit;
  if (
    patch.clearFieldError === true &&
    submit.errorCode !== null &&
    FIELD_CODES.has(submit.errorCode)
  ) {
    submit = { ...submit, errorCode: null, retryAfterSeconds: null };
  }
  return {
    device: patch.device === undefined ? state.device : { ...state.device, ...patch.device },
    suggestions: patch.suggestions ?? state.suggestions,
    submit,
  };
}

function isGrant(permission: PermissionState): boolean {
  return permission === 'granted' || permission === 'limited';
}

/**
 * The stateful core of both location screens: device location, address suggestions and E-ME-13.
 * A point, a typed address and suggestion text live only in this hook's async functions and in the
 * points map of the current suggestions, which is emptied on every new answer, after a send and on
 * unmount (INV-04). Nothing here logs, stores or sets a timer.
 */
export function useLocationFlow(options: LocationFlowOptions): LocationFlow {
  const [state, dispatch] = useReducer(reduce, INITIAL);
  const online = useIsOnline();
  const suggest = useSuggestAddresses();
  const setLocation = useSetLocation();
  const recordAdultSignal = useRecordAdultSignal();
  const points = useRef<Map<string, LocationPoint>>(new Map());
  const sequence = useRef(0);
  // Held while a device request or a submission runs, so a second press in the same tick does nothing.
  const running = useRef(false);
  const latest = useRef(options);

  useEffect(() => {
    latest.current = options;
  });

  useEffect(() => {
    const held = points.current;
    const counter = sequence;
    return () => {
      held.clear();
      counter.current += 1;
    };
  }, []);

  const finish = (answer: LocationAnswer): void => {
    switch (answer.kind) {
      case 'matched':
        latest.current.onMatched(answer.result);
        return;
      case 'notCoveredYet':
        latest.current.onNotCoveredYet(answer.result, answer.territory);
        return;
      case 'stateUnavailable':
        latest.current.onStateUnavailable();
        return;
      case 'refused':
        dispatch({
          submit: {
            status: 'idle',
            errorCode: answer.code,
            retryAfterSeconds: answer.retryAfterSeconds,
          },
        });
        return;
      case 'ageSignalRequired':
        // Mapped away before finish is called
        return;
    }
  };

  // D-569 item 5: ask the store, record an adult signal, and repeat the same request once.
  const retryAfterSignal = async (body: SetLocationBody): Promise<LocationAnswer> => {
    const isSameSession = holdSession();
    if (!ageAssurance.storeSignalSupported) {
      return AGE_SIGNAL_REQUIRED;
    }
    const signal = await ageAssurance.requestStoreSignal().catch(() => NO_SIGNAL);
    if (signal.kind !== 'adult' || !isSameSession()) {
      return AGE_SIGNAL_REQUIRED;
    }
    const recorded = await recordAdultSignal(signal.tier);
    // The person may have gone while the answer was read.
    if (!recorded.ok || !isSameSession()) {
      return AGE_SIGNAL_REQUIRED;
    }
    writeMeToCache(queryClient.get(), recorded.value);
    const second = locationAnswerOf(await setLocation(body));
    return second.kind === 'ageSignalRequired' ? AGE_SIGNAL_REQUIRED : second;
  };

  // Called with `running` held; releases it.
  const sendHeld = async (body: SetLocationBody): Promise<void> => {
    dispatch({
      submit: { status: 'sending', errorCode: null, retryAfterSeconds: null },
      device: { status: 'idle' },
    });
    try {
      const first = locationAnswerOf(await setLocation(body));
      const answer = first.kind === 'ageSignalRequired' ? await retryAfterSignal(body) : first;
      // The points go with the send (INV-04), so the rows they belong to go too, and an answer
      // to an earlier text no longer brings rows back.
      points.current.clear();
      sequence.current += 1;
      dispatch({
        submit: { status: 'idle', errorCode: null, retryAfterSeconds: null },
        suggestions: NO_SUGGESTIONS,
      });
      finish(answer);
    } finally {
      running.current = false;
    }
  };

  const send = (body: SetLocationBody): void => {
    if (running.current || !online) return;
    running.current = true;
    void sendHeld(body);
  };

  const onQueryChange = (text: string): void => {
    sequence.current += 1;
    const mine = sequence.current;
    points.current.clear();
    if (!canSuggest(text) || !online) {
      dispatch({
        clearFieldError: true,
        suggestions: {
          ...NO_SUGGESTIONS,
          status: text.trim().length > GEO_QUERY_MAX ? 'unavailable' : 'idle',
        },
      });
      return;
    }
    dispatch({ clearFieldError: true, suggestions: { ...NO_SUGGESTIONS, status: 'loading' } });
    void suggest(text.trim()).then((outcome) => {
      // An answer to an older text, or one that arrives after the screen has gone
      if (sequence.current !== mine) return;
      if (!outcome.ok) {
        dispatch({ suggestions: { ...NO_SUGGESTIONS, status: 'unavailable' } });
        return;
      }
      const { items, points: next } = suggestionItemsOf(outcome.value);
      points.current.clear();
      for (const [id, point] of next) {
        points.current.set(id, point);
      }
      dispatch({
        suggestions: { status: 'ready', items, attribution: outcome.value.attribution },
      });
    });
  };

  const onSelectSuggestion = (id: string): void => {
    const point = points.current.get(id);
    if (point === undefined) return;
    send({ lat: point.lat, lng: point.lng, precision: point.precision });
  };

  const onSubmitAddress = (text: string): void => {
    const address = text.trim();
    if (address.length < ADDRESS_MIN) return;
    send({ address });
  };

  const locate = async (): Promise<void> => {
    let sending = false;
    // Where one person stands is never sent as where the next one lives.
    const isSameSession = holdSession();
    try {
      dispatch({ device: { status: 'asking', failure: null } });
      let permission = await location.getPermission();
      // The press on "Use my location" is what asks; a blocked permission is never asked again
      if (permission === 'undetermined' || permission === 'denied') {
        permission = await location.requestPermission();
      }
      if (!isGrant(permission)) {
        dispatch({
          device: {
            status: 'idle',
            failure: deviceFailureOf({ kind: 'permission', state: permission }),
          },
        });
        return;
      }
      dispatch({ device: { status: 'locating' } });
      const outcome = await location.getCurrentPosition();
      if (!isSameSession()) {
        dispatch({ device: { status: 'idle' } });
        return;
      }
      if (outcome.kind !== 'position') {
        dispatch({ device: { status: 'idle', failure: deviceFailureOf(outcome) } });
        return;
      }
      sending = true;
      await sendHeld({ lat: outcome.lat, lng: outcome.lng, precision: outcome.precision });
    } catch {
      dispatch({ device: { status: 'idle', failure: 'failed' } });
    } finally {
      if (!sending) running.current = false;
    }
  };

  const onUseDevice = (): void => {
    if (running.current || !online || !location.supported) return;
    running.current = true;
    void locate();
  };

  const onOpenSettings = (): void => {
    void links.openAppSettings();
  };

  const setSubmitError = (
    code: 'rate_limited' | 'generic',
    retryAfterSeconds: number | null,
  ): void => {
    dispatch({ submit: { status: 'idle', errorCode: code, retryAfterSeconds } });
  };

  return {
    device: {
      supported: location.supported,
      settingsSupported: links.appSettingsSupported,
      status: state.device.status,
      failure: state.device.failure,
    },
    suggestions: state.suggestions,
    submit: state.submit,
    busy: state.submit.status === 'sending' || state.device.status !== 'idle',
    offline: !online,
    onUseDevice,
    onQueryChange,
    onSelectSuggestion,
    onSubmitAddress,
    onOpenSettings,
    setSubmitError,
  };
}
