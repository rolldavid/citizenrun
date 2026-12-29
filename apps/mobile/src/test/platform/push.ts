import type { PermissionState } from '@/platform/shared';
import type { Push, PushChannelId, PushData, PushRegistration } from '@/platform/push/types';

/** Never the token, never a channel name, never the filter function. */
export type PushFakeCall =
  | { op: 'initialize'; channelIds: readonly PushChannelId[] }
  | { op: 'requestPermission' }
  | { op: 'register' }
  | { op: 'getToken' }
  | { op: 'setForegroundFilter' }
  | { op: 'clearDelivered' };

type ForegroundFilter = (data: Readonly<Record<string, unknown>>) => boolean;

/** What the foreground handler decides for a push that arrives while the app is open. */
export type PushForegroundDecision = {
  shouldShowBanner: boolean;
  shouldShowList: boolean;
  shouldPlaySound: boolean;
  shouldSetBadge: boolean;
};

type OpenListener = (data: PushData) => void;

const FAKE_TOKEN = 'ExponentPushToken[fake]';
const FAKE_TIMEZONE = 'America/Chicago';
const DEFAULT_REGISTRATION: PushRegistration = {
  kind: 'registered',
  token: FAKE_TOKEN,
  timezone: FAKE_TIMEZONE,
};
const SHOW_ALL: ForegroundFilter = () => true;

const calls: PushFakeCall[] = [];
const openListeners = new Set<OpenListener>();
const state: {
  supported: boolean;
  permission: PermissionState;
  requestAnswer: PermissionState;
  registration: PushRegistration;
  /** undefined: the fixture token while granted, else null. */
  token: string | null | undefined;
  launchData: PushData | null;
  foregroundFilter: ForegroundFilter;
} = {
  supported: true,
  permission: 'undetermined',
  requestAnswer: 'granted',
  registration: DEFAULT_REGISTRATION,
  token: undefined,
  launchData: null,
  foregroundFilter: SHOW_ALL,
};

function granted(permission: PermissionState): boolean {
  return permission === 'granted' || permission === 'limited';
}

export const push: Push = {
  get supported() {
    return state.supported;
  },
  initialize: (channelNames) => {
    calls.push({ op: 'initialize', channelIds: Object.keys(channelNames) as PushChannelId[] }); // the record's own keys
    return Promise.resolve();
  },
  getPermission: () => Promise.resolve(state.permission),
  requestPermission: () => {
    calls.push({ op: 'requestPermission' });
    // The system shows no prompt once refused for good or where there is no such permission.
    if (state.permission !== 'blocked' && state.permission !== 'unsupported') {
      state.permission = state.requestAnswer;
    }
    return Promise.resolve(state.permission);
  },
  register: () => {
    calls.push({ op: 'register' });
    return Promise.resolve(state.registration);
  },
  getToken: () => {
    calls.push({ op: 'getToken' });
    if (state.token !== undefined) {
      return Promise.resolve(state.token);
    }
    return Promise.resolve(granted(state.permission) ? FAKE_TOKEN : null);
  },
  deviceTimezone: () => FAKE_TIMEZONE,
  onOpen: (listener) => {
    openListeners.add(listener);
    return () => {
      openListeners.delete(listener);
    };
  },
  takeLaunchData: () => {
    const data = state.launchData;
    state.launchData = null;
    return Promise.resolve(data);
  },
  setForegroundFilter: (filter) => {
    calls.push({ op: 'setForegroundFilter' });
    state.foregroundFilter = filter;
  },
  clearDelivered: () => {
    calls.push({ op: 'clearDelivered' });
    return Promise.resolve();
  },
};

/** The phone handler's decision (PM-push-open-thread): a filter that throws shows the push; never a badge. */
function decide(data: Readonly<Record<string, unknown>>): PushForegroundDecision {
  let show: boolean;
  try {
    show = state.foregroundFilter(data);
  } catch {
    show = true;
  }
  return {
    shouldShowBanner: show,
    shouldShowList: show,
    shouldPlaySound: show,
    shouldSetBadge: false,
  };
}

function scriptRegister(outcome: PushRegistration): void {
  state.registration = outcome;
}

export const pushFake = {
  calls: calls as readonly PushFakeCall[],
  /** The current permission (default 'undetermined'). */
  scriptPermission: (permission: PermissionState): void => {
    state.permission = permission;
  },
  /** What requestPermission answers when the system would prompt (default 'granted'). */
  scriptRequestPermission: (permission: PermissionState): void => {
    state.requestAnswer = permission;
  },
  /** register's answer (default registered with the fixture token and 'America/Chicago'). */
  scriptRegister,
  /** The same as scriptRegister. */
  scriptRegistration: scriptRegister,
  /** getToken's answer; unscripted, the fixture token while granted, else null. */
  scriptToken: (token: string | null): void => {
    state.token = token;
  },
  /** The answer of the next takeLaunchData call, answered once. */
  scriptLaunchData: (data: PushData | null): void => {
    state.launchData = data;
  },
  setSupported: (value: boolean): void => {
    state.supported = value;
  },
  /** Calls every onOpen listener. */
  emitOpen: (data: PushData): void => {
    for (const listener of [...openListeners]) {
      listener(data);
    }
  },
  /** What the foreground handler decides for this push with the filter setForegroundFilter registered. */
  deliverForeground: (data: PushData): PushForegroundDecision => decide(data),
  reset: (): void => {
    calls.length = 0;
    openListeners.clear();
    state.supported = true;
    state.permission = 'undetermined';
    state.requestAnswer = 'granted';
    state.registration = DEFAULT_REGISTRATION;
    state.token = undefined;
    state.launchData = null;
    state.foregroundFilter = SHOW_ALL;
  },
};
