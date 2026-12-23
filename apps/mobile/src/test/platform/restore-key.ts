import type {
  RestoreKey,
  RestoreKeyClearOutcome,
  RestoreKeyCreateOutcome,
  RestoreKeyGetOutcome,
  RestoreKeyProbeOutcome,
} from '@/platform/restore-key/types';

export type RestoreKeyFakeCall =
  | { op: 'probe' }
  | { op: 'create' }
  | { op: 'get' }
  | { op: 'clear' }
  | { op: 'setRegistered'; registered: boolean }
  | { op: 'setGivenUp'; givenUp: boolean };

const CREATED: RestoreKeyCreateOutcome = {
  kind: 'created',
  responseJson: '{"id":"fixture-registration"}',
  cloudBackup: true,
};

type State = {
  supported: boolean;
  probe: RestoreKeyProbeOutcome;
  create: RestoreKeyCreateOutcome;
  get: RestoreKeyGetOutcome;
  clear: RestoreKeyClearOutcome;
  registered: boolean;
  clearPending: boolean;
  givenUp: boolean;
};

function defaults(): State {
  return {
    supported: true,
    probe: { kind: 'none' },
    create: CREATED,
    get: { kind: 'none' },
    clear: { kind: 'cleared' },
    registered: false,
    clearPending: false,
    givenUp: false,
  };
}

const calls: RestoreKeyFakeCall[] = [];
let state = defaults();

export const restoreKey: RestoreKey = {
  get supported() {
    return state.supported;
  },
  probe: () => {
    calls.push({ op: 'probe' });
    return Promise.resolve(state.probe);
  },
  create: () => {
    calls.push({ op: 'create' });
    if (state.create.kind === 'created') {
      state.registered = false;
    }
    return Promise.resolve(state.create);
  },
  get: () => {
    calls.push({ op: 'get' });
    return Promise.resolve(state.get);
  },
  clear: () => {
    calls.push({ op: 'clear' });
    state.registered = false;
    state.clearPending = state.clear.kind !== 'cleared';
    return Promise.resolve(state.clear);
  },
  isRegistered: () => state.registered,
  setRegistered: (registered) => {
    calls.push({ op: 'setRegistered', registered });
    state.registered = registered;
  },
  isClearPending: () => state.clearPending,
  isGivenUp: () => state.givenUp,
  setGivenUp: (givenUp) => {
    calls.push({ op: 'setGivenUp', givenUp });
    state.givenUp = givenUp;
  },
};

/** Never records a challenge or a response. */
export const restoreKeyFake = {
  calls: calls as readonly RestoreKeyFakeCall[],
  setSupported: (value: boolean): void => {
    state.supported = value;
  },
  scriptProbe: (outcome: RestoreKeyProbeOutcome): void => {
    state.probe = outcome;
  },
  scriptCreate: (outcome: RestoreKeyCreateOutcome): void => {
    state.create = outcome;
  },
  scriptGet: (outcome: RestoreKeyGetOutcome): void => {
    state.get = outcome;
  },
  scriptClear: (outcome: RestoreKeyClearOutcome): void => {
    state.clear = outcome;
  },
  /** Starts a test with a clear that has not finished. */
  setClearPending: (value: boolean): void => {
    state.clearPending = value;
  },
  /** Restores the defaults. */
  reset: (): void => {
    calls.length = 0;
    state = defaults();
  },
};
